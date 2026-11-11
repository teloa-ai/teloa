import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setupRoleWork,ownerAuthority,identity} from './role-work-test-fixture.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {RoleService} from '../src/work/roles.ts'
import {initializePlans,PlanService} from '../src/work/plans.ts'
import {initializePlanOccurrences,PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {PlanCatchupService} from '../src/work/plan-catchup.ts'
import {initializeWorkBudgets,WorkBudgetService} from '../src/work/work-budget.ts'
import {initializeWorkControl} from '../src/work/work-control.ts'
import {WorkLineageService} from '../src/work/work-lineage.ts'
import {TaskService} from '../src/work/tasks.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {TaskRunSubagentService} from '../src/work/task-run-subagents.ts'
import type {PlanCatchupLimits,PlanCatchupPreview} from '@teloa/contract'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {initializeApplicationAccess} from '../src/work/application-access.ts'

let env:Awaited<ReturnType<typeof setupRoleWork>>
before(async()=>{env=await setupRoleWork();await initializePlans(env.pool);await initializePlanOccurrences(env.pool);await initializeWorkControl(env.pool);await initializeWorkBudgets(env.pool);await initializeProjects(env.pool);await initializeApplicationAccess(env.pool)},{timeout:180000})
after(async()=>env?.close())
const limits:PlanCatchupLimits={maxTokens:1000,maxGoalRounds:3,maxElapsedMs:600000,maxConcurrent:1}
const trigger={kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'} as const
async function fixture(){
 const owner=randomUUID(),clock={id:randomUUID,now:()=>now};let now='2026-10-09T00:00:00.000Z'
 const role=await new RoleService(env.pool,clock).create(owner,{requestId:randomUUID(),fields:{name:'补跑同事',kind:'employee',scopes:['general'],duty:'资料核对',dataScope:'本人资料',executionScope:'只读核对',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'worker'}}})
 await env.pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[owner,role.id])
 const plans=new PlanService(env.pool,clock),created=await plans.create(owner,{requestId:randomUUID(),fields:{title:'每日核对',goal:'核对原始资料',scope:'general',dataScope:'已授权资料',delivery:'变化与待核对项',roleId:role.id,expectedRoleVersion:role.version,trigger,notificationPolicy:'attention'},source:{kind:'manual'}})
 const plan=await plans.change(owner,{requestId:randomUUID(),planId:created.id,expectedVersion:created.version,action:'enable'}),occurrences=new PlanOccurrenceService(env.pool,clock)
 now='2026-10-12T00:00:00.000Z';await occurrences.recover(owner,{planId:plan.id,now})
 const catchup=new PlanCatchupService(env.pool,clock,occurrences,ownerAuthority),request={planId:plan.id,kind:'schedule' as const,fromAt:'2026-10-09T00:00:00.000Z',throughAt:now,limit:10,limits}
 return {owner,role,plans,plan,occurrences,catchup,request,clock,setNow:(v:string)=>{now=v}}
}
const confirmation=(preview:PlanCatchupPreview)=>({requestId:randomUUID(),request:preview.request,previewHash:preview.previewHash,selectedKeys:preview.items.filter(i=>i.state==='available').map(i=>i.key)})

