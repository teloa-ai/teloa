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
import {WorkLineageService} from '../src/work/work-lineage.ts'
import {WorkBudgetService} from '../src/work/work-budget.ts'
import {WorkControlService} from '../src/work/work-control.ts'
import {WorkRecoveryService} from '../src/work/work-recovery.ts'
import {WorkProgressService} from '../src/work/work-progress.ts'
import {RoleService} from '../src/work/roles.ts'
import {prepareTeamPurgeTaskRecords} from '../src/work/team-purge-task-preparation.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {prepareTeamPurgeBudgetRecords} from '../src/work/team-purge-budget-records.ts'
import {prepareTeamPurgeWorkRecords} from '../src/work/team-purge-work-records.ts'
import {TeamPurgeTaskStepService} from '../src/work/team-purge-task-step.ts'
import {TeamPurgeBudgetStepService} from '../src/work/team-purge-budget-step.ts'
import type {TeamPurgeArtifactStepPorts} from '../src/work/team-purge-artifact-step.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {WorkError} from '@teloa/contract'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TaskRunSubmissionService} from '../src/work/task-run-submission.ts'
import {TaskRunRuntimeLinkService} from '../src/work/task-run-runtime-links.ts'
import {TaskRunGoalService} from '../src/work/task-run-goals.ts'
import {TaskRunFlowService} from '../src/work/task-run-flows.ts'
import {TaskRunWebAccessService} from '../src/work/web-access.ts'
import {WorkRetryService} from '../src/work/work-retries.ts'
import {prepareTeamPurgeRunRecords} from '../src/work/team-purge-run-records.ts'
import {teamPurgeRunAdapters} from '../src/work/team-purge-run-adapters.ts'
import {RoleMemoryService} from '../src/work/role-memory.ts'


let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal
const ports:TeamPurgeArtifactStepPorts={authorize:async()=>seal,verifyReferences:async()=>seal} // 全局本人／原生引用许可为明确测试端口。
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

/** 业务团队、任务及工作谱系由正式服务生成；本人／原生许可为明确测试端口。 */
async function fixture(){
 const ownerId=randomUUID(),scope='run-purge',actor={ownerId,scopeIds:[scope]},space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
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
 return {ownerId,scope,actor,input,tasks,transitions,budgets,controls,progress,artifacts,create,cancel,complete,archive}
}

