import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactSnapshotStore} from '../src/work/artifact-snapshots.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {ArtifactFeedbackService} from '../src/work/artifact-feedback.ts'
import {readArtifactPublicationSource} from '../src/work/artifact-publication-storage.ts'
import {prepareTeamPurgeArtifactSnapshots} from '../src/work/team-purge-artifact-snapshots.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifestBody,type TeamPurgeDatabaseRow} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeArtifactStepService,type TeamPurgeArtifactStepPorts} from '../src/work/team-purge-artifact-step.ts'
import {WorkError} from '@teloa/contract'
import type {PoolClient} from 'pg'

let pool:Pool,container:StartedPostgreSqlContainer,tables:{name:string;keys:string[]}[]
before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)
 // 测试从实际目录取得 PK，不把执行器的适配表当作期望结果。
 tables=(await pool.query(`select c.relname name,array_agg(a.attname::text order by k.ordinality) keys from pg_class c join pg_namespace n on n.oid=c.relnamespace
  join pg_constraint p on p.conrelid=c.oid and p.contype='p' cross join lateral unnest(p.conkey) with ordinality k(attnum,ordinality)
  join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum
  where n.nspname='public' and (c.relname='teloa_artifacts' or c.relname like 'teloa_artifact_%' and exists(select 1 from pg_attribute f where f.attrelid=c.oid and f.attname='artifact_id'))
  group by c.relname order by c.relname`)).rows
},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const signal=()=>new AbortController().signal,seal=Object.freeze({assertCurrent(){return undefined}}),native={evidenceHash:'a'.repeat(64),blockedBy:[],sessions:[]}
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve}}
async function capturedRows(owner:string,artifactId:string,action:'purge'|'retain'):Promise<TeamPurgeDatabaseRow[]>{
 const result:TeamPurgeDatabaseRow[]=[]
 for(const {name,keys}of tables){
  const rows=(await pool.query(`select to_jsonb(t) value,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') hash from public.${name} t where owner_id=$1 and ${name==='teloa_artifacts'?'id':'artifact_id'}=$2`,[owner,artifactId])).rows
  for(const row of rows){const key=Object.fromEntries(keys.map(k=>[k,row.value[k]]));result.push({table:name,key,rowHash:row.hash,action,referenceHash:hash({owner,artifactId,name,key})})}
 }
 return result
}
/** 非成果存储和本人许可是明确夹具；真实成果服务、记录/文件准备、清单/命令、SQL 删除和回执均不替换。 */
async function fixture(){
 const ownerId=randomUUID(),scope='artifact_purge',archiveRequestId=randomUUID(),actor={ownerId,scopeIds:[scope]},identity={id:randomUUID,now:()=> '2030-05-01T00:00:00.000Z'}
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 await pool.query("insert into teloa_business_scopes values($1,$2,$3,'成果清除','domain',$4)",[ownerId,space.id,scope,identity.now()])
 await pool.query("insert into teloa_team_work_gates values($1,$2,'archived',$3,$4,$5,$6,$6,'[]',false)",[ownerId,scope,randomUUID(),archiveRequestId,'a'.repeat(64),identity.now()])
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:['source']})),snapshots=new ArtifactSnapshotStore(pool),publications=new ArtifactPublicationService(pool,identity)
 const bytes=Buffer.from('原成果的文件字节'),file=await snapshots.save(ownerId,{schema:'teloa.file-snapshot/v1',sessionId:'source',id:'b'.repeat(64),path:'report.txt',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),capturedAt:identity.now(),contentBase64:bytes.toString('base64')})
 const source={kind:'session' as const,id:'source',scope,version:'fixed',title:'原成果会话'},content={title:'成果',sections:[{id:'body',title:'正文',text:'原成果正文'}],snapshotIds:[file],note:'原版'}
 const original=await artifacts.create(ownerId,{requestId:randomUUID(),source,content}),preview=await publications.preview(ownerId,{artifactId:original.artifactId,version:1})
 const publish=()=>publications.publish(ownerId,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}}),copy=await publish()
 const store=new TeamPurgeManifestStore(pool,identity),commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
 let verified=0
 const ports:TeamPurgeArtifactStepPorts={authorize:async()=>seal,verifyReferences:async(db,a,m)=>{
  verified++;assert.equal(a.ownerId,ownerId)
  const roots=m.body.database.rows.filter(r=>r.table==='teloa_artifacts'&&r.action==='purge').map(r=>r.key.id)
  const actual=(await db.query("select artifact_id,encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex') hash from teloa_artifact_publications p where owner_id=$1 and source_artifact_id=any($2::uuid[]) and not(artifact_id=any($2::uuid[])) order by artifact_id",[ownerId,roots])).rows
  const expected=m.body.database.rows.filter(r=>r.table==='teloa_artifact_publications'&&r.action==='retain').map(r=>({artifact_id:r.key.artifact_id,hash:r.rowHash})).sort((a,b)=>String(a.artifact_id).localeCompare(String(b.artifact_id)))
  if(JSON.stringify(actual)!==JSON.stringify(expected))throw new WorkError('teloa/version-conflict','发布引用已变化')
  return seal
 }}
 const prepare=async(change?:(value:TeamPurgeManifestBody)=>TeamPurgeManifestBody)=>{
  const records=await prepareTeamPurgeArtifactRecords(pool,actor,{scope,archiveRequestId,native},seal,signal())
  const files=await prepareTeamPurgeArtifactSnapshots(pool,actor,{scope,archiveRequestId,artifactIds:records.artifactIds,native},seal,signal())
  const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId,scope,archiveRequestId,requestId:randomUUID(),impactHash:'c'.repeat(64),native,
   database:{evidenceHash:records.evidenceHash,blockedBy:records.blockedBy,rows:records.rows},
   files:{evidenceHash:files.evidenceHash,blockedBy:files.blockedBy,items:files.items}}
  const manifest=await store.save(actor,change?change(body):body),request=teamPurgeManifestCommand(manifest)
  return {manifest,request,start:async()=>{await commands.reserve(actor,request);await commands.start(actor,request)}}
 }
 const execute=(request:unknown,p:TeamPurgeArtifactStepPorts=ports,db:Pool=pool,s=signal())=>new TeamPurgeArtifactStepService(db,identity,p).execute(actor,request,s)
 return {ownerId,scope,actor,identity,source,content,original,copy,preview,file,bytes,artifacts,snapshots,publications,publish,store,commands,ports,prepare,execute,verified:()=>verified}
}
async function unchanged(f:Awaited<ReturnType<typeof fixture>>){assert.equal((await f.artifacts.list(f.ownerId,{artifactId:f.original.artifactId})).length,1);assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,0)}
function observe(onQuery:(sql:string)=>void):Pool{return new Proxy(pool,{get(target,key,receiver){
 if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,name,r){if(name==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);onQuery(String(args[0]));return result};const value=Reflect.get(client,name,r);return typeof value==='function'?value.bind(client):value}})}
 const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
}})}

