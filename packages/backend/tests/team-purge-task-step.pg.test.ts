import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {taskArtifactSource} from '../src/work/artifact-task-source.ts'
import {MethodReuseService} from '../src/work/method-reuse.ts'
import {PageCreateDraftService} from '../src/work/page-create-drafts.ts'
import {prepareTeamPurgeTaskRecords} from '../src/work/team-purge-task-preparation.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {TeamPurgeTaskStepService} from '../src/work/team-purge-task-step.ts'
import {TeamPurgeImpactService} from '../src/work/team-purge-impact.ts'
import {TeamPurgeService} from '../src/work/team-purge.ts'
import {TeamPurgeArtifactStepService,type TeamPurgeArtifactStepPorts} from '../src/work/team-purge-artifact-step.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {teamPurgeTaskRows} from '../src/work/team-purge-task-adapters.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {RoleService} from '../src/work/roles.ts'
import {HandoffService} from '../src/work/handoffs.ts'
import {TaskMaterialService} from '../src/work/task-materials.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {WorkError,readPageCreateAtomicSkillDraft} from '@teloa/contract'
import type {WorkAccessLease} from '../src/work/work-access.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

/** 团队导入、任务创建／编辑／结项、方法复用和归档均走真实服务；当前本人许可及生成的 Skill 正文为明确夹具。 */
async function fixture(){
 const ownerId=randomUUID(),scope='task-purge',actor={ownerId,scopeIds:[scope]},space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),pack=applicationPackage({packageId:scope,skill:false})
 const imported=await market.import({ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'任务清除'},manifestPath:'teloa.json',files:[...pack.files.filter(f=>f.path!=='teloa.json'),{path:'teloa.json',bytes:Buffer.from(JSON.stringify({...pack.manifest,purpose:'team',scope}))}]})
 const load=await loads.create(ownerId,{requestId:randomUUID(),contentId:imported.content.id,contentHash:imported.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const tasks=new TaskService(pool,identity),transitions=new TaskTransitions(pool,identity)
 const create=(s=scope)=>tasks.create(ownerId,{requestId:randomUUID(),fields:{title:'不可泄漏的任务标题',goal:'不可泄漏的工作目标',scope:s}})
 const cancel=(task:{id:string;version:number})=>transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source:await taskArtifactSource(pool,ownerId,source.id,false),sessionIds:[]}))
 const complete=async(task:{id:string;version:number})=>{
  const running=await transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'start'}),source=await taskArtifactSource(pool,ownerId,task.id,false)
  const artifact=await artifacts.create(ownerId,{requestId:randomUUID(),source,content:{title:'不可泄漏的结项成果',sections:[{id:'body',title:'步骤',text:'不可泄漏的内容'}],snapshotIds:[],note:'不可泄漏的说明'}})
  const completed=await transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:running.version,action:'complete',artifact:{id:artifact.artifactId,version:artifact.number},note:'本人认可'})
  return {artifact,completed}
 }
 const reuse=async(artifactId:string)=>{
  const drafts=new PageCreateDraftService(pool,identity,{skill:readPageCreateAtomicSkillDraft}),service=new MethodReuseService(pool,identity,{artifacts,drafts,assertSourceCurrent:async()=>{throw Error('结项沿固定回执核验')},readAcceptedMessage:async()=>{throw Error('人工结项已认可')},prepareBody:async()=>({id:'review-method',title:'不可泄漏的方法',version:'1.0.0',categories:[],files:[{path:'SKILL.md',base64:Buffer.from('---\nname: review-method\ndescription: Check the supplied evidence.\n---\n核对输入，保留未知。').toString('base64')}]})})
  const {source}=await service.readSource(ownerId,{artifactId});return service.prepareMethodReuse(ownerId,{requestId:randomUUID(),source,target:'skill'})
 }
 const archiveRequestId=randomUUID(),archive=()=>loads.unload(ownerId,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 const input={scope,archiveRequestId},prepare=(db=pool,lease:WorkAccessLease=seal,s=signal())=>prepareTeamPurgeTaskRecords(db,actor,input,lease,s)
 return {ownerId,scope,actor,input,tasks,transitions,artifacts,create,cancel,complete,reuse,archive,prepare,archiveRequestId}
}
function observe(callback:(sql:string)=>void|Promise<void>):Pool{return new Proxy(pool,{get(target,key,receiver){
 if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,name,r){if(name==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);await callback(String(args[0]));return result};const value=Reflect.get(client,name,r);return typeof value==='function'?value.bind(client):value}})}
 const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
}})}

