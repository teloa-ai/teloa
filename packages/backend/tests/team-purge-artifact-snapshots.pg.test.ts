import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {ArtifactSnapshotStore} from '../src/work/artifact-snapshots.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {ArtifactMessageStore} from '../src/work/artifact-messages.ts'
import {prepareTeamPurgeArtifactSnapshots} from '../src/work/team-purge-artifact-snapshots.ts'
import {TeamPurgeManifestStore,readTeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {WorkError,type ArtifactFile} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const sha=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex'),seal=Object.freeze({assertCurrent(){return undefined}}),native={evidenceHash:'a'.repeat(64),blockedBy:[],sessions:[]}
const content=(snapshotIds:string[])=>({title:'成果',sections:[{id:'body',title:'正文',text:'不可泄漏的正文'}],snapshotIds,note:'固定版本'})
/** 归档身份是明确夹具；快照保存、成果修订、发布和共享引用使用实际服务。 */
async function fixture(){
 const ownerId=randomUUID(),scope='snapshot_team',archiveRequestId=randomUUID(),actor={ownerId,scopeIds:[scope]},identity={id:randomUUID,now:()=> '2030-05-01T00:00:00.000Z'}
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 await pool.query("insert into teloa_business_scopes values($1,$2,$3,'成果文件','domain',$4)",[ownerId,space.id,scope,identity.now()])
 await pool.query("insert into teloa_team_work_gates values($1,$2,'archived',$3,$4,$5,$6,$6,'[]',false)",[ownerId,scope,randomUUID(),archiveRequestId,'a'.repeat(64),identity.now()])
 const snapshots=new ArtifactSnapshotStore(pool),artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:['source']})),publications=new ArtifactPublicationService(pool,identity)
 const file=async(name:string,data=Buffer.from('不可泄漏的文件 '+name))=>{
  const value:ArtifactFile={schema:'teloa.file-snapshot/v1',sessionId:'source',id:sha(name),path:name,sha256:sha(data),bytes:data.length,capturedAt:identity.now(),contentBase64:data.toString('base64')}
  return {id:await snapshots.save(ownerId,value),value}
 }
 const source={kind:'session' as const,id:'source',scope,version:'fixed-v1',title:'原会话'}
 const create=(ids:string[],targetScope=scope)=>artifacts.create(ownerId,{requestId:randomUUID(),source:{...source,scope:targetScope},content:content(ids)})
 const publish=async(artifactId:string)=>{const preview=await publications.preview(ownerId,{artifactId,version:1});return publications.publish(ownerId,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})}
 const request=(artifactIds:string[])=>({scope,archiveRequestId,artifactIds,native})
 const prepare=(ids:string[],db:Pool=pool,signal=new AbortController().signal,lease=seal)=>prepareTeamPurgeArtifactSnapshots(db,actor,request(ids),lease,signal)
 return {ownerId,scope,archiveRequestId,actor,identity,snapshots,artifacts,publications,file,source,create,publish,request,prepare}
}
function observeQueries(onQuery:(sql:string,values:unknown[])=>void|Promise<void>):Pool{
 return {connect:async()=>{const db=await pool.connect();return new Proxy(db,{get(target,key,receiver){
  if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(target.query,target,args);await onQuery(String(args[0]),args[1] as unknown[]??[]);return result}
  const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
 }})}} as Pool
}

test('实际历史版本与发布副本共同决定文件处置，生成可落库的摘要而不泄漏或改变正文',async()=>{
 const f=await fixture(),one=await f.file('first.txt'),two=await f.file('second.txt'),shared=await f.file('published.txt'),own=await f.create([one.id]),original=await f.create([shared.id])
 await f.artifacts.revise(f.ownerId,{artifactId:own.artifactId,expectedVersion:1,source:{...f.source,version:'fixed-v2'},content:content([two.id])})
 const copy=await f.publish(original.artifactId),before=await f.artifacts.list(f.ownerId,{artifactId:copy.artifactId}),result=await f.prepare([own.artifactId,original.artifactId])
 assert.equal(result.area,'artifact-snapshot');assert.deepEqual(result.blockedBy,[])
 assert.deepEqual(new Map(result.items.map(row=>[row.id,row.action])),new Map([[one.id,'purge'],[two.id,'purge'],[shared.id,'retain']]))
 for(const file of [one,two,shared]){const item=result.items.find(row=>row.id===file.id)!;assert.equal(item.bytes,file.value.bytes);assert.equal(item.sha256,sha(Buffer.from(file.value.contentBase64,'base64')));assert.deepEqual(await f.snapshots.read(f.ownerId,file.id),file.value)}
 assert.deepEqual(await f.prepare([original.artifactId,own.artifactId]),result);assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.rows[0]!.key))
 const serialized=JSON.stringify(result);assert.ok(!serialized.includes('不可泄漏')&&!serialized.includes('first.txt')&&!serialized.includes('contentBase64'))
 assert.deepEqual(await f.artifacts.list(f.ownerId,{artifactId:copy.artifactId}),before)
 const body={schema:'teloa.team-purge-manifest/v1',ownerId:f.ownerId,requestId:randomUUID(),scope:f.scope,archiveRequestId:f.archiveRequestId,impactHash:'b'.repeat(64),native,
  database:{evidenceHash:result.evidenceHash,blockedBy:['not-scanned'],rows:result.rows},files:{evidenceHash:result.evidenceHash,blockedBy:['not-scanned'],items:result.items}}
 assert.throws(()=>readTeamPurgeManifestBody({...body,files:result}),{code:'teloa/invalid-input'},'单一来源不能冒充完整文件清单')
 const store=new TeamPurgeManifestStore(pool,f.identity),saved=await store.save(f.actor,body)
 assert.deepEqual((await store.get(f.actor,{scope:f.scope,requestId:body.requestId}))?.body.files,saved.body.files)
})

