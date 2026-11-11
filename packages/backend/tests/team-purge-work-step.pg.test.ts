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
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {prepareTeamPurgeTaskRecords} from '../src/work/team-purge-task-preparation.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {prepareTeamPurgeBudgetRecords} from '../src/work/team-purge-budget-records.ts'
import {prepareTeamPurgeWorkRecords,teamPurgeWorkAdapters} from '../src/work/team-purge-work-records.ts'
import {TeamPurgeTaskStepService} from '../src/work/team-purge-task-step.ts'
import {TeamPurgeBudgetStepService} from '../src/work/team-purge-budget-step.ts'
import type {TeamPurgeArtifactStepPorts} from '../src/work/team-purge-artifact-step.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {WorkError} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal
const ports:TeamPurgeArtifactStepPorts={authorize:async()=>seal,verifyReferences:async()=>seal} // 全局本人／原生引用许可为明确测试端口。
const native={evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]} as const
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

/** 团队、任务、成果、预算、工作控制、进展和空候选恢复均由正式服务生成，不预删工作台账。 */
async function fixture(){
 const ownerId=randomUUID(),scope='work-purge',actor={ownerId,scopeIds:[scope]},space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),pack=applicationPackage({packageId:scope,skill:false})
 const imported=await market.import({ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'工作清除'},manifestPath:'teloa.json',files:[...pack.files.filter(f=>f.path!=='teloa.json'),{path:'teloa.json',bytes:Buffer.from(JSON.stringify({...pack.manifest,purpose:'team',scope}))}]})
 const load=await loads.create(ownerId,{requestId:randomUUID(),contentId:imported.content.id,contentHash:imported.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const tasks=new TaskService(pool,identity),transitions=new TaskTransitions(pool,identity),budgets=new WorkBudgetService(pool,identity,{authorize:async()=>seal})
 const controls=new WorkControlService(pool,identity,{ownerAuthority:{authorize:async()=>seal}}),progress=new WorkProgressService(pool,identity)
 const create=(s=scope)=>tasks.create(ownerId,{requestId:randomUUID(),fields:{title:'工作清除核对',goal:'核对实际来源',scope:s}})
 const cancel=(task:{id:string;version:number})=>transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source:await taskArtifactSource(pool,ownerId,source.id,false),sessionIds:[]}))
 const complete=async(task:{id:string;version:number})=>{
  const started=await transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'start'})
  const artifact=await artifacts.create(ownerId,{requestId:randomUUID(),source:await taskArtifactSource(pool,ownerId,task.id,false),content:{title:'核对结论',sections:[{id:'body',title:'证据',text:'固定核对结果'}],snapshotIds:[],note:'完成核对'}})
  const completed=await transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:started.version,action:'complete',artifact:{id:artifact.artifactId,version:artifact.number},note:'认可'})
  return {completed,artifact}
 }
 const archiveRequestId=randomUUID(),input={scope,archiveRequestId},archive=()=>loads.unload(ownerId,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 return {ownerId,scope,actor,input,tasks,transitions,budgets,controls,progress,artifacts,create,cancel,complete,archive}
}
type Fixture=Awaited<ReturnType<typeof fixture>>
async function detailed(){
 const f=await fixture(),task=await f.create(),lineage=(await new WorkLineageService(pool,identity).read(f.ownerId,{taskId:task.id}))!
 const budget=await f.budgets.read(f.ownerId,{budgetAccountId:lineage.budgetAccountId})
 await f.budgets.configure(f.ownerId,{requestId:randomUUID(),budgetAccountId:lineage.budgetAccountId,expectedVersion:budget.version,policy:{...budget.policy,maxTokens:1000}})
 const reserved=await f.budgets.reserve(f.ownerId,{budgetAccountId:lineage.budgetAccountId,roundControlId:lineage.roundControlId,controlGeneration:1,modelRequestId:randomUUID(),kind:'goal',tokens:100,rounds:1})
 await f.budgets.settle(f.ownerId,{reservationId:reserved.id,modelRequestId:reserved.modelRequestId,providerRequestId:null,tokens:23,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
 const completed=await f.complete(task)
 await f.progress.change(f.ownerId,{requestId:randomUUID(),rootTaskId:task.id,expectedVersion:0,progress:{stage:'核对完成',completedStepIds:[],nextStep:null,wait:null,artifactIds:[completed.artifact.artifactId],pendingActionIds:[]}})
 const pausing=await f.controls.change(f.ownerId,{requestId:randomUUID(),controlId:lineage.roundControlId,expectedVersion:1,scope:'round',roundControlId:null,action:'pause'})
 const paused=await f.controls.reconcile(f.ownerId,{controlId:pausing.id,generation:pausing.generation})
 const recovery=new WorkRecoveryService(pool,identity,f.controls,{hostGeneration:()=>1,ownerAuthority:{authorize:async()=>seal},authorizeResume:async()=>assert.fail('没有 Run 候选，不授予任何执行'),inspectCheckpoint:async()=>assert.fail('没有 Run 检查点')})
 const active=await recovery.resume(f.ownerId,{requestId:randomUUID(),controlId:paused.id,expectedVersion:paused.version,candidateRunIds:[]})
 const stopping=await f.controls.change(f.ownerId,{requestId:randomUUID(),controlId:active.id,expectedVersion:active.version,scope:'round',roundControlId:null,action:'stop'})
 await f.controls.reconcile(f.ownerId,{controlId:stopping.id,generation:stopping.generation});await f.archive()
 return {...f,...completed,task,lineage,reserved}
}
async function plan(f:Fixture,change?:(body:TeamPurgeManifestBody)=>TeamPurgeManifestBody){
 const task=await prepareTeamPurgeTaskRecords(pool,f.actor,f.input,seal,signal()),artifact=await prepareTeamPurgeArtifactRecords(pool,f.actor,{...f.input,native},seal,signal())
 const budget=await prepareTeamPurgeBudgetRecords(pool,f.actor,f.input,seal,signal()),work=await prepareTeamPurgeWorkRecords(pool,f.actor,f.input,seal,signal())
 const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId:f.ownerId,requestId:randomUUID(),...f.input,impactHash:'a'.repeat(64),native,
  database:{rows:[...task.rows,...artifact.rows,...budget.rows,...work.rows],blockedBy:[...new Set([...task.blockedBy,...artifact.blockedBy,...budget.blockedBy,...work.blockedBy])],evidenceHash:hash([task.evidenceHash,artifact.evidenceHash,budget.evidenceHash,work.evidenceHash])},files:{items:[],blockedBy:[],evidenceHash:'c'.repeat(64)}}
 const manifest=await new TeamPurgeManifestStore(pool,identity).save(f.actor,change?change(body):body),request=teamPurgeManifestCommand(manifest),commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
 return {manifest,request,work,commands,start:async()=>{await commands.reserve(f.actor,request);await commands.start(f.actor,request)},
  budget:()=>new TeamPurgeBudgetStepService(pool,identity,ports).execute(f.actor,request,signal()),
  execute:(p=ports,db=pool,s=signal())=>new TeamPurgeTaskStepService(db,identity,p).execute(f.actor,request,s)}
}
function observe(callback:(sql:string)=>void|Promise<void>):Pool{return new Proxy(pool,{get(target,key,receiver){
 if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,name,r){if(name==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);await callback(String(args[0]));return result};const value=Reflect.get(client,name,r);return typeof value==='function'?value.bind(client):value}})}
 const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
}})}
async function intact(f:Awaited<ReturnType<typeof detailed>>){
 assert.equal((await f.transitions.completion(f.ownerId,{taskId:f.task.id}))?.artifactId,f.artifact.artifactId)
 assert.equal((await new WorkLineageService(pool,identity).read(f.ownerId,{taskId:f.task.id}))?.budgetAccountId,f.lineage.budgetAccountId)
 assert.equal((await pool.query("select 1 from teloa_team_purge_step_receipts where owner_id=$1 and step<>'budget-records/v1'",[f.ownerId])).rowCount,0)
}