type Fixture=Awaited<ReturnType<typeof fixture>>
/** 明确的事务单元夹具：模拟外部工作步骤已经处置，仅测试任务／成果事务，不把此 SQL 当作工作控制或团队清除验收。 */
async function isolateTaskLedger(f:Fixture){
 const db=await pool.connect()
 try{
  await db.query('begin')
  await db.query('alter table teloa_task_work_lineage disable trigger teloa_task_work_lineage_immutable')
  await db.query("delete from teloa_task_work_lineage l using teloa_tasks t where l.owner_id=$1 and t.owner_id=l.owner_id and t.id=l.task_id and t.definition->>'scope'=$2",[f.ownerId,f.scope])
  const controls=(await db.query("delete from teloa_work_controls c using teloa_tasks t where c.owner_id=$1 and t.owner_id=c.owner_id and t.id=c.root_task_id and t.definition->>'scope'=$2 returning c.budget_account_id",[f.ownerId,f.scope])).rows
  await db.query('delete from teloa_work_budget_accounts where owner_id=$1 and id=any($2::uuid[])',[f.ownerId,controls.map(row=>row.budget_account_id)])
  await db.query('alter table teloa_task_work_lineage enable trigger teloa_task_work_lineage_immutable')
  await db.query('commit')
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}
const native={evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]} as const
const ports:TeamPurgeArtifactStepPorts={authorize:async()=>seal,verifyReferences:async()=>seal} // 全局原生引用与本人许可为明确替身。
async function plan(f:Fixture,change?:(body:TeamPurgeManifestBody)=>TeamPurgeManifestBody){
 const tasks=await f.prepare(),artifacts=await prepareTeamPurgeArtifactRecords(pool,f.actor,{...f.input,native},seal,signal())
 const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId:f.ownerId,requestId:randomUUID(),...f.input,impactHash:'a'.repeat(64),native,
  database:{evidenceHash:hash({tasks:tasks.evidenceHash,artifacts:artifacts.evidenceHash}),blockedBy:[...tasks.blockedBy,...artifacts.blockedBy],rows:[...tasks.rows,...artifacts.rows]},
  files:{evidenceHash:'c'.repeat(64),blockedBy:[],items:[]}}
 const manifest=await new TeamPurgeManifestStore(pool,identity).save(f.actor,change?change(body):body),request=teamPurgeManifestCommand(manifest)
 const commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
 return {manifest,request,commands,start:async()=>{await commands.reserve(f.actor,request);await commands.start(f.actor,request)},
  execute:(p=ports,db=pool,s=signal())=>new TeamPurgeTaskStepService(db,identity,p).execute(f.actor,request,s)}
}
async function ended(){const f=await fixture(),task=await f.create(),edited=await f.tasks.edit(f.ownerId,{taskId:task.id,expectedVersion:task.version,fields:{title:'固定标题'}}),result=await f.complete(edited);return {...f,...result}}
async function unchanged(f:Awaited<ReturnType<typeof ended>>){
 assert.equal((await f.transitions.completion(f.ownerId,{taskId:f.completed.id}))?.artifactId,f.artifact.artifactId)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,0)
}

test('真实任务仍有工作谱系及控制时拒绝清除，不隐式级联外部工作',async()=>{
 const f=await ended();await f.archive();const p=await plan(f);await p.start()
 await assert.rejects(p.execute(),error=>error instanceof WorkError&&error.code==='teloa/conflict'&&error.details?.reason==='task-purge-dependencies')
 await unchanged(f)
 assert.equal((await pool.query('select count(*)::int n from teloa_task_work_lineage where owner_id=$1',[f.ownerId])).rows[0].n,1)
})

