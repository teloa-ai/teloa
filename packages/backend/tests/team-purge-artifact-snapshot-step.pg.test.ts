import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import type {PoolClient} from 'pg'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactSnapshotStore} from '../src/work/artifact-snapshots.ts'
import {ArtifactMessageStore} from '../src/work/artifact-messages.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {prepareTeamPurgeArtifactSnapshots} from '../src/work/team-purge-artifact-snapshots.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeNativeManifest,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {TeamPurgeArtifactStepService,type TeamPurgeArtifactStepPorts} from '../src/work/team-purge-artifact-step.ts'
import {TeamPurgeArtifactSnapshotStepService} from '../src/work/team-purge-artifact-snapshot-step.ts'
import {WorkError} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal,native:TeamPurgeNativeManifest={evidenceHash:'a'.repeat(64),blockedBy:[],sessions:[]}
const ports:TeamPurgeArtifactStepPorts={authorize:async()=>seal,verifyReferences:async()=>seal},sha=(data:string)=>createHash('sha256').update(data).digest('hex')
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve}}
/** 非成果存储、原归档和全局许可是明确夹具；实际记录与文件准备、发布、两阶段删除和回执均不替换。 */
async function fixture(count=1,withShared=true){
 const ownerId=randomUUID(),scope='snapshot_step',archiveRequestId=randomUUID(),actor={ownerId,scopeIds:[scope]},identity={id:randomUUID,now:()=> '2030-05-01T00:00:00.000Z'}
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 await pool.query("insert into teloa_business_scopes values($1,$2,$3,'文件清除','domain',$4)",[ownerId,space.id,scope,identity.now()])
 await pool.query("insert into teloa_team_work_gates values($1,$2,'archived',$3,$4,$5,$6,$6,'[]',false)",[ownerId,scope,randomUUID(),archiveRequestId,'a'.repeat(64),identity.now()])
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:['source']})),snapshots=new ArtifactSnapshotStore(pool),publications=new ArtifactPublicationService(pool,identity)
 const file=async(name:string,sessionId='source')=>{const text='不可泄漏的文件 '+name,value={schema:'teloa.file-snapshot/v1' as const,sessionId,id:sha(name),path:name,bytes:Buffer.byteLength(text),sha256:sha(text),capturedAt:identity.now(),contentBase64:Buffer.from(text).toString('base64')};return {id:await snapshots.save(ownerId,value),value}}
 const source={kind:'session' as const,id:'source',scope,version:'fixed',title:'原会话'},content={title:'成果',sections:[{id:'body',title:'正文',text:'原成果正文'}],snapshotIds:[] as string[],note:'原版'}
 const create=(ids:string[],target=scope)=>artifacts.create(ownerId,{requestId:randomUUID(),source:{...source,scope:target},content:{...content,snapshotIds:ids}})
 const own=[] as Awaited<ReturnType<typeof file>>[];for(let i=0;i<count;i++)own.push(await file('own-'+i+'.txt'))
 if(own.length)await create(own.map(row=>row.id))
 const shared=withShared?await file('shared.txt'):undefined
 let copy:string|undefined
 if(shared){const original=await create([shared.id]),preview=await publications.preview(ownerId,{artifactId:original.artifactId,version:1});copy=(await publications.publish(ownerId,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})).artifactId}
 const orphan=await file('orphan.txt','outside'),foreign=await create([],'general')
 const prepare=async(change?:(body:TeamPurgeManifestBody)=>TeamPurgeManifestBody,nativePart=native)=>{
  const request={scope,archiveRequestId,native:nativePart},records=await prepareTeamPurgeArtifactRecords(pool,actor,request,seal,signal())
  const files=await prepareTeamPurgeArtifactSnapshots(pool,actor,{...request,artifactIds:records.artifactIds},seal,signal())
  const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId,scope,archiveRequestId,requestId:randomUUID(),impactHash:'b'.repeat(64),native:nativePart,
   database:{evidenceHash:hash([records.evidenceHash,files.evidenceHash]),blockedBy:[...new Set([...records.blockedBy,...files.blockedBy])],rows:[...records.rows,...files.rows]},files:{evidenceHash:files.evidenceHash,blockedBy:files.blockedBy,items:files.items}}
  const manifest=await new TeamPurgeManifestStore(pool,identity).save(actor,change?change(body):body),command=teamPurgeManifestCommand(manifest),commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
  return {manifest,command,commands,start:async()=>{await commands.reserve(actor,command);await commands.start(actor,command)},records:()=>new TeamPurgeArtifactStepService(pool,identity,ports).execute(actor,command,signal()),files:(p=ports,db=pool,s=signal())=>new TeamPurgeArtifactSnapshotStepService(db,identity,p).execute(actor,command,s)}
 }
 const reference=(db:Pool|PoolClient,id:string)=>db.query("update teloa_artifact_versions set content=jsonb_set(content,'{snapshotIds}',$3::jsonb) where owner_id=$1 and artifact_id=$2",[ownerId,foreign.artifactId,JSON.stringify([id])])
 return {ownerId,scope,actor,identity,own,shared,copy,orphan,foreign,artifacts,snapshots,file,create,prepare,reference}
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

