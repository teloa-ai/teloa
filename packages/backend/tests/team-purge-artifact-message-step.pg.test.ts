import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import type {PoolClient} from 'pg'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactMessageStore} from '../src/work/artifact-messages.ts'
import {ArtifactSnapshotStore} from '../src/work/artifact-snapshots.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {prepareTeamPurgeArtifactMessages} from '../src/work/team-purge-artifact-messages.ts'
import {prepareTeamPurgeArtifactSnapshots} from '../src/work/team-purge-artifact-snapshots.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeNativeManifest,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {TeamPurgeArtifactStepService,type TeamPurgeArtifactStepPorts} from '../src/work/team-purge-artifact-step.ts'
import {TeamPurgeArtifactSnapshotStepService} from '../src/work/team-purge-artifact-snapshot-step.ts'
import {TeamPurgeArtifactMessageStepService} from '../src/work/team-purge-artifact-message-step.ts'
import {WorkError,type SavedArtifactMessage} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal,native:TeamPurgeNativeManifest={evidenceHash:'a'.repeat(64),blockedBy:[],sessions:[]}
const ports:TeamPurgeArtifactStepPorts={authorize:async()=>seal,verifyReferences:async()=>seal},sha=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex')
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve}}
const nativeOf=(sessionId:string):TeamPurgeNativeManifest=>{const files=[{name:'session.v4.jsonl',bytes:1,sha256:'a'.repeat(64)}],snapshotHash='b'.repeat(64);return {...native,sessions:[{sessionId,action:'purge',referenceHash:'c'.repeat(64),snapshot:{files,snapshotHash,manifestHash:hash({sessionId,snapshotHash,files})}}]}}
/** 原归档、全局许可及非成果存储是明确夹具；三个准备器及三个删除步骤均走真实服务。 */
async function fixture(withOwn=true,withShared=true){
 const ownerId=randomUUID(),scope='message_step',archiveRequestId=randomUUID(),actor={ownerId,scopeIds:[scope]},identity={id:randomUUID,now:()=> '2030-05-01T00:00:00.000Z'}
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 await pool.query("insert into teloa_business_scopes values($1,$2,$3,'消息清除','domain',$4)",[ownerId,space.id,scope,identity.now()])
 await pool.query("insert into teloa_team_work_gates values($1,$2,'archived',$3,$4,$5,$6,$6,'[]',false)",[ownerId,scope,randomUUID(),archiveRequestId,'a'.repeat(64),identity.now()])
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:['source']})),messages=new ArtifactMessageStore(pool),files=new ArtifactSnapshotStore(pool)
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1N8AAAAASUVORK5CYII=','base64'),publications=new ArtifactPublicationService(pool,identity,async()=>png)
 const source={kind:'session' as const,id:'source',scope,version:'fixed',title:'原会话'},content={title:'成果',sections:[{id:'body',title:'正文',text:'不可泄漏的成果正文'}],snapshotIds:[] as string[],note:'固定版本'}
 const message=async(seq:number,sessionId='source',changes:Partial<SavedArtifactMessage>={})=>{const value:SavedArtifactMessage={sessionId,messageId:'m'+seq,seq,role:'assistant',at:identity.now(),text:'不可泄漏的消息 '+seq,interrupted:false,omittedBlocks:0,images:[],...changes};return {id:await messages.save(ownerId,value),value}}
 const file=async(name:string)=>{const data=Buffer.from(name),value={schema:'teloa.file-snapshot/v1' as const,sessionId:'source',id:sha(name),path:name,bytes:data.length,sha256:sha(data),capturedAt:identity.now(),contentBase64:data.toString('base64')};return {id:await files.save(ownerId,value),value}}
 const create=(ids:string[],target=scope,snapshotIds:string[]=[])=>artifacts.create(ownerId,{requestId:randomUUID(),source:{...source,scope:target},content:{...content,snapshotIds,messageSnapshotIds:ids}})
 const own=withOwn?await message(1):undefined,ownFile=withOwn?await file('own.txt'):undefined
 if(own)await create([own.id],scope,[ownFile!.id])
 const shared=withShared?await message(2,'source',{images:[{blockIndex:0,attachment:{attachmentId:'sha256:'+sha(png),mediaType:'image/png',bytes:png.length,width:1,height:1}}]}):undefined
 let copy:string|undefined,sharedFile:string|undefined
 if(shared){const original=await create([shared.id]),preview=await publications.preview(ownerId,{artifactId:original.artifactId,version:1});sharedFile=preview.messageImages![0]!.snapshotId;copy=(await publications.publish(ownerId,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,messageImages:preview.messageImages,target:{kind:'team',scope:'general'}})).artifactId}
 const orphan=await message(3,'outside'),foreign=await create([],'general')
 const prepare=async(change?:(body:TeamPurgeManifestBody)=>TeamPurgeManifestBody|Promise<TeamPurgeManifestBody>,nativePart=native)=>{
  const request={scope,archiveRequestId,native:nativePart},records=await prepareTeamPurgeArtifactRecords(pool,actor,request,seal,signal()),part={...request,artifactIds:records.artifactIds}
  const messagePart=await prepareTeamPurgeArtifactMessages(pool,actor,part,seal,signal()),filePart=await prepareTeamPurgeArtifactSnapshots(pool,actor,part,seal,signal())
  const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId,scope,archiveRequestId,requestId:randomUUID(),impactHash:'b'.repeat(64),native:nativePart,
   database:{evidenceHash:hash([records.evidenceHash,messagePart.evidenceHash,filePart.evidenceHash]),blockedBy:[...new Set([...records.blockedBy,...messagePart.blockedBy,...filePart.blockedBy])],rows:[...records.rows,...messagePart.rows,...filePart.rows]},files:{evidenceHash:filePart.evidenceHash,blockedBy:filePart.blockedBy,items:filePart.items}}
  const manifest=await new TeamPurgeManifestStore(pool,identity).save(actor,change?await change(body):body),command=teamPurgeManifestCommand(manifest),commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
  return {manifest,command,commands,start:async()=>{await commands.reserve(actor,command);await commands.start(actor,command)},records:()=>new TeamPurgeArtifactStepService(pool,identity,ports).execute(actor,command,signal()),files:()=>new TeamPurgeArtifactSnapshotStepService(pool,identity,ports).execute(actor,command,signal()),messages:(p=ports,db=pool,s=signal())=>new TeamPurgeArtifactMessageStepService(db,identity,p).execute(actor,command,s)}
 }
 const reference=(db:Pool|PoolClient,id:string)=>db.query("update teloa_artifact_versions set content=jsonb_set(content,'{messageSnapshotIds}',$3::jsonb) where owner_id=$1 and artifact_id=$2",[ownerId,foreign.artifactId,JSON.stringify([id])])
 return {ownerId,scope,actor,identity,own,ownFile,shared,sharedFile,copy,orphan,foreign,artifacts,messages,files,message,file,create,prepare,reference}
}
function observe(callback:(sql:string,values:unknown[])=>void|Promise<void>):Pool{return new Proxy(pool,{get(target,key,receiver){
 if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,name,r){
  if(name==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);await callback(String(args[0]),args[1] as unknown[]??[]);return result}
  const value=Reflect.get(client,name,r);return typeof value==='function'?value.bind(client):value
 }})}
 const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
}})}
async function receipts(owner:string){return (await pool.query('select step from teloa_team_purge_step_receipts where owner_id=$1 order by step',[owner])).rows.map(row=>row.step)}
async function blocked(pattern:string){const end=Date.now()+5000;while(Date.now()<end){if((await pool.query('select 1 from pg_stat_activity where datname=current_database() and query like $1 and cardinality(pg_blocking_pids(pid))>0',[pattern])).rowCount)return;await new Promise(resolve=>setTimeout(resolve,10))}assert.fail('未观察到真实锁等待')}

