import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactMessageStore} from '../src/work/artifact-messages.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {prepareTeamPurgeArtifactMessages} from '../src/work/team-purge-artifact-messages.ts'
import type {WorkAccessLease} from '../src/work/work-access.ts'
import {TeamPurgeManifestStore,teamPurgeManifestEvidenceHash as hash,type TeamPurgeNativeManifest} from '../src/work/team-purge-manifests.ts'
import {WorkError,type SavedArtifactMessage} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal,native:TeamPurgeNativeManifest={evidenceHash:'a'.repeat(64),blockedBy:[],sessions:[]}
const nativeOf=(sessionId:string):TeamPurgeNativeManifest=>{const files=[{name:'session.v4.jsonl',bytes:1,sha256:'a'.repeat(64)}],snapshotHash='b'.repeat(64);return {...native,sessions:[{sessionId,action:'purge',referenceHash:'c'.repeat(64),snapshot:{files,snapshotHash,manifestHash:hash({sessionId,snapshotHash,files})}}]}}
/** 归档和原生日志为明确夹具；成果、消息、发布、实际记录准备及消息清单不替换。 */
async function fixture(){
 const ownerId=randomUUID(),scope='message_team',archiveRequestId=randomUUID(),actor={ownerId,scopeIds:[scope]},identity={id:randomUUID,now:()=> '2030-05-01T00:00:00.000Z'}
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 await pool.query("insert into teloa_business_scopes values($1,$2,$3,'消息清单','domain',$4)",[ownerId,space.id,scope,identity.now()])
 await pool.query("insert into teloa_team_work_gates values($1,$2,'archived',$3,$4,$5,$6,$6,'[]',false)",[ownerId,scope,randomUUID(),archiveRequestId,'a'.repeat(64),identity.now()])
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:['source']})),messages=new ArtifactMessageStore(pool),publications=new ArtifactPublicationService(pool,identity)
 const source={kind:'session' as const,id:'source',scope,version:'fixed',title:'原会话'},content={title:'成果',sections:[{id:'body',title:'正文',text:'不可泄漏的成果正文'}],snapshotIds:[],note:'固定版本'}
 const message=async(seq:number,sessionId='source',images:SavedArtifactMessage['images']=[])=>{const value:SavedArtifactMessage={sessionId,messageId:'m'+seq,seq,role:'assistant',at:identity.now(),text:'不可泄漏的消息 '+seq,interrupted:false,omittedBlocks:0,images};return {id:await messages.save(ownerId,value),value}}
 const create=(ids:string[],target=scope)=>artifacts.create(ownerId,{requestId:randomUUID(),source:{...source,scope:target},content:{...content,messageSnapshotIds:ids}})
 const publish=async(artifactId:string)=>{const preview=await publications.preview(ownerId,{artifactId,version:1});return publications.publish(ownerId,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})}
 const request=(artifactIds:string[],nativePart=native)=>({scope,archiveRequestId,artifactIds,native:nativePart})
 const prepare=(ids:string[],nativePart=native,db=pool,lease:WorkAccessLease=seal,s=signal())=>prepareTeamPurgeArtifactMessages(db,actor,request(ids,nativePart),lease,s)
 return {ownerId,scope,archiveRequestId,actor,identity,source,content,artifacts,messages,publications,message,create,publish,request,prepare}
}
function observe(onQuery:(sql:string,values:unknown[])=>void|Promise<void>):Pool{return {connect:async()=>{const db=await pool.connect();return new Proxy(db,{get(target,key,receiver){
 if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(target.query,target,args);await onQuery(String(args[0]),args[1] as unknown[]??[]);return result}
 const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
}})}} as Pool}