test('项目归档阻止新的补跑预览及旧预览提交，恢复本身不创建补跑；已确认批次仍可派发原任务',async()=>{
 const f=await fixture()
 const projects=new ProjectService(env.pool,f.clock),fields={scope:'general',title:'项目补跑',goal:'核对遗漏工作',state:'planning',dueDate:null,links:[{kind:'plan',id:f.plan.id}],references:[]}
 const project=await projects.create(f.owner,{requestId:randomUUID(),fields})
 await new ProjectEmployeeService(env.pool).change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:f.role.id,state:'active'}]})
 const preview=await f.catchup.preview(f.owner,f.request),command=confirmation(preview),blocked=(error:unknown)=>!!error&&typeof error==='object'&&Reflect.get(error,'details')?.reason==='project-archived'
 await projects.edit(f.owner,{projectId:project.id,expectedVersion:1,fields:{...fields,state:'archived'}})
 await assert.rejects(f.catchup.preview(f.owner,f.request),blocked)
 await assert.rejects(f.catchup.confirm(f.owner,command),blocked)
 assert.equal((await env.pool.query('select count(*)::int n from teloa_plan_catchup_batches where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.equal((await f.occurrences.list(f.owner,{planId:f.plan.id})).length,0)
 await projects.edit(f.owner,{projectId:project.id,expectedVersion:2,fields:{...fields,state:'running'}})
 assert.equal((await f.occurrences.list(f.owner,{planId:f.plan.id})).length,0,'恢复只改变项目状态')
 const batch=await f.catchup.confirm(f.owner,command)
 await projects.edit(f.owner,{projectId:project.id,expectedVersion:3,fields:{...fields,state:'archived'}})
 assert.deepEqual(await f.catchup.confirm(f.owner,command),batch,'原批次重放不重新接受新工作')
 assert.equal((await dispatch(f,batch.items[0]!.claimId)).state,'ready')
})
async function dispatch(f:Awaited<ReturnType<typeof fixture>>,claimId:string){const claim=(await f.occurrences.list(f.owner,{planId:f.plan.id})).find(c=>c.id===claimId)!;return (await f.occurrences.dispatchTask(f.owner,{claimId,taskRequestId:claim.taskRequestId,now:f.clock.now()})).task}

test('补跑固定项目成员修订，解除关联和重新加入都不能扩大已确认任务的权限',async()=>{
 const f=await fixture()
 const projects=new ProjectService(env.pool,f.clock),members=new ProjectEmployeeService(env.pool,f.clock.now)
 const fields={scope:'general',title:'补跑成员核对',goal:'恢复已核准的工作',state:'planning',dueDate:null,links:[{kind:'plan',id:f.plan.id}],references:[]}
 const project=await projects.create(f.owner,{requestId:randomUUID(),fields})
 const membership=(state:'active'|'removed',expectedRevision:number)=>members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision,changes:[{roleId:f.role.id,state}]})
 await assert.rejects(f.catchup.preview(f.owner,f.request),{code:'teloa/forbidden',details:{reason:'project-member-required',projectId:project.id,roleId:f.role.id}})
 await membership('active',0)
 const previous=await f.catchup.preview(f.owner,f.request)
 await membership('removed',1);await membership('active',2)
 await assert.rejects(f.catchup.confirm(f.owner,confirmation(previous)),{code:'teloa/version-conflict'})
 const command=confirmation(await f.catchup.preview(f.owner,{...f.request,limit:2})),batch=await f.catchup.confirm(f.owner,command)
 const first=await dispatch(f,batch.items[0]!.claimId)
 await projects.edit(f.owner,{projectId:project.id,expectedVersion:1,fields:{...fields,links:[]}})
 await membership('removed',3)
 await assert.rejects(dispatch(f,batch.items[1]!.claimId),{code:'teloa/version-conflict',details:{reason:'catchup-project-changed'}})
 const execution=async()=>{
  const db=await env.pool.connect()
  try{await db.query('begin');return await f.occurrences.executionContext(db,f.owner,first.id)}
  finally{await db.query('rollback');db.release()}
 }
 await assert.rejects(execution(),{code:'teloa/forbidden'})
 await membership('active',4)
 await assert.rejects(execution(),{code:'teloa/version-conflict',details:{reason:'catchup-member-changed'}})
 await projects.edit(f.owner,{projectId:project.id,expectedVersion:2,fields})
 await assert.rejects(dispatch(f,batch.items[1]!.claimId),{code:'teloa/version-conflict',details:{reason:'catchup-member-changed'}})
 assert.deepEqual(await f.catchup.confirm(f.owner,command),batch)
 assert.equal((await new TaskService(env.pool,f.clock).list(f.owner,{})).length,1)
 assert.equal((await members.list(f.owner,{projectId:project.id})).revision,5)
})