test('同团队中未纳入删除集合的成果也保护共享文件，只有全部使用者被选定才可清除',async()=>{
 const f=await fixture(),file=await f.file('shared.txt'),one=await f.create([file.id]),two=await f.create([file.id])
 assert.equal((await f.prepare([one.artifactId])).items[0]?.action,'retain')
 assert.equal((await f.prepare([one.artifactId,two.artifactId])).items[0]?.action,'purge')
 const empty=observeQueries(sql=>{assert.ok(!sql.includes('from teloa_artifact_'),'空集合不扫描其他成果和正文')})
 assert.equal((await f.prepare([],empty)).items.length,0)
})

test('发布消息图片以实际保存的文件快照列项，另一份独立发布仍持有它时保留',async()=>{
 const f=await fixture(),png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1N8AAAAASUVORK5CYII=','base64')
 const message=await new ArtifactMessageStore(pool).save(f.ownerId,{sessionId:'source',messageId:randomUUID(),seq:1,role:'assistant',at:f.identity.now(),text:'原消息',interrupted:false,omittedBlocks:0,images:[{blockIndex:0,attachment:{attachmentId:'sha256:'+sha(png),mediaType:'image/png',bytes:png.length,width:1,height:1,name:'picture.png'}}]})
 const original=await f.artifacts.create(f.ownerId,{requestId:randomUUID(),source:f.source,content:{...content([]),messageSnapshotIds:[message]}}),publications=new ArtifactPublicationService(pool,f.identity,async()=>png)
 const preview=await publications.preview(f.ownerId,{artifactId:original.artifactId,version:1}),request={source:preview.source,contentHash:preview.contentHash,messageImages:preview.messageImages,target:{kind:'team',scope:f.scope}}
 const copy=await publications.publish(f.ownerId,{...request,requestId:randomUUID()}),before=await f.prepare([copy.artifactId]),imageId=preview.messageImages![0]!.snapshotId
 assert.deepEqual(before.items.map(row=>[row.id,row.action,row.sha256,row.bytes]),[[imageId,'purge',sha(png),png.length]])
 await publications.publish(f.ownerId,{...request,requestId:randomUUID(),target:{kind:'team',scope:'general'}})
 const shared=await f.prepare([copy.artifactId]);assert.equal(shared.items[0]?.action,'retain');assert.notEqual(shared.evidenceHash,before.evidenceHash)
})

test('新发布改变引用摘要；撤回副本仍保留历史文件，不把撤回等同于永久清除',async()=>{
 const f=await fixture(),file=await f.file('retained.txt'),original=await f.create([file.id]),before=await f.prepare([original.artifactId]),copy=await f.publish(original.artifactId)
 const published=await f.prepare([original.artifactId]);assert.equal(published.items[0]?.action,'retain');assert.notEqual(published.evidenceHash,before.evidenceHash);assert.notEqual(published.items[0]?.referenceHash,before.items[0]?.referenceHash)
 const version=(await f.artifacts.list(f.ownerId,{artifactId:copy.artifactId}))[0]!
 await f.artifacts.withdraw(f.ownerId,{requestId:randomUUID(),artifactId:copy.artifactId,expectedVersion:1,source:version.source})
 assert.equal((await f.prepare([original.artifactId])).items[0]?.action,'retain')
 // 故意制造缺索引的损坏现场，真实版本及不可改写发布审计仍保护原文件；不禁用任何触发器。
 await pool.query('delete from teloa_artifact_files where owner_id=$1 and artifact_id=$2',[f.ownerId,copy.artifactId])
 assert.equal((await f.prepare([original.artifactId])).items[0]?.action,'retain')
})