type Fixture=Awaited<ReturnType<typeof fixture>>
async function prepare(f:Fixture,scope=f.scope){
 const role=await new RoleService(pool,identity).create(f.ownerId,{requestId:randomUUID(),fields:{name:'运行核对员',kind:'employee',scopes:[scope],duty:'核对运行记录',dataScope:'当前范围',executionScope:'现有授权',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'teloa-standard'}}})
 await pool.query("update teloa_roles set state='active' where id=$1",[role.id]) // 员工就绪是明确夹具；本测试不验收启用流程。
 const task=await f.tasks.create(f.ownerId,{requestId:randomUUID(),fields:{title:'执行核对',goal:'核对并生成成果',scope},assignee:{roleId:role.id,expectedVersion:role.version}})
 const sessionId='purge_'+randomUUID().replaceAll('-',''),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:f.ownerId,sessionId,status:'ready'}) // 真实原生服务由明确端口替身提供。
 await new ObjectConversationService(pool,inspect,identity.now).change(f.ownerId,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect),run=await runs.prepare(f.ownerId,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1},undefined,undefined,undefined,async()=> 'teloa-standard')
 const lineage=(await new WorkLineageService(pool,identity).read(f.ownerId,{taskId:task.id}))!
 return {role,task,sessionId,runs,run,lineage}
}
async function executed(){
 const f=await fixture(),r=await prepare(f),claimed=(await r.runs.claim(f.ownerId,{runId:r.run.id})).run
 const submissions=new TaskRunSubmissionService(pool),ticket=await submissions.begin(f.ownerId,claimed,randomUUID());await submissions.finish(f.ownerId,ticket,'accepted')
 await r.runs.record(f.ownerId,{runId:r.run.id,sessionId:r.sessionId,nativeRequestId:r.run.nativeRequestId,evidence:{state:'active',turn:0,messageSeq:1}})
 const web=new TaskRunWebAccessService(pool,identity);await web.append(f.ownerId,r.run.id,{kind:'search',value:'核对当前规则'})
 const runtime=new TaskRunRuntimeLinkService(pool),job={runId:r.run.id,kind:'job' as const,nativeId:'runtime:finished',sessionId:r.sessionId,payload:{record:'job',runtimeId:'runtime',requestId:r.run.nativeRequestId,jobId:'finished',status:'completed'}};await runtime.put(f.ownerId,job)
 const retries=new WorkRetryService(pool,identity,{controls:f.controls,authorizeAttempt:async(db,owner,a)=>{const receipt=await f.budgets.reserveInTransaction(db,owner,{budgetAccountId:r.lineage.budgetAccountId,roundControlId:r.lineage.roundControlId,controlGeneration:a.controlGeneration,modelRequestId:a.modelRequestId,kind:'retry',tokens:100,rounds:0});return f.budgets.lease(owner,receipt)}})
 const operationId='operation:'+randomUUID();await retries.register(f.ownerId,{runId:r.run.id,operationId});const attempt=await retries.claim(f.ownerId,{operationId,requestId:randomUUID(),expectedGeneration:1})
 const reservation=(await pool.query('select id from teloa_work_budget_reservations where owner_id=$1 and model_request_id=$2',[f.ownerId,attempt.modelRequestId])).rows[0]
 await f.budgets.settle(f.ownerId,{reservationId:reservation.id,modelRequestId:attempt.modelRequestId,providerRequestId:null,tokens:17,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
 await retries.record(f.ownerId,{operationId,attempt:1,receiptId:randomUUID(),outcome:'success',reason:'已确认完成'})
 const finish=async()=>{
  await r.runs.record(f.ownerId,{runId:r.run.id,sessionId:r.sessionId,nativeRequestId:r.run.nativeRequestId,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:5,reason:'completed'}})
  const task=(await f.tasks.list(f.ownerId,{})).find(t=>t.id===r.task.id)!;return f.complete(task)
 }
 return {...f,...r,retries,operationId,web,runtime,job,finish}
}
async function plan(f:Fixture,change?:(body:TeamPurgeManifestBody)=>TeamPurgeManifestBody){
 const native={evidenceHash:'b'.repeat(64),blockedBy:[],sessions:(await pool.query('select distinct session_id from teloa_task_runs where owner_id=$1',[f.ownerId])).rows.map(r=>({sessionId:r.session_id,action:'retain' as const,snapshot:null,referenceHash:'d'.repeat(64)}))} // 明确保留原生内容；不把数据库删除作为原生静止或物理删除验收。
 const task=await prepareTeamPurgeTaskRecords(pool,f.actor,f.input,seal,signal()),artifact=await prepareTeamPurgeArtifactRecords(pool,f.actor,{...f.input,native},seal,signal()),budget=await prepareTeamPurgeBudgetRecords(pool,f.actor,f.input,seal,signal()),work=await prepareTeamPurgeWorkRecords(pool,f.actor,f.input,seal,signal()),run=await prepareTeamPurgeRunRecords(pool,f.actor,f.input,seal,signal())
 const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId:f.ownerId,requestId:randomUUID(),...f.input,impactHash:'a'.repeat(64),native,
  database:{rows:[...task.rows,...artifact.rows,...budget.rows,...work.rows,...run.rows],blockedBy:[...new Set([...task.blockedBy,...artifact.blockedBy,...budget.blockedBy,...work.blockedBy,...run.blockedBy])],evidenceHash:hash([task.evidenceHash,artifact.evidenceHash,budget.evidenceHash,work.evidenceHash,run.evidenceHash])},files:{items:[],blockedBy:[],evidenceHash:'c'.repeat(64)}}
 const manifest=await new TeamPurgeManifestStore(pool,identity).save(f.actor,change?change(body):body),request=teamPurgeManifestCommand(manifest),commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
 return {manifest,request,run,commands,start:async()=>{await commands.reserve(f.actor,request);await commands.start(f.actor,request)},budget:()=>new TeamPurgeBudgetStepService(pool,identity,ports).execute(f.actor,request,signal()),execute:(p=ports,db=pool,s=signal())=>new TeamPurgeTaskStepService(db,identity,p).execute(f.actor,request,s)}
}
function observe(callback:(sql:string)=>void|Promise<void>):Pool{return new Proxy(pool,{get(target,key,receiver){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,name,r){if(name==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);await callback(String(args[0]));return result};const value=Reflect.get(client,name,r);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value}})}