test('先验证原成果完成回执，再清除实际文件字节；共享副本与集合外文件保留，重试不再删除',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start()
 await assert.rejects(plan.files(),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='artifact-records-pending')
 await plan.records();const receipt=await plan.files();assert.equal(receipt.step,'artifact-snapshots/v1');assert.equal(receipt.deletedCount,1);assert.ok(Object.isFrozen(receipt))
 await assert.rejects(f.snapshots.read(f.ownerId,f.own[0]!.id),{code:'teloa/forbidden'})
 assert.deepEqual(await f.snapshots.read(f.ownerId,f.shared!.id),f.shared!.value);assert.deepEqual(await f.snapshots.read(f.ownerId,f.orphan.id),f.orphan.value)
 assert.equal((await f.artifacts.list(f.ownerId,{artifactId:f.copy})).length,1)
 assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1','artifact-snapshots/v1']);assert.equal((await plan.commands.get(f.actor,plan.command))?.state,'started')
 assert.deepEqual(await plan.files({...ports,verifyReferences:async()=>assert.fail('回执重放不扫描已删除文件')}),receipt)
 await assert.rejects(pool.query("delete from teloa_team_purge_step_receipts where owner_id=$1 and step='artifact-snapshots/v1'",[f.ownerId]),/immutable/)
 assert.ok(!JSON.stringify(receipt).includes('不可泄漏'))
})

