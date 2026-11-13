import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {taskArtifactSource} from '../src/work/artifact-task-source.ts'
import {WorkLineageService} from '../src/work/work-lineage.ts'
import {WorkBudgetService} from '../src/work/work-budget.ts'
import {WorkControlService} from '../src/work/work-control.ts'
import {WorkProgressService} from '../src/work/work-progress.ts'
import {RoleService} from '../src/work/roles.ts'
import {prepareTeamPurgeTaskRecords} from '../src/work/team-purge-task-preparation.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {prepareTeamPurgeBudgetRecords} from '../src/work/team-purge-budget-records.ts'
import {prepareTeamPurgeWorkRecords} from '../src/work/team-purge-work-records.ts'
import {TeamPurgeTaskStepService} from '../src/work/team-purge-task-step.ts'
import {TeamPurgeBudgetStepService} from '../src/work/team-purge-budget-step.ts'
import {TeamPurgeService} from '../src/work/team-purge.ts'
import {TeamPurgeImpactService} from '../src/work/team-purge-impact.ts'
import type {TeamPurgeArtifactStepPorts} from '../src/work/team-purge-artifact-step.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {WorkError} from '@teloa/contract'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TaskRunSubmissionService} from '../src/work/task-run-submission.ts'
import {prepareTeamPurgeRunRecords} from '../src/work/team-purge-run-records.ts'
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {PlanCatchupService} from '../src/work/plan-catchup.ts'
import {PlanSchedulerStatusService} from '../src/work/plan-scheduler-status.ts'
import {NotificationDeliveryService} from '../src/work/notification-deliveries.ts'
import {prepareTeamPurgePlanRecords} from '../src/work/team-purge-plan-records.ts'
import {prepareTeamPurgeConfigurationHistory} from '../src/work/team-purge-configuration-history.ts'
import {teamPurgePlanAdapters} from '../src/work/team-purge-plan-adapters.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'


let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal
const ports:TeamPurgeArtifactStepPorts={authorize:async()=>seal,verifyReferences:async()=>seal} // 全局本人／原生引用许可为明确测试端口。
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

/** 业务团队、任务及工作谱系由正式服务生成；本人／原生许可为明确测试端口。 */
async function fixture(){
 const ownerId=randomUUID(),scope='plan-purge',actor={ownerId,scopeIds:[scope]},space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),pack=applicationPackage({packageId:scope,skill:false})
 const imported=await market.import({ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'工作清除'},manifestPath:'teloa.json',files:[...pack.files.filter(f=>f.path!=='teloa.json'),{path:'teloa.json',bytes:Buffer.from(JSON.stringify({...pack.manifest,purpose:'team',scope}))}]})
 const load=await loads.create(ownerId,{requestId:randomUUID(),contentId:imported.content.id,contentHash:imported.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const tasks=new TaskService(pool,identity),transitions=new TaskTransitions(pool,identity),budgets=new WorkBudgetService(pool,identity,{authorize:async()=>seal})
 const controls=new WorkControlService(pool,identity,{ownerAuthority:{authorize:async()=>seal}}),progress=new WorkProgressService(pool,identity)
 const create=(s=scope)=>tasks.create(ownerId,{requestId:randomUUID(),fields:{title:'工作清除核对',goal:'核对实际来源',scope:s}})
 const cancel=(task:{id:string;version:number})=>transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source:await taskArtifactSource(pool,ownerId,source.id,false),sessionIds:[]}))
 const complete=async(task:{id:string;version:number;state?:string})=>{
  const started=task.state==='waiting'?task:await transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'start'})
  const artifact=await artifacts.create(ownerId,{requestId:randomUUID(),source:await taskArtifactSource(pool,ownerId,task.id,false),content:{title:'核对结论',sections:[{id:'body',title:'证据',text:'固定核对结果'}],snapshotIds:[],note:'完成核对'}})
  const completed=await transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:started.version,action:'complete',artifact:{id:artifact.artifactId,version:artifact.number},note:'认可'})
  return {completed,artifact}
 }
 const archiveRequestId=randomUUID(),input={scope,archiveRequestId},archive=()=>loads.unload(ownerId,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 return {ownerId,scope,actor,input,tasks,transitions,budgets,controls,progress,artifacts,create,cancel,complete,archive,market,loads,load}
}