test('原成果回执之后实际清除文件和消息；独立发布的正文、消息和图片继续可读',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start()
 await assert.rejects(plan.messages(),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='artifact-records-pending')
 await plan.records();assert.equal((await plan.files()).deletedCount,1);const receipt=await plan.messages();assert.equal(receipt.deletedCount,1);assert.equal(receipt.step,'artifact-messages/v1')
 await assert.rejects(f.messages.read(f.ownerId,f.own!.id),{code:'teloa/forbidden'});await assert.rejects(f.files.read(f.ownerId,f.ownFile!.id),{code:'teloa/forbidden'})
 assert.deepEqual(await f.messages.read(f.ownerId,f.shared!.id),f.shared!.value);assert.deepEqual(await f.messages.read(f.ownerId,f.orphan.id),f.orphan.value)
 assert.ok(await f.files.read(f.ownerId,f.sharedFile!));assert.equal((await f.artifacts.list(f.ownerId,{artifactId:f.copy})).length,1)
 assert.deepEqual(await plan.messages({...ports,verifyReferences:async()=>assert.fail('重放不重新扫描已删除内容')}),receipt);assert.ok(Object.isFrozen(receipt));assert.ok(!JSON.stringify(receipt).includes('不可泄漏'))
 assert.deepEqual(await receipts(f.ownerId),['artifact-messages/v1','artifact-records/v1','artifact-snapshots/v1']);assert.equal((await plan.commands.get(f.actor,plan.command))?.state,'started')
 await assert.rejects(pool.query("delete from teloa_team_purge_step_receipts where owner_id=$1 and step='artifact-messages/v1'",[f.ownerId]),/immutable/)
})