test('实际字节分批读取；中途取消或撤权不删任何文件，前序成果回执保持有效',async()=>{
 for(const cancel of [false,true]){
  const f=await fixture(9),plan=await f.prepare();await plan.start();await plan.records();const controller=new AbortController();let valid=true;const batches:number[]=[]
  const lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked')}}
  const db=observe((sql,values)=>{if(sql.startsWith('select snapshot_id,content')){batches.push((values[1] as string[]).length);if(cancel)controller.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(plan.files({...ports,authorize:async()=>lease},db,controller.signal),cancel?/cancelled/:{code:'teloa/forbidden'});assert.deepEqual(batches,[8])
  for(const file of f.own)assert.deepEqual(await f.snapshots.read(f.ownerId,file.id),file.value)
  assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1'])
  const reads:number[]=[];assert.equal((await plan.files(ports,observe((sql,values)=>{if(sql.startsWith('select snapshot_id,content'))reads.push((values[1] as string[]).length)}))).deletedCount,9);assert.deepEqual(reads,[8,2])
 }
})

test('实际 DELETE 后取消或撤权仍整笔回滚，原请求随后恢复',async()=>{
 for(const cancel of [false,true]){
  const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();let valid=true,deletes=0;const controller=new AbortController(),lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked')}}
  const db=observe(sql=>{if(sql.startsWith('delete from public.teloa_artifact_snapshots')){deletes++;if(cancel)controller.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(plan.files({...ports,verifyReferences:async()=>lease},db,controller.signal),cancel?/cancelled/:{code:'teloa/forbidden'});assert.equal(deletes,1)
  assert.deepEqual(await f.snapshots.read(f.ownerId,f.own[0]!.id),f.own[0]!.value);assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1'])
  assert.equal(await f.snapshots.save(f.ownerId,f.own[0]!.value),f.own[0]!.id);assert.equal((await plan.files()).deletedCount,1)
 }
})

test('清单行与文件身份、处置、证据必须一致，内容摘要变化也不能沿原计划执行',async()=>{
 for(const kind of ['row','owner','action','reference','sha','content']){
  const f=await fixture(),id=f.own[0]!.id,plan=await f.prepare(body=>kind==='content'?body:{...body,
   database:{...body.database,rows:kind==='row'?body.database.rows.filter(row=>row.table!=='teloa_artifact_snapshots'||row.key.snapshot_id!==id):body.database.rows.map(row=>row.table==='teloa_artifact_snapshots'&&row.key.snapshot_id===id?{...row,...(kind==='owner'?{key:{...row.key,owner_id:randomUUID()}}:kind==='action'?{action:'retain' as const}:kind==='reference'?{referenceHash:'f'.repeat(64)}:{})}:row)},
   files:{...body.files,items:body.files.items.map(item=>item.id===id&&kind==='sha'?{...item,sha256:'f'.repeat(64)}:item)}})
  await plan.start();await plan.records()
  if(kind==='content')await pool.query("update teloa_artifact_snapshots set content=jsonb_set(content,'{path}','\"changed.txt\"') where owner_id=$1 and snapshot_id=$2",[f.ownerId,id])
  await assert.rejects(plan.files(),{code:['sha','content'].includes(kind)?'teloa/version-conflict':'teloa/invalid-input'});assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1'])
  assert.equal((await pool.query('select 1 from teloa_artifact_snapshots where owner_id=$1 and snapshot_id=$2',[f.ownerId,id])).rowCount,1)
 }
})

test('缺索引的正文 JSON 引用仍保留文件，不能因原成果已删就把新使用者忽略',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();await f.reference(pool,f.own[0]!.id)
 assert.equal((await pool.query('select 1 from teloa_artifact_files where owner_id=$1 and snapshot_id=$2',[f.ownerId,f.own[0]!.id])).rowCount,0)
 await assert.rejects(plan.files(),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='artifact-snapshot-retained');assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1'])
})

test('文件先锁定清除时迟到的 JSON 写入等待后拒绝，相同清除请求并发只执行一次',async t=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();const entered=deferred(),release=deferred();t.after(()=>release.resolve())
 const first=plan.files({...ports,verifyReferences:async()=>{entered.resolve();await release.promise;return seal}});await entered.promise
 const second=plan.files(),late=assert.rejects(f.reference(pool,f.own[0]!.id),{code:'23503'})
 await blocked('update teloa_artifact_versions%');release.resolve();const [one,two]=await Promise.all([first,second]);await late;assert.deepEqual(two,one)
 assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1','artifact-snapshots/v1'])
})

test('JSON 引用先持有实际快照键锁时清除等待，提交后重新发现引用并拒绝删除',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();const db=await pool.connect()
 let running:Promise<unknown>|undefined
 try{await db.query('begin');await f.reference(db,f.own[0]!.id);running=assert.rejects(plan.files(),{code:'teloa/version-conflict'});await blocked('%from public.teloa_artifact_snapshot_lifecycle where%');await db.query('commit');await running}
 finally{await db.query('rollback');db.release();await running}
 assert.deepEqual(await f.snapshots.read(f.ownerId,f.own[0]!.id),f.own[0]!.value)
})

test('发布审计中的文件和两类图片映射也持锁，清除后不能插入缺文件引用',{timeout:30000},async()=>{
 for(const kind of ['file','original-image','request-image']){
  const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();const id=f.own[0]!.id,db=await pool.connect()
  // 仅用于直接验证数据库约束的审计形状，不经过应用发布、不会提交，也不当作合法发布副本读取。
  const messageSnapshotId=await new ArtifactMessageStore(pool).save(f.ownerId,{sessionId:'outside',messageId:'audit-image',seq:1,role:'assistant',at:f.identity.now(),text:'审计约束夹具',interrupted:false,omittedBlocks:0,images:[]})
  const image={snapshotId:id,messageSnapshotId},original={content:kind==='file'?{snapshotIds:[id]}:kind==='original-image'?{messageImages:[image]}:{}},request=kind==='request-image'?{messageImages:[image]}:{}
  const insert=(client:Pool|PoolClient)=>client.query(`insert into teloa_artifact_publications(owner_id,artifact_id,request_id,request_spec,source_artifact_id,source_version,original_snapshot,original_provenance,published_at)
   values($1,$2,$3,$4,$2,1,$5,'{}',now())`,[f.ownerId,f.foreign.artifactId,randomUUID(),JSON.stringify(request),JSON.stringify(original)])
  let clearing:Promise<unknown>|undefined
  try{await db.query('begin');await insert(db);clearing=plan.files();await blocked('%from public.teloa_artifact_snapshot_lifecycle where%');await db.query('rollback');await clearing}
  finally{await db.query('rollback');db.release();await clearing}
  await assert.rejects(insert(pool),{code:'23503'});await assert.rejects(f.snapshots.read(f.ownerId,id),{code:'teloa/forbidden'})
 }
})

test('引用触发器或外键结构不完整时拒绝清除，不能用当前无引用代替并发保护',async()=>{
 for(const kind of ['version','publication','storage','lifecycle','foreign-key'] as const){
  const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records()
  const relations={version:'teloa_artifact_versions',publication:'teloa_artifact_publications',storage:'teloa_artifact_snapshots',lifecycle:'teloa_artifact_snapshot_lifecycle'},triggers={version:'teloa_version_snapshot_references',publication:'teloa_publication_snapshot_references',storage:'teloa_snapshot_storage_guard',lifecycle:'teloa_snapshot_lifecycle_guard'}
  if(kind!=='foreign-key')await pool.query(`alter table ${relations[kind]} disable trigger ${triggers[kind]}`)
  else await pool.query('create table teloa_snapshot_future_ref(owner_id text,snapshot_id text,foreign key(owner_id,snapshot_id) references teloa_artifact_snapshots(owner_id,snapshot_id))')
  try{await assert.rejects(plan.files(),{code:'teloa/dependency-unavailable'});assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1'])}
  finally{if(kind!=='foreign-key')await pool.query(`alter table ${relations[kind]} enable trigger ${triggers[kind]}`);else await pool.query('drop table teloa_snapshot_future_ref')}
 }
})

test('只有原生捕获文件而没有成果记录时仍走两个真实回执，原生范围之外的文件保留',async()=>{
 const f=await fixture(0,false),file=await f.file('native-owned.txt','owned'),files=[{name:'session.v4.jsonl',bytes:1,sha256:'a'.repeat(64)}],snapshotHash='b'.repeat(64)
 // 原生日志正文及磁盘是明确夹具；本项只验数据库捕获文件与两个真实步骤的串联。
 const nativePart:TeamPurgeNativeManifest={...native,sessions:[{sessionId:'owned',referenceHash:'c'.repeat(64),action:'purge',snapshot:{snapshotHash,files,manifestHash:hash({sessionId:'owned',snapshotHash,files})}}]}
 const plan=await f.prepare(undefined,nativePart);await plan.start();assert.equal((await plan.records()).deletedCount,0);assert.equal((await plan.files()).deletedCount,1)
 await assert.rejects(f.snapshots.read(f.ownerId,file.id),{code:'teloa/forbidden'});assert.deepEqual(await f.snapshots.read(f.ownerId,f.orphan.id),f.orphan.value)
})

test('缺当前许可、异步许可或跨本人范围不能清除；提交丢响应后仍按原回执恢复',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records()
 await assert.rejects(new TeamPurgeArtifactSnapshotStepService(pool,f.identity).execute(f.actor,plan.command,signal()),{code:'teloa/forbidden'})
 await assert.rejects(plan.files({...ports,authorize:async()=>({assertCurrent(){return Promise.reject(Error('async'))}})} as never),{code:'teloa/forbidden'})
 for(const actor of [{...f.actor,scopeIds:[]},{...f.actor,ownerId:randomUUID()}])await assert.rejects(new TeamPurgeArtifactSnapshotStepService(pool,f.identity,ports).execute(actor,plan.command,signal()))
 await assert.rejects(plan.files(ports,observe(sql=>{if(sql==='commit')throw Error('response lost')})),/response lost/)
 await assert.rejects(plan.files({...ports,authorize:async()=>{throw new WorkError('teloa/forbidden','revoked')}}),{code:'teloa/forbidden'})
 const receipt=await plan.files();assert.equal(receipt.deletedCount,1);assert.deepEqual(await receipts(f.ownerId),['artifact-records/v1','artifact-snapshots/v1'])
})

test('删除已执行但尚未提交时，并发重复保存不能在提交后重新创建原文件',{timeout:30000},async t=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records();const entered=deferred(),release=deferred();t.after(()=>release.resolve())
 const clearing=plan.files(ports,observe(async sql=>{if(sql.startsWith('delete from public.teloa_artifact_snapshots')){entered.resolve();await release.promise}}));await entered.promise
 const saving=f.snapshots.save(f.ownerId,f.own[0]!.value).then(value=>({value,error:undefined}),error=>({value:undefined,error}))
 await blocked('insert into teloa_artifact_snapshots%')
 const unrelated=await f.file('concurrent-other.txt');assert.deepEqual(await f.snapshots.read(f.ownerId,unrelated.id),unrelated.value)
 release.resolve();await clearing;const result=await saving
 assert.equal(result.error?.code,'teloa/source-unavailable','同一快照的保存不得复活已清除内容')
 await assert.rejects(f.snapshots.read(f.ownerId,f.own[0]!.id),{code:'teloa/forbidden'})
})

test('永久清除标记跨实例保留且不可撤销，不影响共享文件及其他本人的同一内容',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();await plan.records()
 const id=f.own[0]!.id,key=[f.ownerId,id]
 await assert.rejects(pool.query("update teloa_artifact_snapshot_lifecycle set state='purged',request_id=$3,manifest_hash=$4,row_hash=$4 where owner_id=$1 and snapshot_id=$2",[...key,plan.command.requestId,'f'.repeat(64)]),/immutable/)
 await plan.files()
 const store=new ArtifactSnapshotStore(pool)
 await assert.rejects(store.save(f.ownerId,f.own[0]!.value),{code:'teloa/source-unavailable'})
 await assert.rejects(pool.query("delete from teloa_artifact_snapshot_lifecycle where owner_id=$1 and snapshot_id=$2",key),/immutable/)
 await assert.rejects(pool.query("update teloa_artifact_snapshot_lifecycle set state='live',request_id=null,manifest_hash=null,row_hash=null where owner_id=$1 and snapshot_id=$2",key),/immutable/)
 assert.equal(await store.save(f.ownerId,f.shared!.value),f.shared!.id)
 const another=randomUUID();assert.equal(await store.save(another,f.own[0]!.value),id);assert.deepEqual(await store.read(another,id),f.own[0]!.value)
 const row=(await pool.query('select * from teloa_artifact_snapshot_lifecycle where owner_id=$1 and snapshot_id=$2',key)).rows[0]
 assert.equal(row.state,'purged');assert.equal(row.request_id,plan.command.requestId);assert.equal(row.manifest_hash,plan.command.manifestHash)
 assert.ok(!JSON.stringify(row).includes('不可泄漏'));assert.ok(!Object.hasOwn(row,'content'))
})
