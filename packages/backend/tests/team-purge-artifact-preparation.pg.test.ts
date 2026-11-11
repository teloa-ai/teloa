import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeNativeManifest,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {TeamPurgeArtifactStepService} from '../src/work/team-purge-artifact-step.ts'
import {WorkError} from '@teloa/contract'
import type {WorkAccessLease} from '../src/work/work-access.ts'

let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal,native:TeamPurgeNativeManifest={evidenceHash:'a'.repeat(64),blockedBy:[],sessions:[]}
/** 归档与非成果存储是明确夹具；成果、发布、清单准备、命令和实际删除均使用真实服务。 */
async function fixture(){
 const ownerId=randomUUID(),scope='artifact_records',archiveRequestId=randomUUID(),actor={ownerId,scopeIds:[scope]},identity={id:randomUUID,now:()=> '2030-05-01T00:00:00.000Z'}
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 await pool.query("insert into teloa_business_scopes values($1,$2,$3,'成果记录','domain',$4)",[ownerId,space.id,scope,identity.now()])
 await pool.query("insert into teloa_team_work_gates values($1,$2,'archived',$3,$4,$5,$6,$6,'[]',false)",[ownerId,scope,randomUUID(),archiveRequestId,'a'.repeat(64),identity.now()])
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:['source']})),publications=new ArtifactPublicationService(pool,identity)
 const source={kind:'session' as const,id:'source',scope,version:'fixed',title:'不可泄漏的会话名称'},content={title:'不可泄漏的成果',sections:[{id:'body',title:'正文',text:'不可泄漏的内容'}],snapshotIds:[],note:'不可泄漏的内容'}
 const create=(target=scope)=>artifacts.create(ownerId,{requestId:randomUUID(),source:{...source,scope:target},content})
 const publish=async(artifactId:string,target='general')=>{const preview=await publications.preview(ownerId,{artifactId,version:1});return publications.publish(ownerId,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:target}})}
 const request={scope,archiveRequestId,native},prepare=(db=pool,n=request.native,s=signal(),lease:WorkAccessLease=seal)=>prepareTeamPurgeArtifactRecords(db,actor,{...request,native:n},lease,s)
 const plan=async(rows:Awaited<ReturnType<typeof prepare>>,change?:(body:TeamPurgeManifestBody)=>TeamPurgeManifestBody)=>{
  const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId,scope,archiveRequestId,requestId:randomUUID(),impactHash:'b'.repeat(64),native,
   database:{evidenceHash:rows.evidenceHash,blockedBy:rows.blockedBy,rows:rows.rows},files:{evidenceHash:'c'.repeat(64),blockedBy:[],items:[]}}
  const stored=await new TeamPurgeManifestStore(pool,identity).save(actor,change?change(body):body),command=teamPurgeManifestCommand(stored)
  const commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal});await commands.reserve(actor,command);await commands.start(actor,command)
  return {stored,command,execute:()=>new TeamPurgeArtifactStepService(pool,identity,{authorize:async()=>seal,verifyReferences:async()=>seal}).execute(actor,command,signal())}
 }
 return {ownerId,scope,archiveRequestId,actor,identity,artifacts,publications,source,content,request,prepare,create,publish,plan}
}
function observe(callback:(sql:string,values:unknown[])=>void|Promise<void>):Pool{return {connect:async()=>{const db=await pool.connect();return new Proxy(db,{get(target,key,receiver){
 if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(target.query,target,args);await callback(String(args[0]),args[1] as unknown[]??[]);return result}
 const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
}})}} as Pool}