test('实际成果历史和独立发布决定消息处置，清单不泄漏正文且可与真实成果行共同落库',async()=>{
 const f=await fixture(),first=await f.message(1),second=await f.message(2),shared=await f.message(3),own=await f.create([first.id]),original=await f.create([shared.id]),copy=await f.publish(original.artifactId)
 await f.artifacts.revise(f.ownerId,{artifactId:own.artifactId,expectedVersion:1,source:f.source,content:{...f.content,messageSnapshotIds:[second.id]}})
 const records=await prepareTeamPurgeArtifactRecords(pool,f.actor,{scope:f.scope,archiveRequestId:f.archiveRequestId,native},seal,signal()),result=await f.prepare([...records.artifactIds])
 assert.equal(result.area,'artifact-message');assert.deepEqual(result.blockedBy,[])
 assert.deepEqual(new Map(result.rows.map(row=>[row.key.snapshot_id,row.action])),new Map([[first.id,'purge'],[second.id,'purge'],[shared.id,'retain']]))
 assert.deepEqual(await f.prepare([...records.artifactIds].reverse()),result);assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.rows[0]!.key))
 assert.ok(!JSON.stringify(result).includes('不可泄漏'));assert.deepEqual(await f.messages.read(f.ownerId,first.id),first.value)
 assert.equal((await f.artifacts.list(f.ownerId,{artifactId:copy.artifactId})).length,1)
 const body={schema:'teloa.team-purge-manifest/v1',ownerId:f.ownerId,scope:f.scope,archiveRequestId:f.archiveRequestId,requestId:randomUUID(),impactHash:'b'.repeat(64),native,
  database:{evidenceHash:hash([records.evidenceHash,result.evidenceHash]),blockedBy:['not-scanned'],rows:[...records.rows,...result.rows]},files:{evidenceHash:'c'.repeat(64),blockedBy:['not-scanned'],items:[]}}
 const store=new TeamPurgeManifestStore(pool,f.identity),saved=await store.save(f.actor,body);assert.deepEqual(await store.get(f.actor,{scope:f.scope,requestId:body.requestId}),saved)
})

test('未选中的同团队使用者及撤回副本保留消息；缺索引仍看历史正文与发布审计',async()=>{
 const f=await fixture(),message=await f.message(1),one=await f.create([message.id]),two=await f.create([message.id])
 assert.equal((await f.prepare([one.artifactId])).rows[0]?.action,'retain');assert.equal((await f.prepare([one.artifactId,two.artifactId])).rows[0]?.action,'purge')
 const copy=await f.publish(one.artifactId),version=(await f.artifacts.list(f.ownerId,{artifactId:copy.artifactId}))[0]!
 await f.artifacts.withdraw(f.ownerId,{requestId:randomUUID(),artifactId:copy.artifactId,expectedVersion:1,source:version.source})
 await pool.query('delete from teloa_artifact_messages where owner_id=$1 and artifact_id=$2',[f.ownerId,copy.artifactId])
 assert.equal((await f.prepare([one.artifactId,two.artifactId])).rows[0]?.action,'retain')
})

test('发布图片映射保留对应消息，但消息准备不代替原生图片文件的全局清单',async()=>{
 const f=await fixture(),png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1N8AAAAASUVORK5CYII=','base64'),attachmentId='sha256:'+createHash('sha256').update(png).digest('hex')
 const message=await f.message(1,'source',[{blockIndex:0,attachment:{attachmentId,mediaType:'image/png',width:1,height:1,bytes:png.length}}]),original=await f.create([message.id]),publications=new ArtifactPublicationService(pool,f.identity,async()=>png)
 const preview=await publications.preview(f.ownerId,{artifactId:original.artifactId,version:1})
 await publications.publish(f.ownerId,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,messageImages:preview.messageImages,target:{kind:'team',scope:'general'}})
 const result=await f.prepare([original.artifactId]);assert.equal(result.rows[0]?.action,'retain');assert.ok(!JSON.stringify(result).includes(attachmentId));assert.ok(!Object.hasOwn(result,'items'))
})

test('原生独占集合纳入未入成果的捕获消息，空集合不扫描；缺索引且无原生归属时阻塞',async()=>{
 const f=await fixture(),owned=await f.message(1,'owned'),outside=await f.message(2,'outside')
 assert.deepEqual((await f.prepare([],nativeOf('owned'))).rows.map(row=>row.key.snapshot_id),[owned.id])
 const empty=observe(sql=>assert.ok(!sql.includes('from teloa_artifact_')));assert.deepEqual((await f.prepare([],native,empty)).rows,[])
 assert.deepEqual(await f.messages.read(f.ownerId,outside.id),outside.value)
 const message=await f.message(3),artifact=await f.create([message.id]);await pool.query('delete from teloa_artifact_messages where owner_id=$1',[f.ownerId])
 const blocked=await f.prepare([artifact.artifactId]);assert.deepEqual(blocked.blockedBy,['unknown-reference']);assert.deepEqual(blocked.rows,[])
})