type Fixture=Awaited<ReturnType<typeof fixture>>
const schedule={kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'} as const
async function createPlan(f:Fixture,scope=f.scope){
 let now='2026-10-09T00:00:00.000Z';const clock={id:randomUUID,now:()=>now}
 const role=await new RoleService(pool,clock).create(f.ownerId,{requestId:randomUUID(),fields:{name:'计划核对员',kind:'employee',scopes:[scope],duty:'核对资料',dataScope:'当前范围',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'teloa-standard'}}})
 await pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[f.ownerId,role.id]) // 员工运行环境就绪为明确夹具。
 const plans=new PlanService(pool,clock),created=await plans.create(f.ownerId,{requestId:randomUUID(),fields:{title:'每日核对',goal:'核对实际资料',scope,dataScope:'已授权资料',delivery:'核对结论',roleId:role.id,expectedRoleVersion:role.version,notificationPolicy:'always',trigger:schedule},source:{kind:'manual'}})
 const active=await plans.change(f.ownerId,{requestId:randomUUID(),planId:created.id,expectedVersion:created.version,action:'enable'}),occurrences=new PlanOccurrenceService(pool,clock)
 return {plans,active,occurrences,role,clock,setNow:(value:string)=>{now=value}}
}
type CreatedPlan=Awaited<ReturnType<typeof createPlan>>
async function round(f:Fixture,p:CreatedPlan){
 const occurrence=(await p.occurrences.trigger(f.ownerId,{planId:p.active.id,requestId:randomUUID(),expectedVersion:p.active.version,expectedConfigVersion:p.active.configVersion,now:p.clock.now()})).occurrence
 const task=(await p.occurrences.dispatchTask(f.ownerId,{claimId:occurrence.id,taskRequestId:occurrence.taskRequestId,now:p.clock.now()})).task,lineage=(await new WorkLineageService(pool,identity).read(f.ownerId,{taskId:task.id}))!
 return {occurrence,task,lineage}
}
async function spend(f:Fixture,r:Awaited<ReturnType<typeof round>>,tokens:number){
 const receipt=await f.budgets.reserve(f.ownerId,{budgetAccountId:r.lineage.budgetAccountId,roundControlId:r.lineage.roundControlId,controlGeneration:1,modelRequestId:randomUUID(),kind:'goal',tokens:100,rounds:1})
 await f.budgets.settle(f.ownerId,{reservationId:receipt.id,modelRequestId:receipt.modelRequestId,providerRequestId:null,tokens,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
}
async function plan(f:Fixture,change?:(b:TeamPurgeManifestBody)=>TeamPurgeManifestBody){
 const native={evidenceHash:'b'.repeat(64),blockedBy:[],sessions:(await pool.query('select distinct session_id from teloa_task_runs where owner_id=$1',[f.ownerId])).rows.map(r=>({sessionId:r.session_id,action:'retain' as const,snapshot:null,referenceHash:'d'.repeat(64)}))} // 原生存储明确保留；不是物理清除验收。
 const task=await prepareTeamPurgeTaskRecords(pool,f.actor,f.input,seal,signal()),artifact=await prepareTeamPurgeArtifactRecords(pool,f.actor,{...f.input,native},seal,signal()),budget=await prepareTeamPurgeBudgetRecords(pool,f.actor,f.input,seal,signal())
 const work=await prepareTeamPurgeWorkRecords(pool,f.actor,f.input,seal,signal(),true),run=await prepareTeamPurgeRunRecords(pool,f.actor,f.input,seal,signal()),plans=await prepareTeamPurgePlanRecords(pool,f.actor,f.input,seal,signal()),configuration=await prepareTeamPurgeConfigurationHistory(pool,f.actor,f.input,seal,signal())
 const records=[task,artifact,budget,work,run,plans,configuration],body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId:f.ownerId,requestId:randomUUID(),...f.input,impactHash:'a'.repeat(64),native,database:{rows:records.flatMap(r=>[...r.rows]),blockedBy:[...new Set(records.flatMap(r=>[...r.blockedBy]))],evidenceHash:hash(records.map(r=>r.evidenceHash))},files:{items:[],blockedBy:[],evidenceHash:'c'.repeat(64)}}
 const manifest=await new TeamPurgeManifestStore(pool,identity).save(f.actor,change?change(body):body),request=teamPurgeManifestCommand(manifest),commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
 return {manifest,request,plans,work,configuration,commands,start:async()=>{await commands.reserve(f.actor,request);await commands.start(f.actor,request)},budget:()=>new TeamPurgeBudgetStepService(pool,identity,ports).execute(f.actor,request,signal()),execute:(p=ports,db=pool,s=signal())=>new TeamPurgeTaskStepService(db,identity,p).execute(f.actor,request,s)}
}
function observe(callback:(sql:string)=>void|Promise<void>):Pool{return new Proxy(pool,{get(target,key,receiver){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,name,r){if(name==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);await callback(String(args[0]));return result};const value=Reflect.get(client,name,r);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value}})}
async function terminal(f:Fixture,p:CreatedPlan){
 const r=await round(f,p),sessionId='purge_'+randomUUID().replaceAll('-',''),conversationId=randomUUID(),inspect=async()=>({id:conversationId,sessionId,ownerId:f.ownerId,status:'ready'}) // 原生会话为明确端口替身。
 await new ObjectConversationService(pool,inspect,identity.now).change(f.ownerId,{requestId:randomUUID(),kind:'task',objectId:r.task.id,expectedObjectVersion:r.task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect),run=await runs.prepare(f.ownerId,{requestId:r.occurrence.id,taskId:r.task.id,expectedTaskVersion:r.task.version,roleId:p.role.id,expectedRoleVersion:p.role.version,sessionId,expectedLinkVersion:1},undefined,undefined,undefined,async()=> 'teloa-standard')
 const claimed=(await runs.claim(f.ownerId,{runId:run.id})).run,submissions=new TaskRunSubmissionService(pool),ticket=await submissions.begin(f.ownerId,claimed,randomUUID());await submissions.finish(f.ownerId,ticket,'accepted')
 await runs.record(f.ownerId,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'completed'}})
 await f.complete((await f.tasks.list(f.ownerId,{})).find(t=>t.id===r.task.id)!);return {...r,run}
}