test('原任务台账和成果同事务删除，其他任务保留，外部读者看不到结项中间态',async()=>{
 const f=await ended(),cancelled=await f.cancel(await f.create()),other=await f.cancel(await f.create('general'))
 await f.archive();await isolateTaskLedger(f);const p=await plan(f);await p.start()
 await assert.rejects(new TeamPurgeArtifactStepService(pool,identity,ports).execute(f.actor,p.request,signal()),error=>error instanceof WorkError&&error.details?.reason==='task-artifact-step-required')
 let observed=false
 const receipt=await p.execute(ports,observe(async sql=>{
  if(sql.startsWith('delete from public.teloa_artifacts ')){
   observed=true;assert.equal((await f.transitions.completion(f.ownerId,{taskId:f.completed.id}))?.artifactId,f.artifact.artifactId)
  }
 }))
 assert.equal(observed,true);assert.equal(receipt.step,'task-records/v1');assert.equal(receipt.deletedCount,teamPurgeTaskRows(p.manifest).length);assert.ok(Object.isFrozen(receipt))
 assert.equal((await pool.query('select 1 from teloa_tasks where id=any($1::uuid[])',[[f.completed.id,cancelled.id]])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_artifacts where id=$1',[f.artifact.artifactId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_task_edits where task_id=$1',[f.completed.id])).rowCount,0,'没有 owner_id 的编辑记录沿真实任务删除')
 assert.equal((await pool.query('select 1 from teloa_tasks where id=$1',[other.id])).rowCount,1)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,2)
 assert.equal((await p.commands.get(f.actor,p.request))?.state,'started','局部事务不把整个团队标为完成')
 const noRescan={...ports,verifyReferences:async()=>assert.fail('原回执不重新扫描')}
 assert.deepEqual(await p.execute(noRescan),receipt)
 assert.equal((await new TeamPurgeArtifactStepService(pool,identity,noRescan).execute(f.actor,p.request,signal())).step,'artifact-records/v1')
 await assert.rejects(pool.query('delete from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId]),/immutable/)
})