test('真实准备、受理和结束的 Run 与重试、工作、任务、成果原子清除，用量和独立范围保留',async()=>{
 const f=await executed(),result=await f.finish(),other=await prepare(f,'general');await other.runs.withdraw(f.ownerId,{runId:other.run.id});await f.cancel((await f.tasks.list(f.ownerId,{})).find(t=>t.id===other.task.id)!);await f.archive()
 const p=await plan(f);assert.deepEqual(p.run.blockedBy,[]);assert.ok(p.run.rows.some(r=>r.table==='teloa_work_retry_receipts'));await p.start();await p.budget()
 let observed=false;const receipt=await p.execute(ports,observe(async sql=>{if(sql.startsWith('delete from public.teloa_task_runs')){observed=true;assert.equal((await f.runs.get(f.ownerId,{runId:f.run.id})).state,'ended');assert.equal((await f.transitions.completion(f.ownerId,{taskId:f.task.id}))?.artifactId,result.artifact.artifactId)}}))
 assert.equal(observed,true);assert.ok(receipt.deletedCount>0);assert.equal((await pool.query('select 1 from teloa_task_runs where id=$1',[f.run.id])).rowCount,0)
 for(const a of teamPurgeRunAdapters)assert.equal((await pool.query(`select 1 from ${a.table} where owner_id=$1`,[f.ownerId])).rowCount,a.table==='teloa_task_runs'||a.table==='teloa_task_run_application_targets'?1:0,a.table)
 assert.equal((await other.runs.get(f.ownerId,{runId:other.run.id})).state,'withdrawn');assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,17)
 assert.deepEqual(await p.execute({...ports,verifyReferences:async()=>assert.fail('原回执不能重扫')}),receipt)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,5)
 assert.equal((await p.commands.get(f.actor,p.request))?.state,'started')
})

test('运行或子会话未进入原生清单、运行台账缺失或行摘要改变时不删除',async()=>{
 for(const mode of ['native','omit','hash']){
  const f=await executed();await f.finish();await f.archive();const p=await plan(f,b=>mode==='native'?{...b,native:{...b.native,sessions:[]}}:{...b,database:{...b.database,rows:mode==='omit'?b.database.rows.filter(r=>r.table!=='teloa_task_run_web_access'):b.database.rows.map(r=>r.table==='teloa_task_run_web_access'?{...r,rowHash:'e'.repeat(64)}:r)}});await p.start();await p.budget()
  await assert.rejects(p.execute(),e=>e instanceof WorkError&&['teloa/version-conflict','teloa/conflict'].includes(e.code));assert.equal((await f.runs.get(f.ownerId,{runId:f.run.id})).state,'ended')
 }
})

test('清除保留后迟到上网、重试和运行回执不能改动原清单，其他范围仍可写入',async()=>{
 const f=await executed();await f.finish();const other=await prepare(f,'general');await f.archive();const p=await plan(f);await p.commands.reserve(f.actor,p.request)
 for(const phase of ['reserved','started']){
  if(phase==='started')await p.commands.start(f.actor,p.request)
  await assert.rejects(f.web.append(f.ownerId,f.run.id,{kind:'search',value:'迟到'}),/team purge freezes run records/)
  await assert.rejects(f.retries.register(f.ownerId,{runId:f.run.id,operationId:'late:'+phase}),/team purge freezes run records/)
  await assert.rejects(pool.query('update teloa_task_runs set owner_result_pending=true where id=$1',[f.run.id]),/team purge freezes run records/)
 }
 await f.web.append(f.ownerId,other.run.id,{kind:'search',value:'其他范围'});await p.budget();await p.execute()
 await assert.rejects(pool.query("insert into teloa_application_call_audit(owner_id,id,run_id,connection_id,operation,outcome,created_at,request_hash) values($1,$2,$3,$4,'late','sending',now(),$5)",[f.ownerId,randomUUID(),f.run.id,randomUUID(),'a'.repeat(64)]),/purged run identity/)
})

test('组合清除中取消回滚运行、成果和工作台账，预算前序回执保留',async()=>{
 for(const boundary of ['teloa_task_run_web_access','teloa_task_runs','teloa_work_controls']){
  const f=await executed();const completed=await f.finish();await f.archive();const p=await plan(f);await p.start();await p.budget();const controller=new AbortController()
  await assert.rejects(p.execute(ports,observe(sql=>{if(sql.startsWith('delete from public.'+boundary+' '))controller.abort(new Error('cancel-purge'))}),controller.signal),/cancel-purge/)
  assert.equal((await f.runs.get(f.ownerId,{runId:f.run.id})).state,'ended');assert.equal((await f.transitions.completion(f.ownerId,{taskId:f.task.id}))?.artifactId,completed.artifact.artifactId)
  assert.equal((await pool.query("select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1 and step<>'budget-records/v1'",[f.ownerId])).rows[0].n,0)
  await p.execute()
 }
})