test('实际多轮计划、配置恢复点、任务与独占账户原子清除，其他范围及累计用量保留',async()=>{
 const f=await fixture(),p=await createPlan(f),a=await round(f,p);await spend(f,a,11);await f.cancel(a.task)
 const b=await round(f,p);await spend(f,b,13);await f.cancel(b.task);assert.equal(a.lineage.budgetAccountId,b.lineage.budgetAccountId)
 const other=await createPlan(f,'general');await new PlanSchedulerStatusService(pool,identity).record(f.ownerId,{planId:p.active.id,outcome:'success'});await f.archive()
 const clear=await plan(f);assert.deepEqual(clear.manifest.body.database.blockedBy,[]);assert.ok(clear.plans.dependencies.some(r=>r.table==='teloa_team_configuration_plan_refs'));assert.ok(clear.work.rows.some(r=>r.table==='teloa_work_budget_accounts'));await clear.start();await clear.budget()
 let observed=false;const receipt=await clear.execute(ports,observe(async sql=>{if(sql.startsWith('delete from public.teloa_plans ')){observed=true;assert.equal((await pool.query('select 1 from teloa_plans where id=$1',[p.active.id])).rowCount,1);assert.equal((await pool.query('select 1 from teloa_tasks where id=$1',[a.task.id])).rowCount,1);await assert.rejects(pool.query('insert into teloa_plan_schedule_coalesces values($1,$2,now(),now(),1)',[f.ownerId,a.occurrence.id]),{code:'55P03'})}}))
 assert.equal(observed,true);assert.ok(receipt.deletedCount>0)
 for(const table of ['teloa_plans','teloa_tasks','teloa_work_controls','teloa_work_budget_accounts'])assert.equal((await pool.query(`select count(*)::int n from ${table} where owner_id=$1`,[f.ownerId])).rows[0].n,table==='teloa_plans'?1:0,table)
 for(const table of ['teloa_team_configuration_revisions','teloa_team_configuration_heads','teloa_team_configuration_plan_refs'])assert.equal((await pool.query(`select 1 from ${table} where owner_id=$1 and scope=$2`,[f.ownerId,f.scope])).rowCount,0,table)
 assert.equal((await pool.query('select 1 from teloa_plans where id=$1',[other.active.id])).rowCount,1);assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,24)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,6)
 assert.deepEqual(await clear.execute({...ports,verifyReferences:async()=>assert.fail('原回执不能重扫')}),receipt)
})