test('任务附表、成果或任务头删除后撤权／取消均回滚两类记录及回执',async()=>{
 for(const [table,cancelled]of [['teloa_task_completions',false],['teloa_artifact_versions',true],['teloa_tasks',false]] as const){
  const f=await ended();await f.archive();await isolateTaskLedger(f);const p=await plan(f);await p.start()
  let valid=true,hit=false;const controller=new AbortController(),lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked')}}
  const db=observe(sql=>{if(sql.startsWith('delete from public.'+table+' ')){hit=true;if(cancelled)controller.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(p.execute({...ports,authorize:async()=>lease},db,controller.signal),cancelled?/cancelled/:{code:'teloa/forbidden'})
  assert.ok(hit);await unchanged(f);assert.ok((await p.execute()).deletedCount>0)
 }
})

test('交接、资料和草稿回执按真实关联清除，保留员工与资料本体',async()=>{
 const f=await fixture(),roles=new RoleService(pool,identity),handoffs=new HandoffService(pool,identity)
 const role=await roles.create(f.ownerId,{requestId:randomUUID(),fields:{name:'核对员工',kind:'employee',scopes:[f.scope],duty:'核对',dataScope:'资料',executionScope:'声明',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 const task=await f.tasks.createConfiguration(f.ownerId,{requestId:randomUUID(),sessionId:randomUUID(),fields:{title:'资料与交接',goal:'核对',scope:f.scope}})
 const assigned=await handoffs.change(f.ownerId,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,target:{kind:'role',roleId:role.id,expectedRoleVersion:role.version},note:'交办核对'})
 // 固定一条已经受理的交接，再用正式服务保存解决回执。员工归档等待在途工作结束。
 const handoffId=randomUUID()
 await pool.query("insert into teloa_task_handoffs(id,task_id,from_role_id,owner_id,role_version,task_version,reason,created_at,status) values($1,$2,$3,$4,$5,$6,'职责交接',$7,'pending')",[handoffId,task.id,role.id,f.ownerId,role.version,assigned.task.version,identity.now()])
 const resolved=await handoffs.resolve(f.ownerId,{handoffId,expectedTaskVersion:assigned.task.version,target:{kind:'self'},note:'本人接续'})
 const resourceId=randomUUID()
 // 知识投影及空应用选择为明确存储夹具；资料添加、配置、结项和交接均走真实服务。
 await pool.query("insert into teloa_resources(id,owner_id,revision,status,spec,created_at,updated_at) values($1,$2,1,'active',$3,now(),now())",[resourceId,f.ownerId,JSON.stringify({title:'核对材料',sourceId:'knowledge_'+resourceId,sourceVersion:'a'.repeat(64),scopeIds:[f.scope]})])
 await pool.query('insert into teloa_task_application_targets values($1,$2,1,$3)',[f.ownerId,task.id,JSON.stringify({taskId:task.id,version:1,targets:[]})])
 const material=await new TaskMaterialService(pool,identity).add(f.ownerId,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:resolved.task.version,resourceId,expectedResourceVersion:1})
 const configured=await f.tasks.configure(f.ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:material.task.version,fields:{title:'确认后的任务'}})
 const edited=await f.tasks.edit(f.ownerId,{taskId:task.id,expectedVersion:configured.version,fields:{goal:'按固定资料完成核对'}})
 await f.complete(edited);assert.equal((await f.archive()).status,'unloaded');await isolateTaskLedger(f)
 const p=await plan(f);assert.equal(new Set(teamPurgeTaskRows(p.manifest).map(row=>row.table)).size,12)
 await p.start();await p.execute()
 assert.equal((await pool.query('select 1 from teloa_handoff_resolutions where handoff_id=$1',[handoffId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_task_material_requests where owner_id=$1',[f.ownerId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_task_application_targets where owner_id=$1',[f.ownerId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_resources where id=$1',[resourceId])).rowCount,1)
 assert.equal((await pool.query('select 1 from teloa_roles where id=$1',[role.id])).rowCount,1)
})

test('任务结项清除后发现额外成果依赖，整个事务回滚而不拆掉结项依据',async()=>{
 const f=await ended();await f.archive();await isolateTaskLedger(f);const p=await plan(f);await p.start()
 // 明确模拟未适配的额外入站 FK，不能用此异常数据库对象证明合法业务流程。
 await pool.query('create table teloa_test_artifact_dependency(id uuid primary key,artifact_id uuid references teloa_artifacts(id))')
 try{await assert.rejects(p.execute(),{code:'teloa/dependency-unavailable'});await unchanged(f)}finally{await pool.query('drop table teloa_test_artifact_dependency')}
 assert.ok((await p.execute()).deletedCount>0)
})

test('未开始、缺同步授权或全局引用许可时不删除；跨本人和业务范围不能执行',async()=>{
 const f=await ended();await f.archive();await isolateTaskLedger(f);const p=await plan(f)
 await p.commands.reserve(f.actor,p.request);await assert.rejects(p.execute(),{code:'teloa/conflict'});await p.commands.start(f.actor,p.request)
 await assert.rejects(new TeamPurgeTaskStepService(pool,identity).execute(f.actor,p.request,signal()),{code:'teloa/forbidden'})
 for(const authorize of [async()=>undefined,async()=>({assertCurrent:async()=>undefined})])await assert.rejects(p.execute({...ports,authorize} as never),{code:'teloa/forbidden'})
 await assert.rejects(p.execute({...ports,verifyReferences:async()=>undefined} as never),{code:'teloa/forbidden'})
 await assert.rejects(new TeamPurgeTaskStepService(pool,identity,ports).execute({...f.actor,scopeIds:[]},p.request,signal()),{code:'teloa/forbidden'})
 await assert.rejects(new TeamPurgeTaskStepService(pool,identity,ports).execute({...f.actor,ownerId:randomUUID()},p.request,signal()),{code:'teloa/not-found'})
 await unchanged(f)
})

test('任务和成果集合不完整、主键伪造或未知任务表均拒绝执行',async()=>{
 for(const kind of ['head','completion','artifacts','key','unknown','reference']){
  const f=await ended();await f.archive();await isolateTaskLedger(f)
  const p=await plan(f,body=>({...body,database:{...body.database,rows:kind==='head'?body.database.rows.filter(row=>row.table!=='teloa_tasks'):
   kind==='completion'?body.database.rows.filter(row=>row.table!=='teloa_task_completions'):
   kind==='artifacts'?body.database.rows.filter(row=>!row.table.startsWith('teloa_artifact')):
   kind==='unknown'?[...body.database.rows,{table:'teloa_task_unknown',key:{id:randomUUID()},rowHash:'a'.repeat(64),referenceHash:'b'.repeat(64),action:'purge'}]:
   body.database.rows.map(row=>row.table==='teloa_task_edits'?kind==='key'?{...row,key:{...row.key,owner_id:f.ownerId}}:{...row,referenceHash:'d'.repeat(64)}:row)}}))
  await p.start();await assert.rejects(p.execute(),{code:kind==='key'?'teloa/invalid-input':kind==='unknown'?'teloa/dependency-unavailable':kind==='artifacts'?'teloa/conflict':'teloa/version-conflict'});await unchanged(f)
 }
})

test('方法草稿保留来源限制，不能只删任务或把引用账本标为清除就跳过草稿处置',async()=>{
 const f=await ended(),draft=await f.reuse(f.artifact.artifactId);await f.archive();await isolateTaskLedger(f)
 const impacts=new TeamPurgeImpactService(pool),impact=await impacts.inspect(f.actor,{scope:f.scope})
 assert.equal(impact.retained.find(row=>row.kind==='method-references')?.count,1)
 const service=new TeamPurgeService(pool,identity,impacts,{prepare:async()=>assert.fail('保留引用须在准备会话前阻止'),purge:async()=>assert.fail('保留引用须在清除前阻止')})
 await assert.rejects(service.execute(f.actor,{requestId:randomUUID(),scope:f.scope,archiveRequestId:f.archiveRequestId,impactHash:impact.impactHash},seal,signal()),error=>error instanceof WorkError&&error.code==='teloa/dependency-unavailable'&&Array.isArray(error.details?.areas)&&error.details.areas.includes('method-references'))
 assert.equal(await service.status(f.ownerId,{scope:f.scope},seal),null)
 const dependencies=(await f.prepare()).dependencies.filter(row=>row.table==='teloa_method_reuse_requests')
 const p=await plan(f,body=>({...body,database:{...body.database,rows:[...body.database.rows,...dependencies.map(({taskIds:_,...row})=>({...row,action:'purge' as const,referenceHash:'e'.repeat(64)}))]}}))
 await p.start();await assert.rejects(p.execute(),{code:'teloa/version-conflict'});await unchanged(f)
 assert.equal((await pool.query('select status from teloa_page_create_drafts where owner_id=$1 and id=$2',[f.ownerId,draft.id])).rows[0].status,'draft')
 assert.equal((await pool.query('select count(*)::int n from teloa_method_reuse_requests where owner_id=$1',[f.ownerId])).rows[0].n,1)
})

test('清单保存后任务内容或原范围变化不会被当前行摘要覆盖',async()=>{
 for(const kind of ['content','original-scope','history-owner']){
  const f=await ended();await f.archive();await isolateTaskLedger(f);const p=await plan(f)
  // 明确模拟非法存储改写，服务不开放已结束任务修改。
  if(kind==='content')await pool.query("update teloa_tasks set definition=jsonb_set(definition,'{title}','\"changed\"') where id=$1",[f.completed.id])
  if(kind==='original-scope')await pool.query("update teloa_tasks set request_spec=jsonb_set(request_spec,'{fields,scope}','\"general\"') where id=$1",[f.completed.id])
  if(kind==='history-owner')await pool.query("update teloa_task_edits set result=jsonb_set(result,'{owner_id}','\"foreign\"') where task_id=$1",[f.completed.id])
  await p.start();await assert.rejects(p.execute(),{code:'teloa/version-conflict'});await unchanged(f)
 }
})

test('原任务之外的无外键引用、缺失外键或级联关系不会被清除默许',async()=>{
 for(const kind of ['column','cascade','missing']){
  const f=await ended();await f.archive();await isolateTaskLedger(f);const p=await plan(f);await p.start()
  await pool.query(kind==='missing'?'alter table teloa_task_transitions drop constraint teloa_task_transitions_task_id_fkey':kind==='column'?'create table teloa_test_task_reference(id uuid primary key,task_id uuid)':'create table teloa_test_task_reference(id uuid primary key,task_id uuid references teloa_tasks(id) on delete cascade)')
  try{await assert.rejects(p.execute(),{code:'teloa/dependency-unavailable'});await unchanged(f)}finally{await pool.query(kind==='missing'?'alter table teloa_task_transitions add constraint teloa_task_transitions_task_id_fkey foreign key(task_id) references teloa_tasks(id)':'drop table teloa_test_task_reference')}
 }
})

const deferred=()=>{let resolve!:()=>void;return {promise:new Promise<void>(done=>{resolve=done}),resolve:()=>resolve()}}
async function waitForBlockedQuery(pattern:string){const end=Date.now()+5000;while(Date.now()<end){if((await pool.query('select 1 from pg_stat_activity where datname=current_database() and query like $1 and cardinality(pg_blocking_pids(pid))>0',[pattern])).rowCount)return;await new Promise(resolve=>setTimeout(resolve,10))}assert.fail('未观察到真实数据库锁等待')}
test('并发同一请求只执行一次；晚到任务修改等待后看到已清除',async t=>{
 const f=await ended();await f.archive();await isolateTaskLedger(f);const p=await plan(f);await p.start()
 const entered=deferred(),release=deferred();t.after(()=>release.resolve());let verified=0
 const first=p.execute({...ports,verifyReferences:async()=>{verified++;entered.resolve();await release.promise;return seal}})
 await entered.promise
 const second=p.execute({...ports,verifyReferences:async()=>assert.fail('重放不能再次扫描')}),late=f.tasks.edit(f.ownerId,{taskId:f.completed.id,expectedVersion:f.completed.version,fields:{title:'late'}}),rejected=assert.rejects(late,{code:'teloa/forbidden'})
 await waitForBlockedQuery('%from teloa_tasks%for update%');release.resolve()
 const [one,two]=await Promise.all([first,second]);await rejected;assert.deepEqual(one,two);assert.equal(verified,1)
})

test('提交响应丢失沿两个原回执恢复，重试仍需当前本人许可',async()=>{
 const f=await ended();await f.archive();await isolateTaskLedger(f);const p=await plan(f);await p.start()
 await assert.rejects(p.execute(ports,observe(sql=>{if(sql==='commit')throw Error('response lost')})),/response lost/)
 assert.equal((await pool.query('select 1 from teloa_tasks where id=$1',[f.completed.id])).rowCount,0)
 await assert.rejects(p.execute({...ports,authorize:async()=>{throw new WorkError('teloa/forbidden','revoked')}}),{code:'teloa/forbidden'})
 assert.ok((await p.execute({...ports,verifyReferences:async()=>assert.fail('不重新扫描')})).deletedCount>0)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,2)
})

test('空任务清单也沿同一成果步骤记录，可安全重放',async()=>{
 const f=await fixture();await f.archive();const p=await plan(f);await p.start()
 const queries:string[]=[],receipt=await p.execute(ports,observe(sql=>{queries.push(sql)}))
 assert.equal(receipt.deletedCount,0);assert.deepEqual(await p.execute(),receipt)
 assert.ok(!queries.some(sql=>sql.startsWith('lock table')||sql.includes('pg_constraint')||sql.startsWith('delete from public.')),'空集合不锁业务表、不盘点关联目录或发删除')
})