test('清除保留前建立的 RR 快照不能绕过冻结，撤销保留后新事务恢复正常写入',async()=>{
 const f=await executed();await f.finish();await f.archive();const p=await plan(f),db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read');await db.query('select 1 from teloa_task_runs where id=$1',[f.run.id])
  await p.commands.reserve(f.actor,p.request)
  await assert.rejects(db.query("insert into teloa_task_run_web_access(owner_id,run_id,seq,kind,value,created_at) values($1,$2,99,'search','旧快照迟到',now())",[f.ownerId,f.run.id]),{code:'40001'})
  await db.query('rollback');await p.commands.cancel(f.actor,p.request)
  await f.web.append(f.ownerId,f.run.id,{kind:'search',value:'取消后正常记录'})
 }finally{await db.query('rollback');db.release()}
})

async function recovery(f:Awaited<ReturnType<typeof executed>>,apply=true){
 // 真实宿主检查点／暂停收口为显式测试端口；票据及状态变化走正式恢复服务。
 const controls=new WorkControlService(pool,identity,{ownerAuthority:{authorize:async()=>seal},inspectRun:async()=>({settled:true,unknownOperationIds:[]})})
 const current=await controls.get(f.ownerId,{controlId:f.lineage.roundControlId}),pausing=await controls.change(f.ownerId,{requestId:randomUUID(),controlId:current.id,expectedVersion:current.version,scope:'round',roundControlId:null,action:'pause'}),paused=await controls.reconcile(f.ownerId,{controlId:current.id,generation:pausing.generation})
 const service=new WorkRecoveryService(pool,identity,controls,{hostGeneration:()=>1,ownerAuthority:{authorize:async()=>seal},authorizeResume:async()=>seal,inspectCheckpoint:async()=>({reason:'accepted',checkpointSha256:'f'.repeat(64),hasPendingInput:true,unknownOperationIds:[]})})
 const requestId=randomUUID(),active=await service.resume(f.ownerId,{requestId,controlId:paused.id,expectedVersion:paused.version,candidateRunIds:[f.run.id]})
 if(apply){assert.equal((await service.begin(f.ownerId,{requestId,runId:f.run.id})).dispatch,true);await service.record(f.ownerId,{requestId,runId:f.run.id,checkpointSha256:'f'.repeat(64),state:'applied'})}
 return {service,requestId,active}
}

test('真实 Goal 续轮、进展、恢复票据和确认 Flow 连同延迟循环外键一起清除',async()=>{
 const f=await executed(),goal={goalId:'goal-'+randomUUID(),revision:1,phase:'active' as const,activation:'armed' as const,roundsStarted:0,maxGoalRounds:5}
 const goals=new TaskRunGoalService(pool,identity,{hostGeneration:()=>1,inspectGoal:async()=>goal,admitRound:async()=>seal}),binding=await goals.bind(f.ownerId,{runId:f.run.id,goalId:goal.goalId,revision:1,hostGeneration:1})
 const progress=new WorkRetryService(pool,identity,{controls:f.controls,inspectProgressRound:async()=>({completed:true,evidence:[]})})
 for(let round=1;round<=3;round++){
  goal.roundsStarted=round-1;const nativeRequestId='goal-round-'+round
  await goals.reserve(f.ownerId,{binding,round,messageId:'message-'+round,nativeRequestId,payloadSha256:'a'.repeat(64)});await goals.confirm(f.ownerId,{nativeRequestId,acceptedSeq:round+1})
  await progress.recordProgressRound(f.ownerId,{runId:f.run.id,goalId:goal.goalId,revision:1,round})
 }
 // 未发布第 4 轮由宿主撤回；原生撤防／Inbox 核对是明确测试边界，持久撤回走正式服务。
 goal.roundsStarted=3
 await goals.reserve(f.ownerId,{binding,round:4,messageId:'message-4',nativeRequestId:'goal-round-4',payloadSha256:'b'.repeat(64)})
 await goals.withdrawUnpublished(f.ownerId,'goal-round-4')
 const resumed=await recovery(f);await progress.acknowledgeStagnation(f.ownerId,{requestId:resumed.requestId,runId:f.run.id,goalId:goal.goalId,controlGeneration:resumed.active.generation})
 const flows=new TaskRunFlowService(pool,identity,{authority:{authorize:async()=>seal},admit:async()=>seal,verifiedSource:async()=>assert.fail('本测试不消费来源事件')})
 const flow=await flows.createConfirmed(f.ownerId,{requestId:randomUUID(),runId:f.run.id,definitionVersion:1,steps:[{id:'wait',title:'等待子执行',kind:'wait_external',dependsOn:[],inputSummary:'等待本轮子执行'},{id:'after',title:'形成结论',kind:'work',dependsOn:['wait'],inputSummary:'汇总结果'}],waitBindings:[{stepId:'wait',sourceKind:'child-completed',sourceId:f.run.id}]})
 await flows.transition(f.ownerId,{requestId:randomUUID(),flowId:flow.flowId,stepId:'wait',action:'start',expectedAttempts:0})
 await flows.transition(f.ownerId,{requestId:randomUUID(),flowId:flow.flowId,stepId:'wait',action:'fail',expectedAttempts:1,outputSummary:'该子步骤已确定失败，不再等待'})
 await f.finish();await f.archive();const p=await plan(f);assert.deepEqual(p.run.blockedBy,[])
 for(const table of ['teloa_task_run_flow_waits','teloa_task_run_flow_receipts','teloa_task_run_goal_continuations','teloa_work_progress_rounds','teloa_work_recovery_tickets'])assert.ok(p.run.rows.some(r=>r.table===table),table)
 await p.start();await p.budget();await p.execute()
 for(const a of teamPurgeRunAdapters)assert.equal((await pool.query(`select 1 from ${a.table} where owner_id=$1`,[f.ownerId])).rowCount,0,a.table)
})