test('没有任务的计划及配置恢复点也可由原清单清除，遗漏任一必需集合不删除',async()=>{
 for(const mode of ['complete','history','work','plan']){
  const f=await fixture(),p=await createPlan(f)
  if(mode!=='complete'){const r=await round(f,p);await f.cancel(r.task)}
  await f.archive();const clear=await plan(f,b=>({...b,database:{...b.database,rows:b.database.rows.filter(r=>mode==='history'?!r.table.startsWith('teloa_team_configuration_'):mode==='work'?!r.table.startsWith('teloa_work_')&&r.table!=='teloa_task_work_lineage':mode==='plan'?r.table!=='teloa_plans':true)}}));await clear.start()
  if(mode==='complete')await clear.execute()
  else{await assert.rejects(clear.execute());assert.equal((await pool.query('select 1 from teloa_plans where id=$1',[p.active.id])).rowCount,1)}
 }
})

test('真实停机补跑的三轮任务、批次和恢复边界清除后保留原批次用量',async()=>{
 const f=await fixture(),p=await createPlan(f);p.setNow('2026-10-12T00:00:00.000Z');await p.occurrences.recover(f.ownerId,{planId:p.active.id,now:p.clock.now()})
 const catchup=new PlanCatchupService(pool,p.clock,p.occurrences,{authorize:async()=>seal}),request={planId:p.active.id,kind:'schedule',fromAt:'2026-10-09T00:00:00.000Z',throughAt:p.clock.now(),limit:10,limits:{maxTokens:1000,maxGoalRounds:3,maxElapsedMs:600000,maxConcurrent:1}}
 const preview=await catchup.preview(f.ownerId,request),batch=await catchup.confirm(f.ownerId,{requestId:randomUUID(),request:preview.request,previewHash:preview.previewHash,selectedKeys:preview.items.filter(i=>i.state==='available').map(i=>i.key)})
 assert.equal(batch.items.length,3)
 for(const item of [...batch.items].sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt))){
  const occurrence=(await p.occurrences.list(f.ownerId,{planId:p.active.id})).find(c=>c.id===item.claimId)!,task=(await p.occurrences.dispatchTask(f.ownerId,{claimId:item.claimId,taskRequestId:occurrence.taskRequestId,now:p.clock.now()})).task,lineage=(await new WorkLineageService(pool,identity).read(f.ownerId,{taskId:task.id}))!
  await spend(f,{occurrence,task,lineage},7);await f.cancel(task);await new PlanSchedulerStatusService(pool,identity).acknowledge(f.ownerId,{claimId:item.claimId,taskId:task.id,reason:'task-ended'})
 }
 await f.archive();const clear=await plan(f);assert.deepEqual(clear.manifest.body.database.blockedBy,[])
 for(const table of ['teloa_plan_catchup_claims','teloa_plan_catchup_batches','teloa_plan_recovery_boundaries','teloa_plan_scheduler_acks'])assert.ok(clear.plans.rows.some(r=>r.table===table),table)
 await clear.start();await clear.budget();await clear.execute()
 for(const a of teamPurgePlanAdapters)assert.equal((await pool.query(`select 1 from ${a.table} where owner_id=$1`,[f.ownerId])).rowCount,0,a.table)
 assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,21)
 const retained=(await pool.query("select catchup_batch_id,tokens,state from teloa_work_budget_record_lifecycle where owner_id=$1",[f.ownerId])).rows
 assert.deepEqual(retained.map(r=>({...r,tokens:Number(r.tokens)})),Array.from({length:3},()=>({catchup_batch_id:batch.id,tokens:7,state:'purged'})))
})