test('真实工作台账与结项任务、成果原子删除，预算账户删除后本人用量仍保留',async()=>{
 const f=await detailed(),other=await f.cancel(await f.create('general')),p=await plan(f);await p.start()
 assert.equal(new Set(p.work.rows.map(r=>r.table)).size,9,'九类真实台账均有服务产生的记录')
 await assert.rejects(p.execute(),error=>error instanceof WorkError&&error.details?.reason==='budget-records-required');await intact(f)
 await p.budget();let seen=false
 const receipt=await p.execute(ports,observe(async sql=>{if(sql.startsWith('delete from public.teloa_work_budget_accounts ')){seen=true;await intact(f)}}))
 assert.ok(seen);assert.equal(receipt.step,'task-records/v1')
 for(const adapter of teamPurgeWorkAdapters)assert.equal((await pool.query(`select 1 from ${adapter.table} where owner_id=$1`,[f.ownerId])).rowCount,['teloa_task_work_lineage','teloa_work_controls','teloa_work_budget_accounts'].includes(adapter.table)?1:0)
 assert.equal((await pool.query('select 1 from teloa_tasks where id=$1',[f.task.id])).rowCount,0);assert.equal((await pool.query('select 1 from teloa_artifacts where id=$1',[f.artifact.artifactId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_tasks where id=$1',[other.id])).rowCount,1)
 assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,23);assert.equal((await f.budgets.readOwner(f.ownerId)).usedRounds,1)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,4)
 assert.equal((await p.commands.get(f.actor,p.request))?.state,'started')
 assert.deepEqual(await p.execute({...ports,verifyReferences:async()=>assert.fail('恢复只读原回执')}),receipt)
})

test('无模型调用的真实取消任务也能清除，不需要预删谱系和控制的 SQL 夹具',async()=>{
 const f=await fixture(),task=await f.cancel(await f.create());await f.archive();const p=await plan(f);await p.start();await p.execute()
 assert.equal((await pool.query('select 1 from teloa_tasks where id=$1',[task.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_task_work_lineage where owner_id=$1',[f.ownerId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_work_budget_accounts where owner_id=$1',[f.ownerId])).rowCount,0)
})

test('删除谱系、账户和任务后取消或撤权仍整笔回滚，预算前序步骤保留原回执',async()=>{
 for(const [table,cancel]of [['teloa_task_work_lineage',false],['teloa_work_budget_accounts',true],['teloa_tasks',false]] as const){
  const f=await detailed(),p=await plan(f);await p.start();await p.budget();let valid=true,hit=false;const controller=new AbortController()
  const lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked')}}
  const db=observe(sql=>{if(sql.startsWith('delete from public.'+table+' ')){hit=true;if(cancel)controller.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(p.execute({...ports,authorize:async()=>lease},db,controller.signal),cancel?/cancelled/:{code:'teloa/forbidden'});assert.ok(hit);await intact(f)
  assert.equal((await pool.query('select 1 from teloa_work_budget_reservations where owner_id=$1',[f.ownerId])).rowCount,0);await p.execute()
 }
})

test('丢失提交响应可恢复三类组合回执，不能重新扫描或重复扣用量',async()=>{
 const f=await detailed(),p=await plan(f);await p.start();await p.budget()
 await assert.rejects(p.execute(ports,observe(sql=>{if(sql==='commit')throw Error('lost response')})),/lost response/)
 assert.ok((await p.execute()).deletedCount>0);assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,23)
})

test('漏掉台账、替换行身份或引用摘要，不能扩大或缩小原工作删除集合',async()=>{
 for(const mutate of ['missing','identity','reference']){
  const f=await detailed(),p=await plan(f,b=>({...b,database:{...b.database,rows:b.database.rows.flatMap(r=>r.table!=='teloa_work_controls'?[r]:mutate==='missing'?[]:[mutate==='identity'?{...r,key:{...r.key,id:randomUUID()}}:{...r,referenceHash:'0'.repeat(64)}])}}))
  await p.start();await p.budget();await assert.rejects(p.execute(),{code:'teloa/version-conflict'});await intact(f)
 }
})

test('新增外键、无外键身份列或禁用谱系保护均要求适配，恢复后原请求可继续',async()=>{
 const f=await detailed(),p=await plan(f);await p.start();await p.budget()
 for(const ddl of ['create table unexpected_work_ref(owner_id text,id uuid,foreign key(owner_id,id) references teloa_work_controls(owner_id,id) on delete cascade)','create table unexpected_work_ref(control_id uuid)']){
  await pool.query(ddl);try{await assert.rejects(p.execute(),{code:'teloa/dependency-unavailable'});await intact(f)}finally{await pool.query('drop table unexpected_work_ref')}
 }
 await pool.query('alter table teloa_task_work_lineage disable trigger teloa_task_work_lineage_immutable')
 try{await assert.rejects(p.execute(),{code:'teloa/dependency-unavailable'});await intact(f)}finally{await pool.query('alter table teloa_task_work_lineage enable trigger teloa_task_work_lineage_immutable')}
 await p.execute()
})

test('进行中的控制收口和计划重启候选均阻止准备，原谱系不能直接或跨步骤删除',async()=>{
 const f=await fixture(),task=await f.cancel(await f.create()),lineage=(await new WorkLineageService(pool,identity).read(f.ownerId,{taskId:task.id}))!
 const stopping=await f.controls.change(f.ownerId,{requestId:randomUUID(),controlId:lineage.roundControlId,expectedVersion:1,scope:'round',roundControlId:null,action:'stop'});await f.archive()
 assert.deepEqual((await prepareTeamPurgeWorkRecords(pool,f.actor,f.input,seal,signal())).blockedBy,['active-writer'])
 await f.controls.reconcile(f.ownerId,{controlId:stopping.id,generation:stopping.generation})
 await assert.rejects(pool.query('delete from teloa_task_work_lineage where owner_id=$1',[f.ownerId]),/immutable/)
 // 明确模拟仍在处理的重启候选；不把该 SQL 视为已完成宿主重启。
 await pool.query('insert into teloa_work_control_planned_restarts values($1,$2,1,now(),$3)',[f.ownerId,randomUUID(),JSON.stringify({[lineage.roundControlId]:'pending'})])
 assert.deepEqual((await prepareTeamPurgeWorkRecords(pool,f.actor,f.input,seal,signal())).blockedBy,['active-writer'])
})

test('预算、进展或控制锁竞争立即退回原请求，不反向等待',async()=>{
 for(const kind of ['budget','progress','control']){
  const f=await detailed(),p=await plan(f);await p.start();await p.budget();const db=await pool.connect()
  try{await db.query('begin');if(kind==='control')await db.query('select id from teloa_work_controls where owner_id=$1 and id=$2 for update',[f.ownerId,f.lineage.roundControlId]);else await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[kind==='budget'?'teloa/work-budget/'+f.ownerId:'teloa/work-progress/'+f.ownerId+'/'+f.task.id])
   await assert.rejects(p.execute(),error=>error instanceof WorkError&&error.details?.reason==='work-records-changing');await intact(f)
  }finally{await db.query('rollback');db.release()}
  await p.execute()
 }
})

test('清除保留或开始后拒绝调额、改进展和控制变更；旧回执只读恢复，宿主重启跳过冻结记录',async()=>{
 for(const phase of ['reserved','started']){
  const f=await fixture(),task=await f.create(),lineage=(await new WorkLineageService(pool,identity).read(f.ownerId,{taskId:task.id}))!
  const account=await f.budgets.read(f.ownerId,{budgetAccountId:lineage.budgetAccountId}),configure={requestId:randomUUID(),budgetAccountId:lineage.budgetAccountId,expectedVersion:account.version,policy:{...account.policy,maxTokens:1000}}
  const configured=await f.budgets.configure(f.ownerId,configure),progress={requestId:randomUUID(),rootTaskId:task.id,expectedVersion:0,progress:{stage:'完成核对',completedStepIds:[],nextStep:null,wait:null,artifactIds:[],pendingActionIds:[]}}
  const recorded=await f.progress.change(f.ownerId,progress);await f.cancel(task);const other=await f.create('general');await f.archive()
  const p=await plan(f);if(phase==='started')await p.start();else await p.commands.reserve(f.actor,p.request)
  const stopped=(error:unknown)=>error instanceof WorkError&&error.details?.reason==='team-purge-'+phase
  await assert.rejects(f.budgets.configure(f.ownerId,{...configure,requestId:randomUUID(),expectedVersion:configured.version}),stopped)
  await assert.rejects(f.progress.change(f.ownerId,{...progress,requestId:randomUUID(),expectedVersion:recorded.version}),stopped)
  await assert.rejects(f.controls.change(f.ownerId,{requestId:randomUUID(),controlId:lineage.roundControlId,expectedVersion:1,scope:'round',roundControlId:null,action:'pause'}),stopped)
  assert.deepEqual(await f.budgets.configure(f.ownerId,configure),configured);assert.deepEqual(await f.progress.change(f.ownerId,progress),recorded)
  const restart=new WorkControlService(pool,identity,{hostGeneration:()=>1}),changes=await restart.disarmForRestart(f.ownerId,{hostGeneration:1})
  assert.equal(changes.length,1);assert.notEqual(changes[0]!.id,lineage.roundControlId);assert.equal((await f.controls.get(f.ownerId,{controlId:lineage.roundControlId})).generation,1)
  await assert.rejects(restart.claimPlannedRestart(f.ownerId,{restartId:randomUUID(),hostGeneration:1,controlIds:[lineage.roundControlId]}),stopped)
  if(phase==='reserved')await p.commands.start(f.actor,p.request)
  await p.execute();assert.equal((await pool.query('select 1 from teloa_tasks where id=$1',[other.id])).rowCount,1)
 }
})

test('长期计划的多轮共享账户保留，实际计划引用未处置时组合事务拒绝删除任务',async()=>{
 const f=await fixture(),clock={id:randomUUID,now:()=> '2026-10-09T00:00:00.000Z'}
 const role=await new RoleService(pool,clock).create(f.ownerId,{requestId:randomUUID(),fields:{name:'计划核对',kind:'employee',scopes:[f.scope],duty:'核对',dataScope:'资料',executionScope:'核对',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'worker'}}})
 await pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[f.ownerId,role.id]) // 员工运行环境就绪为明确夹具。
 const plans=new PlanService(pool,clock),created=await plans.create(f.ownerId,{requestId:randomUUID(),fields:{title:'计划核对',goal:'核对资料',scope:f.scope,dataScope:'资料',delivery:'结论',roleId:role.id,expectedRoleVersion:role.version,notificationPolicy:'attention',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}},source:{kind:'manual'}})
 const active=await plans.change(f.ownerId,{requestId:randomUUID(),planId:created.id,expectedVersion:created.version,action:'enable'}),occurrences=new PlanOccurrenceService(pool,clock),lineages=[]
 for(let n=0;n<2;n++){
  const occurrence=(await occurrences.trigger(f.ownerId,{planId:active.id,requestId:randomUUID(),expectedVersion:active.version,expectedConfigVersion:active.configVersion,now:`2026-10-09T01:0${n}:00.000Z`})).occurrence!
  const task=(await occurrences.dispatchTask(f.ownerId,{claimId:occurrence.id,taskRequestId:occurrence.taskRequestId,now:clock.now()})).task
  lineages.push((await new WorkLineageService(pool,identity).read(f.ownerId,{taskId:task.id}))!);await f.cancel(task)
 }
 assert.equal(lineages[0]!.budgetAccountId,lineages[1]!.budgetAccountId);await f.archive()
 const p=await plan(f);assert.ok(!p.work.rows.some(row=>row.table==='teloa_work_budget_accounts'));await p.start()
 await assert.rejects(p.execute(),error=>error instanceof WorkError&&error.details?.reason==='task-purge-dependencies')
 assert.equal((await pool.query('select 1 from teloa_work_budget_accounts where owner_id=$1 and id=$2',[f.ownerId,lineages[0]!.budgetAccountId])).rowCount,1)
 assert.equal((await pool.query('select 1 from teloa_tasks where owner_id=$1',[f.ownerId])).rowCount,2)
 assert.equal((await pool.query('select 1 from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rowCount,0)
})