test('按实际全部版本选出本团队成果和依附行，独立发布审计保留，结果不包含正文',async()=>{
 const f=await fixture(),other=await fixture(),one=await f.create(),two=await f.create(),foreign=await f.create('general'),outside=await other.create()
 await f.artifacts.revise(f.ownerId,{artifactId:one.artifactId,expectedVersion:1,source:{...f.source,version:'revision'},content:{...f.content,note:'最新正文'}})
 const published=await f.publish(two.artifactId),result=await f.prepare()
 assert.equal(result.area,'artifact-records');assert.deepEqual(result.blockedBy,[]);assert.deepEqual(result.dependencies,[])
 assert.deepEqual(result.artifactIds,[one.artifactId,two.artifactId].sort());assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.rows[0]!.key))
 assert.equal(result.rows.filter(row=>row.table==='teloa_artifact_versions'&&row.action==='purge').length,3)
 assert.deepEqual(result.rows.filter(row=>row.action==='retain').map(row=>[row.table,row.key.artifact_id]),[['teloa_artifact_publications',published.artifactId]])
 assert.ok(!JSON.stringify(result).includes('不可泄漏')&&!JSON.stringify(result).includes('最新正文'))
 assert.ok(!JSON.stringify(result).includes(foreign.artifactId)&&!JSON.stringify(result).includes(outside.artifactId))
 assert.deepEqual(await f.prepare(),result)
 const plan=await f.plan(result);await plan.execute()
 assert.equal((await pool.query('select id from teloa_artifacts where owner_id=$1',[f.ownerId])).rowCount,2)
 assert.equal((await f.artifacts.list(f.ownerId,{artifactId:published.artifactId})).length,1)
})