test('真实计划执行、成果及通知结清后同事务清除，待投递通知不能清除',async()=>{
 const f=await fixture(),p=await createPlan(f),r=await terminal(f,p);await spend(f,r,17)
 const notifications=new NotificationDeliveryService(pool,identity),generated=await notifications.materialize(f.ownerId,{channel:'local-log',limit:20,now:identity.now()});assert.equal(generated.deliveryIds.length,1)
 await f.archive();const blocked=await prepareTeamPurgePlanRecords(pool,f.actor,f.input,seal,signal());assert.ok(blocked.blockedBy.includes('active-writer'))
 const delivery=await notifications.claim(f.ownerId,{deliveryId:generated.deliveryIds[0],now:identity.now()});assert.ok(delivery?.attemptToken)
 await notifications.complete(f.ownerId,{deliveryId:delivery.id,attemptToken:delivery.attemptToken,receiptId:'verified',now:identity.now()})
 const clear=await plan(f);assert.deepEqual(clear.manifest.body.database.blockedBy,[]);await clear.start();await clear.budget();await clear.execute()
 for(const table of ['teloa_notification_deliveries','teloa_task_runs','teloa_task_run_submissions','teloa_tasks','teloa_artifacts','teloa_work_controls'])assert.equal((await pool.query(`select 1 from ${table} where owner_id=$1`,[f.ownerId])).rowCount,0,table)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,7);assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,17)
})