test('补跑预览只展开恢复遗漏；并发同确认仅创建原身份一次，游标和原额度不改写',async()=>{
 const f=await fixture(),before=(await f.occurrences.overview(f.owner,{planId:f.plan.id})).nextAt,preview=await f.catchup.preview(f.owner,f.request)
 assert.equal(preview.items.length,3);assert.deepEqual(preview.items.map(i=>i.scheduledAt),['2026-10-09T01:00:00.000Z','2026-10-10T01:00:00.000Z','2026-10-11T01:00:00.000Z']);assert.ok(preview.items.every(i=>i.state==='available'));assert.equal(preview.hasMore,false)
 assert.equal((await f.occurrences.list(f.owner,{planId:f.plan.id})).length,0)
 const command=confirmation(preview),receipts=await Promise.all(Array.from({length:6},()=>f.catchup.confirm(f.owner,command)))
 assert.ok(receipts.every(r=>r.id===receipts[0]!.id));assert.equal(receipts[0]!.items.length,3)
 assert.equal((await f.occurrences.list(f.owner,{planId:f.plan.id})).length,3);assert.equal((await f.occurrences.overview(f.owner,{planId:f.plan.id})).nextAt,before)
 assert.equal((await env.pool.query('select count(*)::int n from teloa_plan_catchup_batches where owner_id=$1',[f.owner])).rows[0].n,1)
 assert.ok((await f.catchup.preview(f.owner,f.request)).items.every(i=>i.state==='already-created'))
 await assert.rejects(f.catchup.confirm(f.owner,{...command,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 await assert.rejects(f.catchup.confirm(f.owner,{...command,request:{...f.request,limits:{...limits,maxTokens:2000}}}),{code:'teloa/conflict'})
 const paused=await f.plans.change(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:f.plan.version,action:'pause'})
 assert.equal(paused.state,'paused');assert.deepEqual(await f.catchup.confirm(f.owner,command),receipts[0],'回包重试只回原批次，暂停后不续授')
 assert.ok((await f.catchup.progress(f.owner,{planId:f.plan.id,batchId:receipts[0]!.id})).items.every(i=>i.invalidated&&!i.task))
})

test('遗漏范围和次数有界，配置变化展示原发生配置且拒绝旧预览',async()=>{
 const f=await fixture(),preview=await f.catchup.preview(f.owner,{...f.request,limit:1})
 assert.equal(preview.items.length,1);assert.equal(preview.hasMore,true)
 await assert.rejects(f.catchup.preview(f.owner,{...f.request,throughAt:'2026-10-13T00:00:00.000Z'}),{code:'teloa/invalid-input'})
 const changed=await f.plans.change(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:f.plan.version,expectedConfigVersion:f.plan.configVersion,action:'update',fields:{title:'新职责',goal:'新目标',dataScope:'原资料',delivery:'结果',trigger,notificationPolicy:'attention'}})
 await assert.rejects(f.catchup.confirm(f.owner,confirmation(preview)),{code:'teloa/version-conflict'})
 assert.equal(changed.configVersion,2);assert.ok((await f.catchup.preview(f.owner,f.request)).items.every(i=>i.state==='configuration-changed'))
 assert.equal((await f.occurrences.list(f.owner,{planId:f.plan.id})).length,0)
})

test('补跑需要本人端口、当前员工和提交前租约；失效整批回滚',async()=>{
 const f=await fixture(),preview=await f.catchup.preview(f.owner,f.request),command=confirmation(preview)
 await assert.rejects(new PlanCatchupService(env.pool,f.clock,f.occurrences).confirm(f.owner,command),{code:'teloa/forbidden'})
 await assert.rejects(f.catchup.preview(randomUUID(),f.request),{code:'teloa/forbidden'})
 let calls=0
 const revoked=new PlanCatchupService(env.pool,f.clock,f.occurrences,{authorize:async()=>({assertCurrent(){if(++calls>1)throw Object.assign(Error('已撤销'),{code:'teloa/forbidden'})}})})
 await assert.rejects(revoked.confirm(f.owner,command),{code:'teloa/forbidden'})
 assert.equal((await env.pool.query('select count(*)::int n from teloa_plan_catchup_batches where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.equal((await f.occurrences.list(f.owner,{planId:f.plan.id})).length,0)
 await env.pool.query("update teloa_roles set state='paused' where owner_id=$1 and id=$2",[f.owner,f.role.id])
 await assert.rejects(f.catchup.confirm(f.owner,command),{code:'teloa/conflict'})
})

test('同计划不同确认竞争只有一个成功，禁止重叠计划保留原未完成工作',async()=>{
 const f=await fixture(),preview=await f.catchup.preview(f.owner,f.request),commands=[confirmation(preview),confirmation(preview)]
 const results=await Promise.allSettled(commands.map(c=>f.catchup.confirm(f.owner,c)))
 assert.equal(results.filter(v=>v.status==='fulfilled').length,1);assert.equal((await f.occurrences.list(f.owner,{planId:f.plan.id})).length,3)
 const other=await fixture(),p=await other.catchup.preview(other.owner,other.request)
 const current=await other.occurrences.claim(other.owner,{planId:other.plan.id,now:'2026-10-12T01:00:00.000Z'});assert.ok(current.occurrence)
 await assert.rejects(other.catchup.confirm(other.owner,confirmation(p)),{code:'teloa/conflict'})
 assert.equal((await other.occurrences.list(other.owner,{planId:other.plan.id})).length,1)
})

test('补跑根任务共享原账户及批次上限，缺少轮次不能绕开，后续项等前项结束',async()=>{
 const f=await fixture(),receipt=await f.catchup.confirm(f.owner,confirmation(await f.catchup.preview(f.owner,f.request)))
 const ordered=[...receipt.items].sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt)),first=await dispatch(f,ordered[0]!.claimId),second=await dispatch(f,ordered[1]!.claimId)
 const lineages=new WorkLineageService(env.pool,identity),a=(await lineages.read(f.owner,{taskId:first.id}))!,b=(await lineages.read(f.owner,{taskId:second.id}))!
 assert.equal(a.budgetAccountId,b.budgetAccountId);assert.notEqual(a.roundControlId,b.roundControlId)
 const budgets=new WorkBudgetService(env.pool,identity,ownerAuthority),base={budgetAccountId:a.budgetAccountId,roundControlId:a.roundControlId,controlGeneration:1,kind:'retry' as const,tokens:600,rounds:0,modelRequestId:randomUUID()}
 await budgets.admitRunStart(f.owner,a.budgetAccountId,a.roundControlId)
 await assert.rejects(budgets.admitRunStart(f.owner,b.budgetAccountId,b.roundControlId),{code:'teloa/budget-exhausted',details:{reason:'concurrent',scope:'work'}})
 const held=await budgets.reserve(f.owner,base);assert.deepEqual(await budgets.reserve(f.owner,base),held)
 await budgets.settle(f.owner,{reservationId:held.id,modelRequestId:held.modelRequestId,providerRequestId:null,tokens:600,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
 const omitted={...base,modelRequestId:randomUUID()};delete (omitted as {roundControlId?:string}).roundControlId
 await assert.rejects(budgets.reserve(f.owner,omitted),{code:'teloa/forbidden'})
 await assert.rejects(budgets.reserve(f.owner,{...base,modelRequestId:randomUUID(),roundControlId:b.roundControlId,tokens:401}),{code:'teloa/budget-exhausted',details:{reason:'tokens',scope:'work'}})
 await env.pool.query("update teloa_tasks set state='completed' where owner_id=$1 and id=$2",[f.owner,first.id])
 await budgets.admitRunStart(f.owner,b.budgetAccountId,b.roundControlId)
 const next=await budgets.reserve(f.owner,{...base,modelRequestId:randomUUID(),roundControlId:b.roundControlId,tokens:400})
 assert.equal((await budgets.read(f.owner,{budgetAccountId:a.budgetAccountId})).usedTokens,1000)
 await assert.rejects(budgets.reserve(f.owner,{...base,modelRequestId:randomUUID(),tokens:1}),{code:'teloa/budget-exhausted'})
 await budgets.releaseUnaccepted(f.owner,{reservationId:next.id})
 const progress=await f.catchup.progress(f.owner,{planId:f.plan.id,batchId:receipt.id})
 assert.equal(progress.items.filter(i=>i.task?.state==='completed').length,1);assert.equal(progress.items.length,3)
 assert.equal(progress.items.filter(i=>i.task===null).length,1)
 const history=await f.catchup.history(f.owner,{planId:f.plan.id,cursor:null});assert.deepEqual(history.items,[{id:receipt.id,createdAt:receipt.createdAt,count:3}])
 await assert.rejects(f.catchup.progress(randomUUID(),{planId:f.plan.id,batchId:receipt.id}),{code:'teloa/forbidden'})
})

test('补跑派生子任务继承原批次；Goal轮次累计，未知消耗保留，耗时不随24小时窗口归零',async()=>{
 const f=await fixture(),preview=await f.catchup.preview(f.owner,{...f.request,limit:1}),receipt=await f.catchup.confirm(f.owner,confirmation(preview)),root=await dispatch(f,receipt.items[0]!.claimId)
 const sessionId=randomUUID(),conversation={id:randomUUID(),sessionId,ownerId:f.owner,status:'ready'},inspect=async()=>conversation
 await new ObjectConversationService(env.pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:root.id,expectedObjectVersion:root.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(env.pool,identity,inspect),run=await runs.prepare(f.owner,{requestId:receipt.items[0]!.claimId,taskId:root.id,expectedTaskVersion:root.version,roleId:f.role.id,expectedRoleVersion:f.role.version,sessionId,expectedLinkVersion:1})
 await runs.claim(f.owner,{runId:run.id});await runs.record(f.owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'accepted'}})
 const memberId='call:'+randomUUID();await new TaskRunSubagentService(env.pool,identity).reserve(f.owner,{runId:run.id,reservationId:memberId,limit:4})
 const db=await env.pool.connect();let child
 try{await db.query('begin');child=await new TaskService(env.pool,identity).createInTransaction(db,f.owner,{requestId:randomUUID(),fields:{title:'派生核对',goal:'核对一个条目',scope:'general'},assignee:{roleId:f.role.id,expectedVersion:f.role.version}},{kind:'team-child',parentRunId:run.id,memberId});await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}
 const lineage=(await new WorkLineageService(env.pool,identity).read(f.owner,{taskId:child.id}))!
 assert.equal(lineage.rootTaskId,root.id);assert.equal(lineage.roundControlId,run.lineage!.roundControlId);assert.equal(lineage.budgetAccountId,run.lineage!.budgetAccountId)
 const budgets=new WorkBudgetService(env.pool,identity,ownerAuthority),base={budgetAccountId:lineage.budgetAccountId,roundControlId:lineage.roundControlId,controlGeneration:1}
 for(let n=0;n<3;n++){const held=await budgets.reserve(f.owner,{...base,modelRequestId:randomUUID(),kind:'goal',tokens:0,rounds:1});await budgets.settle(f.owner,{reservationId:held.id,modelRequestId:held.modelRequestId,providerRequestId:null,tokens:0,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})}
 await assert.rejects(budgets.reserve(f.owner,{...base,modelRequestId:randomUUID(),kind:'goal',tokens:0,rounds:1}),{code:'teloa/budget-exhausted',details:{reason:'rounds',scope:'work'}})
 const held=await budgets.reserve(f.owner,{...base,modelRequestId:randomUUID(),kind:'team',tokens:600,rounds:0})
 await budgets.markDispatched(f.owner,{reservationId:held.id});await budgets.settle(f.owner,{reservationId:held.id,modelRequestId:held.modelRequestId,providerRequestId:null,tokens:null,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
 await assert.rejects(budgets.reserve(f.owner,{...base,modelRequestId:randomUUID(),kind:'team',tokens:401,rounds:0}),{code:'teloa/budget-exhausted',details:{reason:'tokens',scope:'work'}})
 // 只模拟已结束模型用时，以真实预算服务确认旧用量不随滚动窗口重新放行。
 await env.pool.query("update teloa_work_budget_reservations set state='settled',actual_tokens=600,created_at=now()-interval '2 days',settled_at=now()-interval '2 days'+interval '11 minutes',elapsed_ended_at=now()-interval '2 days'+interval '11 minutes' where owner_id=$1 and id=$2",[f.owner,held.id])
 assert.equal((await budgets.read(f.owner,{budgetAccountId:lineage.budgetAccountId})).usedElapsedMs,0)
 await assert.rejects(budgets.reserve(f.owner,{...base,modelRequestId:randomUUID(),kind:'team',tokens:1,rounds:0}),{code:'teloa/budget-exhausted',details:{reason:'elapsed',scope:'work'}})
 await assert.rejects(env.pool.query('update teloa_plan_catchup_batches set request_hash=request_hash where owner_id=$1',[f.owner]),/immutable/)
 await assert.rejects(env.pool.query('delete from teloa_plan_catchup_claims where owner_id=$1',[f.owner]),/immutable/)
})

test('在途耗时只从真实预留查原批次；旧用时、重建服务和已派发未知请求都不能重置',async()=>{
 const f=await fixture(),receipt=await f.catchup.confirm(f.owner,confirmation(await f.catchup.preview(f.owner,{...f.request,limit:1}))),root=await dispatch(f,receipt.items[0]!.claimId)
 const lineage=(await new WorkLineageService(env.pool,identity).read(f.owner,{taskId:root.id}))!,budgets=new WorkBudgetService(env.pool,identity)
 const held=await budgets.reserve(f.owner,{budgetAccountId:lineage.budgetAccountId,roundControlId:lineage.roundControlId,controlGeneration:1,modelRequestId:randomUUID(),kind:'retry',tokens:100,rounds:0})
 const before=await budgets.modelElapsedLimit(f.owner,{reservationId:held.id});assert.ok(before&&before.remainingMs>0&&before.remainingMs<=limits.maxElapsedMs);assert.equal(before.maxConcurrent,1)
 await assert.rejects(budgets.modelElapsedLimit(randomUUID(),{reservationId:held.id}),{code:'teloa/forbidden'})
 await budgets.markDispatched(f.owner,{reservationId:held.id})
 await env.pool.query("update teloa_work_budget_reservations set created_at=now()-interval '2 days' where owner_id=$1 and id=$2",[f.owner,held.id])
 assert.deepEqual(await new WorkBudgetService(env.pool,identity).modelElapsedLimit(f.owner,{reservationId:held.id}),{remainingMs:0,maxConcurrent:1})
 await budgets.settle(f.owner,{reservationId:held.id,modelRequestId:held.modelRequestId,providerRequestId:null,tokens:null,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
 assert.equal((await budgets.readOwner(f.owner)).usedTokens,100,'中止或未知结果不当作零用量')
 await assert.rejects(budgets.modelElapsedLimit(f.owner,{reservationId:held.id}),{code:'teloa/forbidden'})
 const ordinary=await budgets.reserveOwnerRouting(randomUUID(),{modelRequestId:randomUUID(),tokens:100})
 assert.equal(await budgets.modelElapsedLimit(ordinary.ownerId,{reservationId:ordinary.id}),null,'普通后台工作不冒充补跑批次')
 await budgets.releaseUnaccepted(ordinary.ownerId,{reservationId:ordinary.id})
 await assert.rejects(budgets.modelElapsedLimit(ordinary.ownerId,{reservationId:ordinary.id}),{code:'teloa/forbidden'})
})