test('真实原成果记录按原清单删除，独立副本、文件和发布审计仍可读取，回执与删除原子保存',async()=>{
 const f=await fixture(),plan=await f.prepare(),copyBefore=await f.artifacts.list(f.ownerId,{artifactId:f.copy.artifactId})
 await plan.start();const receipt=await f.execute(plan.request)
 assert.equal(receipt.deletedCount,plan.manifest.body.database.rows.filter(r=>r.action==='purge').length);assert.equal(receipt.step,'artifact-records/v1');assert.ok(Object.isFrozen(receipt))
 assert.equal((await pool.query('select count(*)::int n from teloa_artifacts where owner_id=$1 and id=$2',[f.ownerId,f.original.artifactId])).rows[0].n,0)
 assert.deepEqual(await f.artifacts.list(f.ownerId,{artifactId:f.copy.artifactId}),copyBefore)
 const published=(await readArtifactPublicationSource(pool,f.ownerId,f.copy.artifactId,1)).source
 assert.ok('artifactId' in published);assert.equal(published.artifactId,f.original.artifactId)
 assert.equal((await f.snapshots.read(f.ownerId,f.file)).contentBase64,f.bytes.toString('base64'))
 assert.equal((await f.commands.get(f.actor,plan.request))?.state,'started','单一步骤不冒充整个团队清除完成')
 assert.equal((await pool.query('select count(*)::int n from teloa_team_work_gates where owner_id=$1',[f.ownerId])).rows[0].n,1)
 assert.deepEqual(await f.execute(plan.request,{...f.ports,verifyReferences:async()=>assert.fail('原回执重放不得重新删除或重建清单')}),receipt)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,1)
 for(const action of ['delete from','update'])await assert.rejects(pool.query(action==='update'?'update teloa_team_purge_step_receipts set deleted_count=0 where owner_id=$1':'delete from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId]),/immutable/)
 await assert.rejects(pool.query('delete from teloa_artifact_publications where owner_id=$1 and artifact_id=$2',[f.ownerId,f.copy.artifactId]),/immutable/)
})

test('命令未开始、缺当前许可或引用核对端口时不能产生删除，也不能靠设置请求号打开不可变记录',async()=>{
 const f=await fixture(),plan=await f.prepare();await f.commands.reserve(f.actor,plan.request)
 await assert.rejects(f.execute(plan.request),{code:'teloa/conflict'})
 const db=await pool.connect()
 try{await db.query('begin');await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','artifact-records/v1',true)",[f.ownerId,plan.request.requestId,plan.request.manifestHash]);await assert.rejects(db.query('delete from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2',[f.ownerId,f.original.artifactId]),/immutable/)}finally{await db.query('rollback');db.release()}
 await f.commands.start(f.actor,plan.request)
 await assert.rejects(new TeamPurgeArtifactStepService(pool,f.identity).execute(f.actor,plan.request,signal()),{code:'teloa/forbidden'})
 for(const authorize of [async()=>undefined,async()=>({assertCurrent(){return Promise.reject(Error('async'))}})])await assert.rejects(f.execute(plan.request,{...f.ports,authorize} as never),{code:'teloa/forbidden'})
 await assert.rejects(f.execute(plan.request,{...f.ports,verifyReferences:async()=>undefined} as never),{code:'teloa/forbidden'})
 await unchanged(f)
})

test('删除事务中途撤权或取消整体回滚，原请求可重试且连接不保留删除上下文',async()=>{
 for(const cancelled of [false,true]){
  const f=await fixture(),plan=await f.prepare();await plan.start();let valid=true,deletes=0;const abort=new AbortController()
  const lease=Object.freeze({assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked');return undefined}})
  const db=observe(sql=>{if(sql.startsWith('delete from public.')){deletes++;if(cancelled)abort.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(f.execute(plan.request,{...f.ports,authorize:async()=>lease},db,abort.signal),cancelled?/cancelled/:{code:'teloa/forbidden'})
  assert.equal(deletes,1);await unchanged(f)
  await assert.rejects(pool.query('delete from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2',[f.ownerId,f.original.artifactId]),/immutable/)
  assert.ok((await f.execute(plan.request)).deletedCount>0)
 }
})

test('准备后保留前新增依附记录、正文修订或发布会使原集合失效，不能按当前内容重新推导删除目标',async()=>{
 for(const kind of ['feedback','content','publication']){
  const f=await fixture(),plan=await f.prepare()
  if(kind==='feedback')await new ArtifactFeedbackService(pool,f.identity).add(f.ownerId,{requestId:randomUUID(),artifactId:f.original.artifactId,version:1,sectionId:'body',text:'新反馈',source:f.source})
  if(kind==='content')await pool.query("update teloa_artifact_versions set content=jsonb_set(content,'{note}',to_jsonb('changed'::text)) where owner_id=$1 and artifact_id=$2",[f.ownerId,f.original.artifactId])
  if(kind==='publication')await f.publish()
  await plan.start() // 清单核对替身不代替执行器对实际记录的复核。
  await assert.rejects(f.execute(plan.request),{code:'teloa/version-conflict'});await unchanged(f)
 }
})

test('不能只删除来源证据、伪造主键或执行没有适配器的成果表；原集合外的会话引用不得被抹掉',async()=>{
 for(const kind of ['partial','keys','unknown','session']){
  const f=await fixture()
  if(kind==='session')await pool.query('insert into teloa_artifact_input_sources values($1,$2,$3,$4)',[f.ownerId,'retained-session',f.original.artifactId,f.identity.now()])
  const plan=await f.prepare(body=>({...body,database:{...body.database,rows:kind==='partial'?body.database.rows.filter(r=>r.table==='teloa_artifact_source_snapshots'):kind==='keys'?body.database.rows.map(r=>r.table==='teloa_artifacts'&&r.action==='purge'?{...r,key:{id:r.key.id!,unexpected:'x'}}:r):kind==='unknown'?[...body.database.rows,{table:'teloa_artifact_unhandled',key:{id:randomUUID()},rowHash:'a'.repeat(64),referenceHash:'b'.repeat(64),action:'purge'}]:body.database.rows}}))
  if(kind==='session')await assert.rejects(plan.start(),{code:'teloa/conflict'})
  else{await plan.start();await assert.rejects(f.execute(plan.request),{code:kind==='partial'?'teloa/version-conflict':kind==='keys'?'teloa/invalid-input':'teloa/dependency-unavailable'})}
  await unchanged(f)
 }
})

test('跨本人和范围不能借用已开始命令；清单中同本人的另一团队成果也不能被本步骤删除',async()=>{
 const f=await fixture(),other=await fixture(),plan=await f.prepare();await plan.start()
 await assert.rejects(new TeamPurgeArtifactStepService(pool,f.identity,f.ports).execute({...f.actor,scopeIds:[]},plan.request,signal()),{code:'teloa/forbidden'})
 await assert.rejects(new TeamPurgeArtifactStepService(pool,f.identity,f.ports).execute(other.actor,plan.request,signal()),{code:'teloa/not-found'})
 await unchanged(f)
 const g=await fixture(),foreign=await g.artifacts.create(g.ownerId,{requestId:randomUUID(),source:{...g.source,scope:'general'},content:g.content}),rows=await capturedRows(g.ownerId,foreign.artifactId,'purge')
 const forged=await g.prepare(body=>({...body,database:{...body.database,rows}}));await forged.start();await assert.rejects(g.execute(forged.request),{code:'teloa/version-conflict'});await unchanged(g)
})

async function waitForBlockedQuery(pattern:string){const end=Date.now()+5000;while(Date.now()<end){if((await pool.query('select 1 from pg_stat_activity where datname=current_database() and query like $1 and cardinality(pg_blocking_pids(pid))>0',[pattern])).rowCount)return;await new Promise(resolve=>setTimeout(resolve,10))}assert.fail('未观察到真实数据库锁等待')}
test('并发执行同一请求只删除一次；原件已锁定清除时新的发布等待后拒绝',async t=>{
 const f=await fixture(),plan=await f.prepare();await plan.start();const entered=deferred(),release=deferred();t.after(()=>release.resolve())
 const first=f.execute(plan.request,{...f.ports,verifyReferences:async(...args)=>{const lease=await f.ports.verifyReferences(...args);entered.resolve();await release.promise;return lease}})
 await entered.promise
 const second=f.execute(plan.request),late=f.publish(),rejected=assert.rejects(late,{code:'teloa/forbidden'})
 await waitForBlockedQuery('%teloa_artifacts%');release.resolve()
 const [one,two]=await Promise.all([first,second]);await rejected;assert.deepEqual(two,one);assert.equal(f.verified(),1)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,1)
})

async function purgeContext(db:PoolClient,f:Awaited<ReturnType<typeof fixture>>,request:{requestId:string;manifestHash:string},owner:string=f.ownerId){
 await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','artifact-records/v1',true)",[owner,request.requestId,request.manifestHash])
}
test('已开始命令仍不能删除保留行、改写历史或绕过原行摘要；完成回执关闭该步骤的删除入口',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start()
 for(const kind of ['retain','owner','hash','update','row']){
  const db=await pool.connect()
  try{
   await db.query('begin');await purgeContext(db,f,kind==='hash'?{...plan.request,manifestHash:'f'.repeat(64)}:plan.request,kind==='owner'?'different-owner':f.ownerId)
   const id=kind==='retain'?f.copy.artifactId:f.original.artifactId
   if(kind==='row'){
    const old=(await db.query('select * from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2',[f.ownerId,id])).rows[0]
    await db.query('delete from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2',[f.ownerId,id])
    await db.query('insert into teloa_artifact_source_snapshots values($1,$2,$3,$4)',[f.ownerId,id,old.number,JSON.stringify({...old.provenance,extra:'changed'})])
   }
   await assert.rejects(db.query(kind==='update'?'update teloa_artifact_source_snapshots set provenance=provenance where owner_id=$1 and artifact_id=$2':'delete from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2',[f.ownerId,id]),/immutable/)
  }finally{await db.query('rollback');db.release()}
 }
 await unchanged(f)
 const db=await pool.connect(),row=(await pool.query('select to_jsonb(t) value from teloa_artifact_source_snapshots t where owner_id=$1 and artifact_id=$2',[f.ownerId,f.original.artifactId])).rows[0].value
 try{
  await db.query('begin');await purgeContext(db,f,plan.request)
  const admitted=()=>db.query("select teloa_team_purge_row_admitted('teloa_artifact_source_snapshots',$1::jsonb,jsonb_build_object('owner_id',$2::text,'artifact_id',$3::uuid,'number',1)) allowed",[JSON.stringify(row),f.ownerId,f.original.artifactId])
  assert.equal((await admitted()).rows[0].allowed,true)
  await f.execute(plan.request)
  assert.equal((await admitted()).rows[0].allowed,false)
 }finally{await db.query('rollback');db.release()}
})

// 只验证数据库约束，刻意绕过发布服务。临时目标和审计总在回滚事务中，不能被当作有效发布内容读取。
async function rawPublication(db:PoolClient,f:Awaited<ReturnType<typeof fixture>>,source=f.original.artifactId,targetExists=true){
 const id=randomUUID(),request=randomUUID()
 if(targetExists)await db.query('insert into teloa_artifacts select $1,owner_id,$2,request_spec,source_key,current_version from teloa_artifacts where owner_id=$3 and id=$4',[id,request,f.ownerId,f.copy.artifactId])
 return db.query(`insert into teloa_artifact_publications(owner_id,artifact_id,request_id,request_spec,source_artifact_id,source_version,original_snapshot,original_provenance,published_at,source_record)
  select owner_id,$1,$2,request_spec,$3,source_version,original_snapshot,original_provenance,published_at,source_record from teloa_artifact_publications where owner_id=$4 and artifact_id=$5`,[id,request,source,f.ownerId,f.copy.artifactId])
}
test('新发布在数据库层仍要求当前本人的原版本与目标存在，原版本锁覆盖实际插入事务',async t=>{
 const f=await fixture(),other=await fixture()
 for(const [source,target]of [[randomUUID(),true],[other.original.artifactId,true],[f.original.artifactId,false]] as const){
  const db=await pool.connect();try{await db.query('begin');await assert.rejects(rawPublication(db,f,source,target),{code:'23503'})}finally{await db.query('rollback');db.release()}
 }
 const plan=await f.prepare();await plan.start();const db=await pool.connect();t.after(async()=>{await db.query('rollback');db.release()})
 await db.query('begin');await rawPublication(db,f)
 const running=f.execute(plan.request)
 await waitForBlockedQuery('%from public.teloa_artifact_versions%');await db.query('rollback')
 assert.ok((await running).deletedCount>0)
 await db.query('begin');await assert.rejects(rawPublication(db,f),{code:'23503'})
})

test('显式清除本团队发布副本会同时删除其冻结版本和审计，不删除原件或其他目标副本',async()=>{
 const f=await fixture(),copy=await f.publications.publish(f.ownerId,{requestId:randomUUID(),source:f.preview.source,contentHash:f.preview.contentHash,target:{kind:'team',scope:f.scope}})
 const rows=await capturedRows(f.ownerId,copy.artifactId,'purge'),keys=new Set(rows.map(row=>hash([row.table,row.key])))
 const plan=await f.prepare(body=>({...body,database:{...body.database,rows:body.database.rows.filter(row=>keys.has(hash([row.table,row.key])))}}))
 await plan.start();const receipt=await f.execute(plan.request)
 assert.equal(receipt.deletedCount,rows.length);assert.equal((await capturedRows(f.ownerId,copy.artifactId,'purge')).length,0)
 assert.equal((await f.artifacts.list(f.ownerId,{artifactId:f.original.artifactId})).length,1)
 assert.equal((await f.artifacts.list(f.ownerId,{artifactId:f.copy.artifactId})).length,1)
 assert.equal((await f.snapshots.read(f.ownerId,f.file)).contentBase64,f.bytes.toString('base64'))
})

test('固定原成果集合可以清除已完成发布任务，规则历史和独立发布审计仍保持不可变',async()=>{
 const f=await fixture(),ruleId=randomUUID(),jobId=randomUUID()
 // 发布任务、规则是明确 SQL 夹具，用于核对实际完成态触发器及外键；不代替自动发布执行验收。
 const rule={id:ruleId,ownerId:f.ownerId,version:1,name:'原项目成果发布',enabled:false,source:{projectId:randomUUID(),scope:f.scope},target:{kind:'team',scope:'general'},createdAt:f.identity.now(),updatedAt:f.identity.now()}
 await pool.query('insert into teloa_artifact_publication_rule_versions values($1,$2,1,$3)',[f.ownerId,ruleId,JSON.stringify(rule)])
 await pool.query("insert into teloa_artifact_publication_jobs values($1,$2,$3,1,$4,1,array['source'],'completed',1,$5,null,$6,$6)",[f.ownerId,jobId,ruleId,f.original.artifactId,f.copy.artifactId,f.identity.now()])
 await assert.rejects(pool.query('delete from teloa_artifact_publication_jobs where owner_id=$1 and id=$2',[f.ownerId,jobId]),/immutable/)
 const plan=await f.prepare();await plan.start();await f.execute(plan.request)
 assert.equal((await pool.query('select 1 from teloa_artifact_publication_jobs where owner_id=$1',[f.ownerId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_artifact_publication_rule_versions where owner_id=$1',[f.ownerId])).rowCount,1)
 await assert.rejects(pool.query('delete from teloa_artifact_publication_rule_versions where owner_id=$1',[f.ownerId]),/immutable/)
 assert.equal((await f.artifacts.list(f.ownerId,{artifactId:f.copy.artifactId})).length,1)
})

test('事务已提交但响应丢失时，新实例读取原回执且仍要求当前授权',async()=>{
 const f=await fixture(),plan=await f.prepare();await plan.start()
 const db=observe(sql=>{if(sql==='commit')throw Error('response lost')})
 await assert.rejects(f.execute(plan.request,f.ports,db),/response lost/)
 assert.equal((await capturedRows(f.ownerId,f.original.artifactId,'purge')).length,0)
 await assert.rejects(f.execute(plan.request,{...f.ports,authorize:async()=>{throw new WorkError('teloa/forbidden','revoked')}}),{code:'teloa/forbidden'})
 const receipt=await f.execute(plan.request);assert.equal(receipt.deletedCount,plan.manifest.body.database.rows.filter(r=>r.action==='purge').length);assert.equal(f.verified(),1)
})