test('冻结前的老快照及迟到写入均拒绝，后台扫描跳过冻结团队并继续其他范围',async()=>{
 const f=await fixture(),p=await createPlan(f);await terminal(f,p);const skipped=await round(f,p);await f.cancel(skipped.task)
 const other=await createPlan(f,'general');await terminal(f,other)
 const pending=(await other.occurrences.trigger(f.ownerId,{planId:other.active.id,requestId:randomUUID(),expectedVersion:other.active.version,expectedConfigVersion:other.active.configVersion,now:other.clock.now()})).occurrence
 const notifications=new NotificationDeliveryService(pool,identity),generated=await notifications.materialize(f.ownerId,{channel:'local-log',limit:20,now:identity.now()})
 const own=(await notifications.list(f.ownerId,{})).find(d=>d.planId===p.active.id)!,claimed=await notifications.claim(f.ownerId,{deliveryId:own.id,now:identity.now()});assert.ok(claimed?.attemptToken)
 await notifications.fail(f.ownerId,{deliveryId:own.id,attemptToken:claimed.attemptToken,code:'teloa/notification-unavailable',now:identity.now()})
 await f.archive();const clear=await plan(f);assert.deepEqual(clear.manifest.body.database.blockedBy,[])
 const old=await pool.connect();try{
  await old.query('begin isolation level repeatable read');await old.query('select 1 from teloa_plans where id=$1',[p.active.id]);await clear.commands.reserve(f.actor,clear.request)
  await assert.rejects(old.query('update teloa_plan_schedule_state set next_at=next_at where plan_id=$1',[p.active.id]),{code:'40001'});await old.query('rollback')
 }finally{old.release()}
 assert.deepEqual((await p.plans.schedulerPlans(f.ownerId,{limit:1})).items.map(p=>p.id),[other.active.id])
 assert.deepEqual((await p.occurrences.recoveryPending(f.ownerId,{limit:1})).items.map(o=>o.id),[pending.id]);assert.deepEqual((await p.occurrences.pending(f.ownerId)).map(o=>o.id),[pending.id]);assert.deepEqual((await p.occurrences.pendingExecutions(f.ownerId,{limit:1})).items,[])
 assert.deepEqual((await notifications.materialize(f.ownerId,{channel:'local-log',limit:1,now:identity.now()})).deliveryIds,generated.deliveryIds.filter(id=>id!==own.id));assert.equal(await notifications.claim(f.ownerId,{deliveryId:own.id,now:identity.now()}),null)
 for(const sql of ['update teloa_plans set updated_at=updated_at where id=$1','update teloa_plan_schedule_state set next_at=next_at where plan_id=$1'])await assert.rejects(pool.query(sql,[p.active.id]),/team purge freezes/)
 await assert.rejects(pool.query('update teloa_team_configuration_heads set version=version where owner_id=$1 and scope=$2',[f.ownerId,f.scope]),/team purge freezes/)
 await clear.commands.cancel(f.actor,clear.request)
 await pool.query('update teloa_plan_schedule_state set next_at=next_at where plan_id=$1',[p.active.id]);assert.ok((await p.occurrences.pending(f.ownerId)).some(o=>o.id===pending.id));assert.ok((await p.occurrences.pendingExecutions(f.ownerId,{limit:100})).items.some(i=>i.job.taskId===skipped.task.id))
 assert.ok(await notifications.claim(f.ownerId,{deliveryId:own.id,now:identity.now()}))
})

test('配置历史、计划头及账户删除中的取消或授权撤回整笔回滚，原请求可重试',async()=>{
 for(const point of ['teloa_team_configuration_revisions','teloa_plans','teloa_work_budget_accounts']){
  const f=await fixture(),p=await createPlan(f),r=await round(f,p);await spend(f,r,19);await f.cancel(r.task);await f.archive();const clear=await plan(f);await clear.start();await clear.budget()
  const tables=[...new Set(clear.manifest.body.database.rows.map(r=>r.table))].sort(),snapshot=async()=>(await pool.query(`select table_name,value from (${tables.map(t=>`select '${t}' table_name,to_jsonb(t) value from public.${t} t where owner_id=$1`).join(' union all ')}) snapshot order by table_name,value::text`,[f.ownerId])).rows,before=await snapshot()
  const controller=new AbortController();let valid=true,reached=false
  const live={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','当前本人授权已撤回。')}}
  await assert.rejects(clear.execute({...ports,authorize:async()=>live},observe(sql=>{if(sql.startsWith('delete from public.'+point+' ')){reached=true;if(point==='teloa_plans')valid=false;else controller.abort()}}),controller.signal))
  assert.equal(reached,true);assert.deepEqual(await snapshot(),before);assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,1,'仅之前独立提交的额度保留回执存在')
  await clear.execute();assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,19)
 }
})

test('提交响应丢失后沿原回执读取，清除后的无外键计划附表也不能迟到重建',async()=>{
 const f=await fixture(),p=await createPlan(f),r=await round(f,p);await f.cancel(r.task);await f.archive();const clear=await plan(f);await clear.start()
 let committed=false;await assert.rejects(clear.execute(ports,observe(sql=>{if(sql==='commit'){committed=true;throw Error('commit reply lost')}})),/commit reply lost/);assert.equal(committed,true)
 const receipt=await clear.execute({...ports,verifyReferences:async()=>assert.fail('已提交回执不重新删除')});assert.ok(receipt.deletedCount>0)
 await assert.rejects(pool.query('insert into teloa_plan_schedule_coalesces values($1,$2,now(),now(),1)',[f.ownerId,r.occurrence.id]),/no current parent/)
 assert.equal((await pool.query('select 1 from teloa_plan_schedule_coalesces where owner_id=$1',[f.ownerId])).rowCount,0)
})