test('未应用恢复、未知重试、未结清应用、Flow 或后台工作继续阻塞，伪造空阻塞清单也不能执行',async()=>{
 for(const mode of ['recovery','retry','application','flow','job']){
  const f=await executed();if(mode==='recovery')await recovery(f,false);await f.finish();await f.archive()
  // 除恢复外均为明确异常存储夹具，验证执行端不能信任外层空 blockedBy。
  if(mode==='retry')await pool.query("update teloa_work_retries set state='unknown',completed=false where owner_id=$1 and operation_id=$2",[f.ownerId,f.operationId])
  if(mode==='application')await pool.query("insert into teloa_application_call_audit(owner_id,id,run_id,connection_id,operation,outcome,created_at,request_hash) values($1,$2,$3,$4,'pending','sending',now(),$5)",[f.ownerId,randomUUID(),f.run.id,randomUUID(),'a'.repeat(64)])
  if(mode==='flow')await pool.query("insert into teloa_task_run_flows(flow_id,owner_id,run_id,request_id,request_spec,definition_version,state,steps,created_at,updated_at) values($1,$2,$3,$4,'{}',1,'waiting','[]',now(),now())",[randomUUID(),f.ownerId,f.run.id,randomUUID()])
  if(mode==='job')await pool.query("update teloa_task_run_runtime_links set payload=jsonb_set(payload,'{status}','\"running\"') where owner_id=$1 and run_id=$2",[f.ownerId,f.run.id])
  const p=await plan(f,b=>({...b,database:{...b.database,blockedBy:[]}}));assert.deepEqual(p.run.blockedBy,['active-writer']);await p.start();await p.budget()
  await assert.rejects(p.execute(),e=>e instanceof WorkError&&e.details?.reason==='run-records-outstanding');assert.equal((await f.runs.get(f.ownerId,{runId:f.run.id})).state,'ended')
 }
})