test('只有原生捕获消息时仍要求原成果回执；逐批取消撤权回滚，沿原清单恢复',async()=>{
 for(const cancel of [false,true]){
  const f=await fixture(false,false);for(let i=0;i<65;i++)await f.message(i,'owned')
  const plan=await f.prepare(undefined,nativeOf('owned'));await plan.start();assert.equal((await plan.records()).deletedCount,0)
  let valid=true;const controller=new AbortController(),batches:number[]=[],lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked')}}
  const db=observe((sql,values)=>{if(sql.startsWith('select snapshot_id,content')){batches.push((values[1] as string[]).length);if(cancel)controller.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(plan.messages({...ports,authorize:async()=>lease},db,controller.signal),cancel?/cancelled/:{code:'teloa/forbidden'});assert.deepEqual(batches,[64]);assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1'])
  const reads:number[]=[];assert.equal((await plan.messages(ports,observe((sql,values)=>{if(sql.startsWith('select snapshot_id,content'))reads.push((values[1] as string[]).length)}))).deletedCount,65);assert.deepEqual(reads,[64,1])
  assert.deepEqual(await f.messages.read(f.ownerId,f.orphan.id),f.orphan.value)
 }
})

test('较大合法消息按实际序列化总量限流，每批低于4MiB而不是只数64条',async()=>{
 const f=await fixture(false,false);for(let i=0;i<65;i++)await f.message(i,'owned',{text:'x'+'\u0001'.repeat(15999)})
 const sizes=new Map((await pool.query("select snapshot_id,octet_length(content::text) size from teloa_artifact_message_snapshots where owner_id=$1",[f.ownerId])).rows.map(row=>[row.snapshot_id,row.size as number]))
 const plan=await f.prepare(undefined,nativeOf('owned'));await plan.start();await plan.records();const batches:string[][]=[]
 assert.equal((await plan.messages(ports,observe((sql,values)=>{if(sql.startsWith('select snapshot_id,content'))batches.push(values[1] as string[])}))).deletedCount,65)
 assert.ok(batches[0]!.length<64);assert.equal(batches.flat().length,65);assert.ok(batches.every(ids=>ids.reduce((sum,id)=>sum+sizes.get(id)!,0)<=4*1024*1024))
})

test('实际删除后取消或撤权，正文和永久标记一起回滚，前序回执不重做',async()=>{
 for(const cancel of [false,true]){
  const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();let valid=true;const controller=new AbortController(),lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked')}}
  await assert.rejects(plan.messages({...ports,verifyReferences:async()=>lease},observe(sql=>{if(sql.startsWith('delete from public.teloa_artifact_message_snapshots')){if(cancel)controller.abort(Error('cancelled'));else valid=false}}),controller.signal),cancel?/cancelled/:{code:'teloa/forbidden'})
  assert.equal(await f.messages.save(f.ownerId,f.own!.value),f.own!.id);assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1']);assert.equal((await plan.messages()).deletedCount,1)
 }
})

test('错误本人、主键、摘要及集合外消息不能清除，错误地把共享消息标为删除也被真实引用拒绝',async()=>{
 for(const kind of ['owner','key','hash','outside','shared','content']){
  const f=await fixture(),plan=await f.prepare(async body=>{
   let rows=body.database.rows.map(row=>row.table==='teloa_artifact_message_snapshots'&&row.key.snapshot_id===f.own!.id?{...row,...(kind==='owner'?{key:{...row.key,owner_id:randomUUID()}}:kind==='key'?{key:{...row.key,extra:'forged'}}:kind==='hash'?{rowHash:'f'.repeat(64)}:{})}:row)
   if(kind==='outside'){const row=(await pool.query("select encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') hash from teloa_artifact_message_snapshots s where owner_id=$1 and snapshot_id=$2",[f.ownerId,f.orphan.id])).rows[0];rows=[...rows,{table:'teloa_artifact_message_snapshots',key:{owner_id:f.ownerId,snapshot_id:f.orphan.id},rowHash:row.hash,action:'purge',referenceHash:'e'.repeat(64)}]}
   if(kind==='shared')rows=rows.map(row=>row.table==='teloa_artifact_message_snapshots'?{...row,action:'purge' as const}:row)
   return {...body,database:{...body.database,rows}}
  });await plan.start();await plan.records()
  if(kind==='content')await pool.query("update teloa_artifact_message_snapshots set content=jsonb_set(content,'{text}','\"changed\"') where owner_id=$1 and snapshot_id=$2",[f.ownerId,f.own!.id])
  await assert.rejects(plan.messages(),{code:['owner','key'].includes(kind)?'teloa/invalid-input':'teloa/version-conflict'});assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1'])
  assert.equal((await pool.query('select 1 from teloa_artifact_message_snapshots where owner_id=$1 and snapshot_id=$2',[f.ownerId,f.own!.id])).rowCount,1)
 }
})

test('消息先锁定清除时迟到的JSON引用拒绝；同一清除请求并发只落一份回执',{timeout:30000},async t=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();const entered=deferred(),release=deferred();t.after(()=>release.resolve())
 const first=plan.messages({...ports,verifyReferences:async()=>{entered.resolve();await release.promise;return seal}});await entered.promise
 const second=plan.messages(),late=assert.rejects(f.reference(pool,f.own!.id),{code:'23503'});await blocked('update teloa_artifact_versions%');release.resolve()
 const [one,two]=await Promise.all([first,second]);await late;assert.deepEqual(one,two)
})

test('JSON引用先写入时清除等待，提交后重新检查并保留消息',{timeout:30000},async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();const db=await pool.connect();let clearing:Promise<unknown>|undefined
 try{await db.query('begin');await f.reference(db,f.own!.id);clearing=assert.rejects(plan.messages(),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='artifact-message-retained');await blocked('%from public.teloa_artifact_message_lifecycle where%');await db.query('commit');await clearing}
 finally{await db.query('rollback');db.release();await clearing}
 assert.deepEqual(await f.messages.read(f.ownerId,f.own!.id),f.own!.value)
})

test('删除尚未提交时迟到保存等待后拒绝，其他文件和其他本人的同内容不被阻塞',{timeout:30000},async t=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();const entered=deferred(),release=deferred();t.after(()=>release.resolve())
 const clearing=plan.messages(ports,observe(async sql=>{if(sql.startsWith('delete from public.teloa_artifact_message_snapshots')){entered.resolve();await release.promise}}));await entered.promise
 const saving=assert.rejects(f.messages.save(f.ownerId,f.own!.value),{code:'teloa/source-unavailable'});await blocked('insert into teloa_artifact_message_snapshots%')
 await f.message(88,'outside');await f.file('unrelated.txt');assert.equal(await f.messages.save(randomUUID(),f.own!.value),f.own!.id)
 release.resolve();await clearing;await saving;await assert.rejects(new ArtifactMessageStore(pool).save(f.ownerId,f.own!.value),{code:'teloa/source-unavailable'})
})