test('未知引用、配置目录或失效保护拒绝删除，修复后复用原清单',async()=>{
 const cases=[
  ['create table purge_plan_external(id uuid primary key,parent uuid references teloa_plans(id) on delete cascade)','drop table purge_plan_external'],
  ['create table purge_plan_identity(id uuid primary key,remote_plan_id uuid)','drop table purge_plan_identity'],
  ['create table teloa_team_configuration_extra(id uuid primary key)','drop table teloa_team_configuration_extra'],
  ['alter table teloa_plans disable trigger teloa_plan_purge_write_guard','alter table teloa_plans enable trigger teloa_plan_purge_write_guard'],
  ['alter table teloa_team_configuration_heads disable trigger teloa_configuration_purge_write_guard','alter table teloa_team_configuration_heads enable trigger teloa_configuration_purge_write_guard'],
  ['alter table teloa_team_configuration_revisions disable trigger teloa_team_configuration_immutable','alter table teloa_team_configuration_revisions enable trigger teloa_team_configuration_immutable'],
  ['alter table teloa_plan_recovery_boundaries disable trigger teloa_plan_recovery_boundaries_immutable','alter table teloa_plan_recovery_boundaries enable trigger teloa_plan_recovery_boundaries_immutable'],
  ['drop index teloa_plan_scheduler_plan_status','create unique index teloa_plan_scheduler_plan_status on teloa_plan_scheduler_status(owner_id,plan_id) where plan_id is not null'],
 ]
 for(const [damage,repair]of cases){
  const f=await fixture(),p=await createPlan(f);await f.archive();const clear=await plan(f);await clear.start();await pool.query(damage!)
  try{await assert.rejects(clear.execute(),{code:'teloa/dependency-unavailable'});assert.equal((await pool.query('select 1 from teloa_plans where id=$1',[p.active.id])).rowCount,1);assert.equal((await pool.query('select 1 from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rowCount,0)}finally{await pool.query(repair!)}
  await clear.execute()
 }
})

test('被其他事务锁定的计划或配置行立即拒绝，释放后沿原清单清除',async()=>{
 for(const table of ['teloa_plans','teloa_plan_occurrences','teloa_team_configuration_heads']){
  const f=await fixture(),p=await createPlan(f),r=await round(f,p);await f.cancel(r.task);await f.archive();const clear=await plan(f);await clear.start();const db=await pool.connect()
  try{await db.query('begin');await db.query(`select 1 from ${table} where owner_id=$1 for update`,[f.ownerId]);await assert.rejects(clear.execute(),{code:'teloa/conflict',details:{reason:'work-records-changing'}})}finally{await db.query('rollback');db.release()}
  await clear.execute()
 }
})

test('其他团队恢复点引用不会被本团队清除清单隐式删除',async()=>{
 const f=await fixture(),p=await createPlan(f),space=await new BusinessSpaceService(pool,identity).ensurePersonal(f.ownerId)
 await BusinessScopeService.ensure(pool,f.ownerId,{scope:'other-team',title:'其他团队',kind:'domain',spaceId:space.id});await createPlan(f,'other-team')
 // 明确跨范围引用夹具；父修订和计划均由真实服务生成，不能靠清单声明扩大删除范围。
 await pool.query("insert into teloa_team_configuration_plan_refs(owner_id,scope,version,plan_id) select owner_id,scope,version,$2 from teloa_team_configuration_heads where owner_id=$1 and scope='other-team'",[f.ownerId,p.active.id])
 await f.archive();const clear=await plan(f);assert.ok(clear.plans.dependencies.some(r=>r.key.scope==='other-team'));await clear.start()
 await assert.rejects(clear.execute(),{code:'teloa/conflict',details:{reason:'plan-purge-dependencies',tables:['teloa_team_configuration_plan_refs']}})
 assert.equal((await pool.query('select 1 from teloa_plans where id=$1',[p.active.id])).rowCount,1);assert.equal((await pool.query('select 1 from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rowCount,0)
})

test('真实跨版本恢复的加载证明与配置恢复点随团队一起清除，市场工件保留',async()=>{
 const f=await fixture(),revisions=new TeamConfigurationRevisionService(pool),target=(await revisions.current(f.actor,{scope:f.scope})).revision!,pack=applicationPackage({packageId:f.scope,packageVersion:'3.0.0',skill:false})
 const imported=await f.market.import({ownerId:f.ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'新版清除团队'},manifestPath:'teloa.json',files:[...pack.files.filter(x=>x.path!=='teloa.json'),{path:'teloa.json',bytes:Buffer.from(JSON.stringify({...pack.manifest,purpose:'team',scope:f.scope}))}]})
 await f.loads.upgrade(f.ownerId,{requestId:randomUUID(),loadId:f.load.id,candidateContentId:imported.content.id,expectedMappingHash:f.load.mappingHash,choices:{resources:{},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'}})
 const restore=new TeamConfigurationRestoreService(pool,identity,new RoleService(pool,identity),new RoleLifecycleService(pool,identity),{authorize:async()=>seal},undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market)),preview=await restore.preview(f.actor,{scope:f.scope,version:target.version})
 assert.deepEqual(preview.blockers,[]);const receipt=await restore.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}),restored=await f.loads.get(f.ownerId,{loadId:receipt.result.snapshot.packages[0]!.loadId})
 await f.loads.unload(f.ownerId,{requestId:f.input.archiveRequestId,loadId:restored.id,expectedMappingHash:restored.mappingHash})
 const impacts=new TeamPurgeImpactService(pool,async({references})=>{
  assert.deepEqual(references,[])
  return {state:'observed',direct:0,descendants:0,shared:0,unresolved:0,stored:0,attached:0,missing:0,unsupported:0,bytes:0,unknownBytes:0,independentForks:0,evidenceHash:'b'.repeat(64)}
 })
 const purge=new TeamPurgeService(pool,identity,impacts,{prepare:async()=>({evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]}),purge:async()=>assert.fail('没有原生会话')})
 const partial=await plan(f);assert.ok(partial.configuration.dependencies.some(row=>row.key.load_id===restored.id))
 const impact=await impacts.inspect(f.actor,{scope:f.scope}),request={...f.input,impactHash:impact.impactHash,requestId:randomUUID()}
 await assert.rejects(pool.query('delete from teloa_industry_load_restorations where load_id=$1',[restored.id]),/restorations are immutable/)
 await assert.rejects(purge.execute(f.actor,{...request,impactHash:'f'.repeat(64)},seal,signal()),{code:'teloa/version-conflict'})
 assert.deepEqual(await revisions.get(f.actor,{scope:f.scope,version:target.version}),target)
 const result=await purge.execute(f.actor,request,seal,signal())
 assert.equal(result.state,'completed')
 assert.deepEqual(await purge.status(f.ownerId,{scope:f.scope},seal),result)
 assert.equal((await pool.query('select 1 from teloa_industry_load_restorations where load_id=$1',[restored.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_team_configuration_revisions where owner_id=$1 and scope=$2',[f.ownerId,f.scope])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_industry_loads where owner_id=$1 and scope=$2',[f.ownerId,f.scope])).rowCount,0)
 assert.equal((await f.market.get({...f.actor,kind:'human'},{contentId:imported.content.id})).hash,imported.content.hash)
})