test('外部员工记忆引用出现在准备依赖中，标记清除也不会由运行步骤越界删除',async()=>{
 const f=await executed();await f.finish()
 const memory=await new RoleMemoryService(pool,identity).create({ownerId:f.ownerId,kind:'human'},{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'本人保留的记忆',markdown:'保留独立记录',source:{kind:'self-feedback',id:randomUUID(),version:1},visibility:{kind:'role',scopeIds:[f.scope]}});await f.archive()
 // 无 Run 外键的来源数组是明确存储夹具；父记忆由正式服务创建，不冒充合法摘要发布。
 const memoryId=memory.id;await pool.query("insert into teloa_role_memory_log_sources(owner_id,memory_id,provenance,run_ids,message_ids,approval_ids) values($1,$2,'{}',$3,'{}','{}')",[f.ownerId,memoryId,[f.run.id]])
 const source=(await prepareTeamPurgeRunRecords(pool,f.actor,f.input,seal,signal())).dependencies.find(r=>r.table==='teloa_role_memory_log_sources')!
 const p=await plan(f,b=>({...b,database:{...b.database,rows:[...b.database.rows,{...source,action:'purge',referenceHash:'a'.repeat(64)}]}}));assert.ok(p.run.dependencies.some(r=>r.table==='teloa_role_memory_log_sources'));await p.start();await p.budget()
 await assert.rejects(p.execute(),e=>e instanceof WorkError&&e.details?.reason==='run-purge-dependencies');assert.equal((await pool.query('select 1 from teloa_role_memory_log_sources where owner_id=$1 and memory_id=$2',[f.ownerId,memoryId])).rowCount,1)
 assert.equal((await f.runs.get(f.ownerId,{runId:f.run.id})).state,'ended')
})

test('新增入站引用、未知运行身份列或缺少写入保护必须适配后才能继续原请求',async()=>{
 const f=await executed();await f.finish();await f.archive();const p=await plan(f);await p.start();await p.budget()
 for(const [alter,restore]of [
  ['create table teloa_run_extra_fk(id uuid primary key,run_id uuid references teloa_task_runs(id) on delete cascade)','drop table teloa_run_extra_fk'],
  ['create table teloa_run_extra_column(id uuid primary key,observed_run_id uuid)','drop table teloa_run_extra_column'],
  ['alter table teloa_task_run_web_access disable trigger teloa_task_run_web_access_immutable','alter table teloa_task_run_web_access enable trigger teloa_task_run_web_access_immutable'],
  ['alter table teloa_task_runs disable trigger teloa_run_purge_write_guard','alter table teloa_task_runs enable trigger teloa_run_purge_write_guard'],
 ] as const){await pool.query(alter);try{await assert.rejects(p.execute(),{code:'teloa/dependency-unavailable'})}finally{await pool.query(restore)}}
 await p.execute()
})

test('正在结算的运行或重试行不反向等待，释放锁后仍沿同一请求执行',async()=>{
 const f=await executed();await f.finish();await f.archive();const p=await plan(f);await p.start();await p.budget();const held=await pool.connect()
 try{for(const [sql,args]of [
  ['select id from teloa_task_runs where id=$1 for update',[f.run.id]],
  ['select operation_id from teloa_work_retries where owner_id=$1 and operation_id=$2 for update',[f.ownerId,f.operationId]],
 ] as const){await held.query('begin');await held.query(sql,[...args]);await assert.rejects(p.execute(),e=>e instanceof WorkError&&e.details?.reason==='work-records-changing');await held.query('rollback')}}finally{await held.query('rollback');held.release()}
 await p.execute()
})

test('提交响应丢失后恢复运行、工作、任务和成果四份回执，不重复删除或扫描',async()=>{
 const f=await executed();await f.finish();await f.archive();const p=await plan(f);await p.start();await p.budget()
 await assert.rejects(p.execute(ports,observe(sql=>{if(sql==='commit')throw new Error('lost-response')})),/lost-response/)
 const receipt=await p.execute({...ports,verifyReferences:async()=>assert.fail('已提交后只恢复原回执')});assert.ok(receipt.deletedCount>0)
 assert.equal((await pool.query('select 1 from teloa_task_runs where id=$1',[f.run.id])).rowCount,0);assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,17)
})

test('不能只提供运行清单而留下父任务；先进入的写事务持有真实团队共享锁',async()=>{
 const f=await executed();await f.finish();await f.archive()
 const held=await pool.connect()
 try{
  await held.query('begin');await held.query("insert into teloa_task_run_web_access(owner_id,run_id,seq,kind,value,created_at) values($1,$2,99,'search','尚未提交',now())",[f.ownerId,f.run.id])
  const lock=(await pool.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) locked',[JSON.stringify(['teloa/team-work-lifecycle',f.ownerId,f.scope])])).rows[0];assert.equal(lock.locked,false)
 }finally{await held.query('rollback');held.release()}
 const p=await plan(f,b=>({...b,database:{...b.database,rows:b.database.rows.filter(r=>teamPurgeRunAdapters.some(a=>a.table===r.table))}}));await p.start()
 await assert.rejects(p.execute(),{code:'teloa/version-conflict'});assert.equal((await f.runs.get(f.ownerId,{runId:f.run.id})).state,'ended')
})