test('跨本人、跨团队、缺成果和不完整原生观察都不能扩张文件清除集合',async()=>{
 const f=await fixture(),other=await fixture(),file=await f.file('owned.txt'),owned=await f.create([file.id]),foreign=await f.create([file.id],'general')
 await assert.rejects(other.prepare([owned.artifactId]),{code:'teloa/version-conflict'})
 await assert.rejects(f.prepare([foreign.artifactId]),{code:'teloa/forbidden'})
 await assert.rejects(f.prepare([randomUUID()]),{code:'teloa/version-conflict'})
 for(const value of [{...f.request([]),artifactIds:[owned.artifactId,owned.artifactId]},{...f.request([]),extra:true}])await assert.rejects(prepareTeamPurgeArtifactSnapshots(pool,f.actor,value,seal,new AbortController().signal),{code:'teloa/invalid-input'})
 const blocked=await prepareTeamPurgeArtifactSnapshots(pool,f.actor,{...f.request([owned.artifactId]),native:{...native,blockedBy:['not-scanned']}},seal,new AbortController().signal)
 assert.deepEqual(blocked.blockedBy,['not-scanned']);assert.deepEqual(blocked.items,[])
 await assert.rejects(prepareTeamPurgeArtifactSnapshots(pool,{...f.actor,scopeIds:[]},f.request([]),seal,new AbortController().signal),{code:'teloa/forbidden'})
 await assert.rejects(prepareTeamPurgeArtifactSnapshots(pool,f.actor,{...f.request([]),archiveRequestId:randomUUID()},seal,new AbortController().signal),{code:'teloa/version-conflict'})
})

test('缺实际内容返回阻塞，字节或快照身份损坏拒绝，不相信行内声明的摘要',async()=>{
 const f=await fixture(),file=await f.file('broken.txt'),owned=await f.create([file.id])
 await pool.query("update teloa_artifact_snapshots set content=jsonb_set(content,'{contentBase64}',to_jsonb($3::text)) where owner_id=$1 and snapshot_id=$2",[f.ownerId,file.id,Buffer.alloc(file.value.bytes).toString('base64')])
 await assert.rejects(f.prepare([owned.artifactId]),{code:'teloa/storage-corrupt'})
 await pool.query('update teloa_artifact_snapshots set content=$3 where owner_id=$1 and snapshot_id=$2',[f.ownerId,file.id,JSON.stringify({...file.value,path:'another-name.txt'})])
 await assert.rejects(f.prepare([owned.artifactId]),{code:'teloa/storage-corrupt'})
 await pool.query('delete from teloa_artifact_files where owner_id=$1',[f.ownerId]);await pool.query('delete from teloa_artifact_snapshots where owner_id=$1',[f.ownerId])
 const missing=await f.prepare([owned.artifactId]);assert.deepEqual(missing.blockedBy,['missing-content']);assert.deepEqual(missing.items,[])
})

test('正文分批读取；撤权或取消后回收事务，不再读取后续文件',async()=>{
 const f=await fixture(),ids:string[]=[]
 for(let i=0;i<9;i++)ids.push((await f.file('batch-'+i+'.txt')).id)
 const owned=await f.create(ids),batches:number[]=[]
 const observed=observeQueries((sql,values)=>{if(sql.startsWith('select snapshot_id,content'))batches.push((values[1] as string[]).length)})
 assert.equal((await f.prepare([owned.artifactId],observed)).items.length,9);assert.deepEqual(batches,[8,1])
 for(const cancel of [false,true]){
  let reads=0,valid=true;const abort=new AbortController(),lease=Object.freeze({assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked');return undefined}})
  const revoked=observeQueries(sql=>{if(sql.startsWith('select snapshot_id,content')){reads++;if(cancel)abort.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(f.prepare([owned.artifactId],revoked,abort.signal,lease),cancel?/cancelled/:{code:'teloa/forbidden'});assert.equal(reads,1);assert.equal(pool.totalCount,pool.idleCount)
 }
 for(const invalid of [undefined,{assertCurrent(){return Promise.reject(Error('async'))}}])await assert.rejects(prepareTeamPurgeArtifactSnapshots(pool,f.actor,f.request([owned.artifactId]),invalid as never,new AbortController().signal),{code:'teloa/forbidden'})
 assert.equal((await pool.query('select count(*)::int n from teloa_artifact_snapshots where owner_id=$1',[f.ownerId])).rows[0].n,9)
})

test('历史版本超限不把截断后的使用关系当作完整清单',async()=>{
 const f=await fixture(),owned=await f.create([])
 await pool.query("insert into teloa_artifact_versions(owner_id,artifact_id,number,source,content,created_at) select owner_id,artifact_id,n,source,content,created_at from teloa_artifact_versions cross join generate_series(2,10001) n where owner_id=$1 and artifact_id=$2 and number=1",[f.ownerId,owned.artifactId])
 await pool.query('update teloa_artifacts set current_version=10001 where owner_id=$1 and id=$2',[f.ownerId,owned.artifactId])
 const result=await f.prepare([owned.artifactId]);assert.deepEqual(result.blockedBy,['limit']);assert.deepEqual(result.items,[])
})