// 直接建立合法外键关系以核对全量关系读取，不能据此宣称各来源工作流已经运行。
async function dependencies(f:Awaited<ReturnType<typeof fixture>>,artifactId:string){
 const task=randomUUID(),draft=randomUUID(),method=randomUUID(),role=randomUUID(),integration=randomUUID(),work=randomUUID(),now=f.identity.now()
 await pool.query("insert into teloa_tasks(id,owner_id,request_id,request_spec,definition,version,state,created_at,updated_at) values($1,$2,$3,'{}',$4,2,'completed',$5,$5)",[task,f.ownerId,randomUUID(),JSON.stringify({scope:f.scope,title:'回执任务',goal:'隐藏目标'}),now])
 await pool.query("insert into teloa_task_completions values($1,$2,2,$3,1,'不可泄漏的结项说明',$4)",[f.ownerId,task,artifactId,now])
 await pool.query("insert into teloa_page_create_drafts(owner_id,id,request_id,entity,title,body,body_hash,status,created_at,updated_at) values($1,$2,$3,'skill','方法','不可泄漏的方法正文',$4,'draft',$5,$5)",[f.ownerId,draft,randomUUID(),'b'.repeat(64),now])
 await pool.query("insert into teloa_method_reuse_requests values($1,$2,'{}',$3,1,'{}',$4,$5,$6)",[f.ownerId,method,artifactId,draft,'b'.repeat(64),now])
 await pool.query("insert into teloa_roles(id,owner_id,request_id,request_spec,definition,version,state,created_at,updated_at) values($1,$2,$3,'{}','{}',1,'retired',$4,$4)",[role,f.ownerId,randomUUID(),now])
 await pool.query("insert into teloa_employee_integrations(id,owner_id,name,role_id,role_version,scope,permissions,max_concurrent,token_hash,expires_at,created_at,updated_at) values($1,$2,'归档集成',$3,1,$4,'[\"read\"]',1,$5,$6,$6,$6)",[integration,f.ownerId,role,f.scope,hash(integration),now])
 await pool.query("insert into teloa_employee_api_work(id,owner_id,integration_id,title,employee_id,employee_version,scope,version,round,state,created_at,updated_at) values($1,$2,$3,'归档工作',$4,1,$5,1,1,'succeeded',$6,$6)",[work,f.ownerId,integration,role,f.scope,now])
 await pool.query("insert into teloa_employee_api_rounds(work_id,round,request_id,task_id,input) values($1,1,$2,$3,'不可泄漏的指令')",[work,randomUUID(),task])
 await pool.query("insert into teloa_employee_api_round_deliveries values($1,1,$2,$3,$4,1,2,1,'不可泄漏的交付说明',$5)",[work,randomUUID(),task,artifactId,now])
 return {task,method,work}
}
test('任务、方法和没有 owner_id 的 API 回执均列出真实依赖，不被隐式加入成果删除集合',async()=>{
 const f=await fixture(),artifact=await f.create(),ids=await dependencies(f,artifact.artifactId),result=await f.prepare()
 assert.deepEqual(result.dependencies.map(row=>[row.table,row.key]),[
  ['teloa_employee_api_round_deliveries',{round:1,work_id:ids.work}],['teloa_method_reuse_requests',{owner_id:f.ownerId,request_id:ids.method}],['teloa_task_completions',{owner_id:f.ownerId,task_id:ids.task}]
 ])
 assert.ok(result.dependencies.every(row=>row.artifactId===artifact.artifactId&&/^[a-f0-9]{64}$/.test(row.rowHash)))
 assert.ok(result.rows.every(row=>!result.dependencies.some(dependency=>dependency.table===row.table)));assert.ok(!JSON.stringify(result).includes('不可泄漏'))
 const plan=await f.plan(result);await assert.rejects(plan.execute(),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='artifact-purge-dependencies')
 assert.equal((await f.artifacts.list(f.ownerId,{artifactId:artifact.artifactId})).length,1)
 assert.equal((await pool.query('select 1 from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rowCount,0)
 // 模拟协调器前序步骤已移除其明确目标；这里只验证当前步骤能沿原清单继续，不模拟完整跨步骤回执。
 await pool.query('delete from teloa_task_completions where owner_id=$1',[f.ownerId]);await pool.query('delete from teloa_method_reuse_requests where owner_id=$1',[f.ownerId]);await pool.query('delete from teloa_employee_api_round_deliveries where work_id=$1',[ids.work])
 assert.ok((await plan.execute()).deletedCount>0)
})

test('原成果在别处时，其已完成发布任务仍是本团队发布副本的外部依赖',async()=>{
 const f=await fixture(),original=await f.create('general'),copy=await f.publish(original.artifactId,f.scope),ruleId=randomUUID(),jobId=randomUUID()
 await pool.query("insert into teloa_artifact_publication_rule_versions values($1,$2,1,'{}')",[f.ownerId,ruleId])
 await pool.query("insert into teloa_artifact_publication_jobs values($1,$2,$3,1,$4,1,array['source'],'completed',1,$5,null,$6,$6)",[f.ownerId,jobId,ruleId,original.artifactId,copy.artifactId,f.identity.now()])
 const result=await f.prepare();assert.deepEqual(result.artifactIds,[copy.artifactId]);assert.equal(result.dependencies.length,1)
 assert.deepEqual(result.dependencies[0]!.key,{id:jobId,owner_id:f.ownerId});assert.equal(result.dependencies[0]!.artifactId,copy.artifactId)
 const plan=await f.plan(result);await assert.rejects(plan.execute(),{code:'teloa/conflict'})
})

test('新增发布或遗漏保留审计即使外层核对端口返回许可也不能执行旧清单',async()=>{
 for(const kind of ['new','missing']){
  const f=await fixture(),artifact=await f.create();if(kind==='missing')await f.publish(artifact.artifactId)
  const prepared=await f.prepare()
  if(kind==='new')await f.publish(artifact.artifactId)
  const plan=await f.plan(prepared,body=>kind==='missing'?{...body,database:{...body.database,rows:body.database.rows.filter(row=>row.action==='purge')}}:body)
  await assert.rejects(plan.execute(),{code:'teloa/version-conflict'});assert.equal((await f.artifacts.list(f.ownerId,{artifactId:artifact.artifactId})).length,1)
 }
})

test('跨范围历史、保留会话输入或未扫描原生来源都不能得到可执行成果集合',async()=>{
 const f=await fixture(),artifact=await f.create()
 await pool.query('insert into teloa_artifact_input_sources values($1,$2,$3,$4)',[f.ownerId,'shared',artifact.artifactId,f.identity.now()])
 assert.deepEqual((await f.prepare()).blockedBy,['unknown-reference'])
 const files=[{name:'session.v4.jsonl',bytes:1,sha256:'a'.repeat(64)}],snapshotHash='b'.repeat(64),complete:TeamPurgeNativeManifest={...native,sessions:[{sessionId:'shared',referenceHash:'c'.repeat(64),action:'purge',snapshot:{snapshotHash,files,manifestHash:hash({sessionId:'shared',snapshotHash,files})}}]}
 assert.deepEqual((await f.prepare(pool,complete)).blockedBy,[])
 assert.deepEqual((await f.prepare(pool,{...native,blockedBy:['not-scanned']})).blockedBy,['not-scanned'])
 await pool.query('delete from teloa_artifact_input_sources where owner_id=$1',[f.ownerId])
 await f.artifacts.revise(f.ownerId,{artifactId:artifact.artifactId,expectedVersion:1,source:{...f.source,version:'two'},content:{...f.content,note:'第二版'}})
 await pool.query("update teloa_artifact_versions set source=jsonb_set(source,'{scope}','\"general\"') where owner_id=$1 and artifact_id=$2 and number=2",[f.ownerId,artifact.artifactId])
 const mixed=await f.prepare();assert.deepEqual(mixed.blockedBy,['unknown-reference']);assert.deepEqual(mixed.artifactIds,[]);assert.deepEqual(mixed.rows,[])
})

test('未来新增的外键表必须有明确适配，既有清单也不能绕过新依赖',async()=>{
 const f=await fixture();await f.create();const prepared=await f.prepare()
 await pool.query('create table teloa_future_artifact_reference(id uuid primary key,artifact_id uuid references teloa_artifacts(id))')
 try{const result=await f.prepare();assert.deepEqual(result.blockedBy,['unknown-reference']);assert.deepEqual(result.rows,[]);const plan=await f.plan(prepared);await assert.rejects(plan.execute(),{code:'teloa/dependency-unavailable'})}finally{await pool.query('drop table teloa_future_artifact_reference')}
})

test('同名表新增级联引用或丢失已有外键也不能被当成已核对的结构',async()=>{
 for(const kind of ['cascade','missing']){
  const f=await fixture();await f.create();const prepared=await f.prepare()
  const prior=(await pool.query("select conname,pg_get_constraintdef(oid) definition from pg_constraint where conrelid='teloa_artifact_feedback'::regclass and confrelid='teloa_artifact_versions'::regclass and contype='f'")).rows[0]
  const name='"'+String(prior.conname).replaceAll('"','""')+'"'
  if(kind==='cascade')await pool.query('alter table teloa_artifact_feedback add constraint teloa_test_artifact_cascade foreign key(artifact_id) references teloa_artifacts(id) on delete cascade')
  else await pool.query('alter table teloa_artifact_feedback drop constraint '+name)
  try{assert.deepEqual((await f.prepare()).blockedBy,['unknown-reference']);const plan=await f.plan(prepared);await assert.rejects(plan.execute(),{code:'teloa/dependency-unavailable'})}
  finally{if(kind==='cascade')await pool.query('alter table teloa_artifact_feedback drop constraint teloa_test_artifact_cascade');else await pool.query('alter table teloa_artifact_feedback add constraint '+name+' '+prior.definition)}
 }
})

test('检查引用到提交期间固定外键结构，正常并发写入仍由行锁协调',async t=>{
 const f=await fixture();await f.create();const plan=await f.plan(await f.prepare())
 let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(resolve=>{enter=resolve}),released=new Promise<void>(resolve=>{release=resolve});t.after(()=>release())
 const running=new TeamPurgeArtifactStepService(pool,f.identity,{authorize:async()=>seal,verifyReferences:async()=>{enter();await released;return seal}}).execute(f.actor,plan.command,signal())
 await entered
 const ddl=pool.query('create table teloa_late_artifact_reference(id uuid primary key,artifact_id uuid references teloa_artifacts(id) on delete cascade)')
 try{
  const end=Date.now()+5000;let blocked=false
  while(Date.now()<end){if((await pool.query("select 1 from pg_stat_activity where datname=current_database() and query like 'create table teloa_late_artifact_reference%' and cardinality(pg_blocking_pids(pid))>0")).rowCount){blocked=true;break}await new Promise(resolve=>setTimeout(resolve,10))}
  assert.equal(blocked,true,'外键变更必须在成果事务结束后才能提交');release();assert.ok((await running).deletedCount>0);await ddl
 }finally{release();await Promise.allSettled([running,ddl]);await pool.query('drop table if exists teloa_late_artifact_reference')}
})

test('只读快照保持完整版本组合，稍后的修订使旧清单在真实执行时失效',async()=>{
 const f=await fixture(),artifact=await f.create();let changed=false
 const result=await f.prepare(observe(async sql=>{if(!changed&&sql.includes('from public.teloa_artifact_revision_producers')){changed=true;await f.artifacts.revise(f.ownerId,{artifactId:artifact.artifactId,expectedVersion:1,source:{...f.source,version:'two'},content:{...f.content,note:'第二版'}})}}))
 assert.equal(result.rows.filter(row=>row.table==='teloa_artifact_versions').length,1)
 const fresh=await f.prepare();assert.equal(fresh.rows.filter(row=>row.table==='teloa_artifact_versions').length,2);assert.notEqual(fresh.evidenceHash,result.evidenceHash)
 const plan=await f.plan(result);await assert.rejects(plan.execute(),{code:'teloa/version-conflict'})
})

test('本人、原归档与当前同步许可均须成立，取消撤权回收只读连接且不修改成果',async()=>{
 const f=await fixture(),artifact=await f.create(),mutableActor={...f.actor},pending=prepareTeamPurgeArtifactRecords(pool,mutableActor,f.request,seal,signal());mutableActor.ownerId=randomUUID()
 assert.deepEqual((await pending).artifactIds,[artifact.artifactId])
 for(const actor of [{...f.actor,scopeIds:[]},{...f.actor,ownerId:randomUUID()}])await assert.rejects(prepareTeamPurgeArtifactRecords(pool,actor,f.request,seal,signal()))
 await assert.rejects(prepareTeamPurgeArtifactRecords(pool,f.actor,{...f.request,artifactIds:[artifact.artifactId]},seal,signal()),{code:'teloa/invalid-input'})
 await assert.rejects(prepareTeamPurgeArtifactRecords(pool,f.actor,{...f.request,archiveRequestId:randomUUID()},seal,signal()),{code:'teloa/version-conflict'})
 for(const cancel of [false,true]){
  let valid=true;const controller=new AbortController(),lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked')}}
  const db=observe(sql=>{if(sql.includes('from public.teloa_artifact_revision_producers')){if(cancel)controller.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(f.prepare(db,native,controller.signal,lease),cancel?/cancelled/:{code:'teloa/forbidden'})
 }
 await assert.rejects(f.prepare(pool,native,signal(),{assertCurrent(){return Promise.reject(Error('async'))}} as never),{code:'teloa/forbidden'})
 assert.equal(pool.totalCount,pool.idleCount);assert.equal((await f.artifacts.list(f.ownerId,{artifactId:artifact.artifactId})).length,1)
})

test('空团队不扫描外部引用，批量成果按固定表读取而非逐个查询；超限不返回截断集合',async()=>{
 const f=await fixture();await f.prepare(observe(sql=>assert.ok(!sql.includes('pg_constraint')&&!sql.includes('from public.teloa_artifact_'))))
 const one=await f.create(),first:string[]=[],second:string[]=[];await f.prepare(observe(sql=>{first.push(sql)}))
 for(let i=0;i<12;i++)await f.create()
 await f.prepare(observe(sql=>{second.push(sql)}));assert.deepEqual(second,first)
 await pool.query('insert into teloa_artifact_versions select owner_id,artifact_id,n,source,content,created_at from teloa_artifact_versions cross join generate_series(2,10001) n where owner_id=$1 and artifact_id=$2 and number=1',[f.ownerId,one.artifactId])
 await pool.query('update teloa_artifacts set current_version=10001 where id=$1',[one.artifactId])
 const result=await f.prepare();assert.deepEqual(result.blockedBy,['limit']);assert.deepEqual(result.rows,[]);assert.deepEqual(result.artifactIds,[])
})