test('跨本人、团队或原归档及未扫描的原生范围不能扩张消息集合',async()=>{
 const f=await fixture(),other=await fixture(),message=await f.message(1),own=await f.create([message.id]),foreign=await f.create([message.id],'general')
 await assert.rejects(other.prepare([own.artifactId]),{code:'teloa/version-conflict'});await assert.rejects(f.prepare([foreign.artifactId]),{code:'teloa/forbidden'})
 await assert.rejects(prepareTeamPurgeArtifactMessages(pool,{...f.actor,scopeIds:[]},f.request([]),seal,signal()),{code:'teloa/forbidden'})
 await assert.rejects(prepareTeamPurgeArtifactMessages(pool,f.actor,{...f.request([]),archiveRequestId:randomUUID()},seal,signal()),{code:'teloa/version-conflict'})
 await assert.rejects(f.prepare([own.artifactId,own.artifactId]),{code:'teloa/invalid-input'})
 const blocked=await f.prepare([own.artifactId],{...native,blockedBy:['not-scanned']});assert.deepEqual(blocked.blockedBy,['not-scanned']);assert.deepEqual(blocked.rows,[])
})

test('缺消息正文返回阻塞，损坏内容或身份拒绝；只读事务始终核对同一数据库快照',async()=>{
 const f=await fixture(),message=await f.message(1),artifact=await f.create([message.id]),before=await f.prepare([artifact.artifactId])
 const changed=observe(async sql=>{if(sql.startsWith('with reference_facts'))await pool.query("update teloa_artifact_message_snapshots set content=jsonb_set(content,'{text}','\"changed\"') where owner_id=$1 and snapshot_id=$2",[f.ownerId,message.id])})
 assert.deepEqual(await f.prepare([artifact.artifactId],native,changed),before);await assert.rejects(f.prepare([artifact.artifactId]),{code:'teloa/storage-corrupt'})
 await pool.query('delete from teloa_artifact_messages where owner_id=$1',[f.ownerId]);await pool.query('delete from teloa_artifact_message_snapshots where owner_id=$1',[f.ownerId])
 const missing=await f.prepare([artifact.artifactId]);assert.deepEqual(missing.blockedBy,['missing-content']);assert.deepEqual(missing.rows,[])
})

test('消息按批读取，撤权或取消后不再获取后续正文且回收只读连接',async()=>{
 const f=await fixture();for(let i=0;i<65;i++)await f.message(i,'owned')
 const batches:number[]=[];assert.equal((await f.prepare([],nativeOf('owned'),observe((sql,values)=>{if(sql.startsWith('select snapshot_id,content'))batches.push((values[1] as string[]).length)}))).rows.length,65);assert.deepEqual(batches,[64,1])
 for(const cancel of [false,true]){
  let valid=true,reads=0;const controller=new AbortController(),lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked')}}
  const db=observe(sql=>{if(sql.startsWith('select snapshot_id,content')){reads++;if(cancel)controller.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(f.prepare([],nativeOf('owned'),db,lease,controller.signal),cancel?/cancelled/:{code:'teloa/forbidden'});assert.equal(reads,1);assert.equal(pool.totalCount,pool.idleCount)
 }
 await assert.rejects(f.prepare([],native,pool,{assertCurrent(){return Promise.reject(Error('async'))}} as never),{code:'teloa/forbidden'})
})

test('候选消息超限时不读取正文，也不把截断结果当作完整清单',async()=>{
 const f=await fixture(),message=await f.message(1,'owned')
 // 超限夹具只需有效候选身份；不把尚未读取的模拟正文当作已核验内容。
 await pool.query("insert into teloa_artifact_message_snapshots(owner_id,snapshot_id,content) select $1,encode(sha256(convert_to('message-limit-'||n::text,'UTF8')),'hex'),$2::jsonb from generate_series(1,10000) n",[f.ownerId,JSON.stringify(message.value)])
 const result=await f.prepare([],nativeOf('owned'),observe(sql=>assert.ok(!sql.startsWith('select snapshot_id,content'))));assert.deepEqual(result.blockedBy,['limit']);assert.deepEqual(result.rows,[])
})