test('发布审计的消息数组及两类图片映射都持锁，消息清除后拒绝插入缺失引用',{timeout:30000},async()=>{
 for(const kind of ['message','original-image','request-image']){
  const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();const db=await pool.connect(),image={messageSnapshotId:f.own!.id,snapshotId:f.ownFile!.id}
  // 仅测试数据库引用约束的形状，审计始终回滚，不作为合法应用发布副本使用。
  const original={content:kind==='message'?{messageSnapshotIds:[f.own!.id]}:kind==='original-image'?{messageImages:[image]}:{}},request=kind==='request-image'?{messageImages:[image]}:{}
  const insert=(client:Pool|PoolClient)=>client.query(`insert into teloa_artifact_publications(owner_id,artifact_id,request_id,request_spec,source_artifact_id,source_version,original_snapshot,original_provenance,published_at) values($1,$2,$3,$4,$2,1,$5,'{}',now())`,[f.ownerId,f.foreign.artifactId,randomUUID(),JSON.stringify(request),JSON.stringify(original)])
  let clearing:Promise<unknown>|undefined
  try{await db.query('begin');await insert(db);clearing=plan.messages();await blocked('%from public.teloa_artifact_message_lifecycle where%');await db.query('rollback');await clearing}
  finally{await db.query('rollback');db.release();await clearing}
  await assert.rejects(insert(pool),{code:'23503'})
 }
})

test('缺引用或永久标记保护时拒绝清除，未知入向外键也必须先适配',async()=>{
 const guards=[['teloa_artifact_versions','teloa_version_snapshot_references'],['teloa_artifact_publications','teloa_publication_snapshot_references'],['teloa_artifact_message_snapshots','teloa_message_snapshot_storage_guard'],['teloa_artifact_message_lifecycle','teloa_message_snapshot_lifecycle_guard']] as const
 for(const guard of [...guards,null]){
  const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records()
  if(guard)await pool.query(`alter table ${guard[0]} disable trigger ${guard[1]}`);else await pool.query('create table teloa_message_future_ref(owner_id text,snapshot_id text,foreign key(owner_id,snapshot_id) references teloa_artifact_message_snapshots(owner_id,snapshot_id))')
  try{await assert.rejects(plan.messages(),{code:'teloa/dependency-unavailable'})}finally{if(guard)await pool.query(`alter table ${guard[0]} enable trigger ${guard[1]}`);else await pool.query('drop table teloa_message_future_ref')}
  assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1'])
 }
})

test('原清单准入不能混用文件与消息步骤，永久标记不得删除或还原',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();const db=await pool.connect()
 try{await db.query('begin');for(const [table,id,step]of [['teloa_artifact_message_snapshots',f.own!.id,'artifact-snapshots/v1'],['teloa_artifact_snapshots',f.ownFile!.id,'artifact-messages/v1']]){
  await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step',$4,true)",[f.ownerId,plan.command.requestId,plan.command.manifestHash,step])
  const row=(await db.query(`select teloa_team_purge_row_admitted($3,to_jsonb(s),jsonb_build_object('owner_id',owner_id,'snapshot_id',snapshot_id)) admitted from ${table} s where owner_id=$1 and snapshot_id=$2`,[f.ownerId,id,table])).rows[0];assert.equal(row.admitted,false)
 }}finally{await db.query('rollback');db.release()}
 await assert.rejects(pool.query("update teloa_artifact_message_lifecycle set state='purged',request_id=$3,manifest_hash=$4,row_hash=$4 where owner_id=$1 and snapshot_id=$2",[f.ownerId,f.own!.id,plan.command.requestId,'f'.repeat(64)]),/immutable/)
 await plan.messages();await assert.rejects(pool.query('delete from teloa_artifact_message_lifecycle where owner_id=$1',[f.ownerId]),/immutable/)
 await assert.rejects(pool.query("update teloa_artifact_message_lifecycle set state='live',request_id=null,manifest_hash=null,row_hash=null where owner_id=$1 and snapshot_id=$2",[f.ownerId,f.own!.id]),/immutable/)
 assert.equal(await f.messages.save(f.ownerId,f.shared!.value),f.shared!.id)
})

test('缺当前许可、异步许可或跨本人范围拒绝；提交丢响应后新实例按原回执恢复',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records()
 await assert.rejects(new TeamPurgeArtifactMessageStepService(pool,f.identity).execute(f.actor,plan.command,signal()),{code:'teloa/forbidden'})
 await assert.rejects(plan.messages({...ports,authorize:async()=>({assertCurrent(){return Promise.reject(Error('async'))}})} as never),{code:'teloa/forbidden'})
 for(const actor of [{...f.actor,ownerId:randomUUID()},{...f.actor,scopeIds:[]}])await assert.rejects(new TeamPurgeArtifactMessageStepService(pool,f.identity,ports).execute(actor,plan.command,signal()))
 await assert.rejects(plan.messages(ports,observe(sql=>{if(sql==='commit')throw Error('response lost')})),/response lost/)
 await assert.rejects(plan.messages({...ports,authorize:async()=>{throw new WorkError('teloa/forbidden','revoked')}}),{code:'teloa/forbidden'})
 assert.equal((await plan.messages()).deletedCount,1);assert.deepEqual(await receipts(f.ownerId),['artifact-messages/v1','artifact-records/v1'])
})
