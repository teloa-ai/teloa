import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {ReferenceCatalog} from '@teloa/mcp-reference/catalog'
import {setupRoleWork,identity,ownerAuthority} from './role-work-test-fixture.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService,initializeRoleLifecycle} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService,initializeRoleToolGrants} from '../src/work/role-tool-grants.ts'
import {RoleDelegationService,initializeRoleDelegations} from '../src/work/role-delegations.ts'
import {initializeTwinExecutionConsents} from '../src/work/twin-execution-consents.ts'
import {PlanService,initializePlans} from '../src/work/plans.ts'
import {PlanOccurrenceService,initializePlanOccurrences} from '../src/work/plan-occurrences.ts'
import {initializeWorkBudgets,WorkBudgetService} from '../src/work/work-budget.ts'
import {initializeWorkControl} from '../src/work/work-control.ts'
import {WorkEventService,initializeWorkEvents} from '../src/work/work-events.ts'
import {WorkProgressService,initializeWorkProgress} from '../src/work/work-progress.ts'
import {collectLocalMaterialEvents} from '../../harness-dsh/src/local-material-events.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {TaskRunFlowService} from '../src/work/task-run-flows.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {WorkControlService} from '../src/work/work-control.ts'
import {WorkRecoveryService,initializeWorkRecovery} from '../src/work/work-recovery.ts'
import {WorkError} from '@teloa/contract'
import {initializePlanRecoveryBoundaries,recordPlanRecovery,eventAfterPlanRecovery} from '../src/work/plan-recovery-boundary.ts'
import {PlanCatchupService} from '../src/work/plan-catchup.ts'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
let env:Awaited<ReturnType<typeof setupRoleWork>>,dir:string
before(async()=>{env=await setupRoleWork();dir=await mkdtemp(join(tmpdir(),'teloa-events-'));await initializeRoleLifecycle(env.pool);await initializeRoleToolGrants(env.pool);await initializeRoleDelegations(env.pool);await initializeTwinExecutionConsents(env.pool);await initializePlans(env.pool);await initializePlanOccurrences(env.pool);await initializeWorkBudgets(env.pool);await initializeWorkEvents(env.pool);await initializeWorkProgress(env.pool)},{timeout:180000})
after(async()=>{await env?.close();if(dir)await rm(dir,{recursive:true,force:true})})
async function fixture(schedule=false){
 const owner=randomUUID(),folder=join(dir,owner);await import('node:fs/promises').then(fs=>fs.mkdir(folder));await writeFile(join(folder,'note.md'),'# 本机材料\n第一版有效原件。')
 const catalog=new ReferenceCatalog(folder,[{id:"note",title:"本机材料",file:"note.md"}]),source=(await catalog.list()).references[0]!,actor={ownerId:owner,kind:'human' as const,scopeIds:['general']},resources=new ResourceService(env.pool,catalog,identity),draft=await resources.create(actor,{requestId:randomUUID(),title:'本机材料',sourceId:source.id,sourceVersion:source.version,scopeIds:['general']}),resource=await resources.apply(actor,{draftId:draft.id,expectedVersion:1})
 const roles=new RoleService(env.pool,identity);let role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'材料同事',kind:'employee',scopes:['general'],duty:'版本小结',dataScope:'当前原件',executionScope:'只读',skills:[],knowledge:[resource.id],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'worker'}}})
 const lifecycle=new RoleLifecycleService(env.pool,identity);role=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'配置授权工具'})).role
 const tools=new RoleToolGrantService(env.pool,identity.now,async(_db,_owner,_role,rules)=>{assert.deepEqual(rules.map(r=>r.name),['read_reference'])});const grant=await tools.change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[{name:'read_reference',allowed:[{id:source.id,version:source.version}]}]})
 role=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:grant.roleVersion,action:'resume',reason:'工具已确认'})).role
 const delegation=await new RoleDelegationService(env.pool,identity,ownerAuthority).change(owner,{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,expectedVersion:null,action:'save',fields:{scope:'general',allowedTools:['read_reference'],knowledgeIds:[resource.id],memoryViewId:null,groupIds:[],safeRecovery:false}})
 let now='2026-10-09T00:00:00.000Z';const clock={id:randomUUID,now:()=>now},plans=new PlanService(env.pool,clock,undefined,ownerAuthority),fields={title:'本机资料版本跟进',goal:'核对版本',scope:'general',roleId:role.id,expectedRoleVersion:role.version,dataScope:'当前本机原件',delivery:'版本小结',notificationPolicy:'attention',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}}
 const old=await plans.create(owner,{requestId:randomUUID(),fields,source:{kind:'manual'}}),configuration={completion:{kind:'manual'},triggers:schedule?[{kind:'schedule',schedule:fields.trigger}]:[{kind:'local-event',eventKind:'material-version',sourceId:resource.id,coalesce:'latest'}],budget:{maxGoalRounds:32,maxTokens:2000,maxElapsedMs:600000,maxConcurrent:1,maxRetries:3,stagnationRounds:3,money:null},overlap:'forbid',missed:'coalesce',safeRecovery:false}
 const command={requestId:randomUUID(),planId:old.id,expectedVersion:old.version,expectedConfigVersion:old.configVersion,configuration},configured=await plans.configureWorkConfirmed(owner,command),plan=await plans.changeConfirmed(owner,{requestId:randomUUID(),planId:configured.id,expectedVersion:configured.version,action:'enable'})
 const events=new WorkEventService(env.pool,clock,{material:async(db,owner,resourceId)=>{const [value]=await resources.executionKnowledgeInTransaction(db,{ownerId:owner,kind:'human',scopeIds:['general']},['general'],[resourceId]);assert.ok(value);return {sourceVersion:value.sourceVersion,contentSha256:createHash('sha256').update(value.text).digest('hex')}}}),occurrences=new PlanOccurrenceService(env.pool,clock)
 return {owner,folder,actor,resources,role,delegation,plans,old,command,configuration,plan,configured,events,occurrences,clock,setNow:(value:string)=>{now=value},collect:()=>collectLocalMaterialEvents(env.pool,owner,resources,events,async()=>actor,new AbortController().signal)}
}

test('项目归档后新事件保留待处理且不领取，恢复后明确领取沿用原事件；再归档不取消已领取工作',async()=>{
 const f=await fixture();await initializeProjects(env.pool)
 const projects=new ProjectService(env.pool,f.clock),fields={scope:'general',title:'资料跟进项目',goal:'按原资料核验变化',dueDate:null,state:'planning',links:[{kind:'plan',id:f.plan.id}],references:[]}
 const project=await projects.create(f.owner,{requestId:randomUUID(),fields})
 await new ProjectEmployeeService(env.pool).change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:f.role.id,state:'active'}]})
 await f.collect();const queued=(await f.events.pending(f.owner))[0]!
 const request={planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:queued.event.id,controlGeneration:1}
 await projects.edit(f.owner,{projectId:project.id,expectedVersion:1,fields:{...fields,state:'archived'}})
 await assert.rejects(f.events.claim(f.owner,request),error=>error instanceof WorkError&&error.code==='teloa/conflict'&&error.details?.reason==='project-archived')
 assert.equal((await f.occurrences.list(f.owner,{planId:f.plan.id})).length,0)
 assert.equal((await env.pool.query('select state from teloa_plan_work_events where owner_id=$1 and event_id=$2',[f.owner,queued.event.id])).rows[0].state,'pending')
 await projects.edit(f.owner,{projectId:project.id,expectedVersion:2,fields:{...fields,state:'running'}})
 assert.equal((await f.occurrences.list(f.owner,{planId:f.plan.id})).length,0)
 const claim=await f.events.claim(f.owner,request);assert.ok(claim)
 await projects.edit(f.owner,{projectId:project.id,expectedVersion:3,fields:{...fields,state:'archived'}})
 assert.equal((await f.events.claim(f.owner,request))!.id,claim.id)
 const task=await f.occurrences.dispatchTask(f.owner,{claimId:claim.id,taskRequestId:claim.taskRequestId,now:f.clock.now()})
 assert.equal(task.task.assigneeRoleId,f.role.id)
})

test('显式补跑复核原事件来源、沿用事件身份，不能通过普通事件领取越过恢复位置',async()=>{
 const f=await fixture();await f.collect()
 const original=(await f.events.pending(f.owner))[0]!.event
 f.setNow('2026-10-10T00:00:00.000Z');await f.occurrences.recover(f.owner,{planId:f.plan.id,now:f.clock.now()})
 assert.deepEqual(await f.events.pending(f.owner),[])
 assert.equal(await f.events.claim(f.owner,{planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:original.id,controlGeneration:1}),null)
 const occurrences=new PlanOccurrenceService(env.pool,f.clock,undefined,(db,owner,id)=>f.events.verifiedSourceInTransaction(db,owner,id)),catchup=new PlanCatchupService(env.pool,f.clock,occurrences,ownerAuthority)
 const request={planId:f.plan.id,kind:'event',fromAt:'2026-10-09T00:00:00.000Z',throughAt:f.clock.now(),limit:10,limits:{maxTokens:1000,maxGoalRounds:2,maxElapsedMs:60000,maxConcurrent:1}},preview=await catchup.preview(f.owner,request)
 assert.equal(preview.items.length,1);assert.equal(preview.items[0]!.eventId,original.id);assert.equal(preview.items[0]!.state,'available')
 const input={requestId:randomUUID(),request,previewHash:preview.previewHash,selectedKeys:preview.items.map(i=>i.key)},receipt=await catchup.confirm(f.owner,input)
 assert.equal(receipt.items[0]!.occurrenceId,'event:'+original.id)
 assert.deepEqual(await catchup.confirm(f.owner,input),receipt)
 assert.equal((await f.events.claim(f.owner,{planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:original.id,controlGeneration:1}))!.id,receipt.items[0]!.claimId)
 assert.equal((await catchup.preview(f.owner,request)).items[0]!.state,'already-created')
 const occurrence=(await occurrences.list(f.owner,{planId:f.plan.id}))[0]!,task=await occurrences.dispatchTask(f.owner,{claimId:occurrence.id,taskRequestId:occurrence.taskRequestId,now:f.clock.now()})
 assert.equal(task.task.assigneeRoleId,f.role.id)
})

test('补跑预览后资料真实版本变化时旧确认拒绝，原事件仍保持待领取',async()=>{
 const f=await fixture();await f.collect();f.setNow('2026-10-10T00:00:00.000Z');await f.occurrences.recover(f.owner,{planId:f.plan.id,now:f.clock.now()})
 const occurrences=new PlanOccurrenceService(env.pool,f.clock,undefined,(db,owner,id)=>f.events.verifiedSourceInTransaction(db,owner,id)),catchup=new PlanCatchupService(env.pool,f.clock,occurrences,ownerAuthority)
 const request={planId:f.plan.id,kind:'event',fromAt:'2026-10-09T00:00:00.000Z',throughAt:f.clock.now(),limit:10,limits:{maxTokens:1000,maxGoalRounds:2,maxElapsedMs:60000,maxConcurrent:1}},preview=await catchup.preview(f.owner,request)
 assert.equal(preview.items[0]!.state,'available');await writeFile(join(f.folder,'note.md'),'已改变的真实资料，不能用原事件授权运行。')
 await assert.rejects(catchup.confirm(f.owner,{requestId:randomUUID(),request,previewHash:preview.previewHash,selectedKeys:preview.items.map(i=>i.key)}),{code:'teloa/version-conflict'})
 assert.equal((await catchup.preview(f.owner,request)).items[0]!.state,'source-unavailable')
 assert.equal((await env.pool.query('select count(*)::int n from teloa_plan_catchup_batches where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.equal((await env.pool.query('select state from teloa_plan_work_events where owner_id=$1',[f.owner])).rows[0].state,'pending')
})
test('真实本机来源派生事件，重复去重；暂停本轮保留最新输入且第二轮复用原Task领取谱系',async()=>{
 const f=await fixture();assert.equal(f.old.workDefinition,undefined);assert.equal(f.configured.state,'paused');assert.equal((await env.pool.query('select count(*)::int n from teloa_tasks where owner_id=$1',[f.owner])).rows[0].n,0)
 await f.collect();await f.collect();let pending=await f.events.pending(f.owner);assert.equal(pending.length,1);const first=await f.events.claim(f.owner,{planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:pending[0]!.event.id,controlGeneration:1});assert.ok(first?.workDefinition)
 const task=await f.occurrences.dispatchTask(f.owner,{claimId:first.id,taskRequestId:first.taskRequestId,now:'2026-10-09T00:00:01.000Z'})
 await env.pool.query("update teloa_work_controls set state='paused' where owner_id=$1 and root_task_id=$2",[f.owner,task.task.id])
 await writeFile(join(f.folder,'note.md'),'# 本机材料\n第二版有效原件。');f.setNow('2026-10-09T00:01:00.000Z');await f.collect()
 await writeFile(join(f.folder,'note.md'),'# 本机材料\n第三版有效原件。');f.setNow('2026-10-09T00:02:00.000Z');await f.collect();pending=await f.events.pending(f.owner);assert.equal(pending.length,1)
 assert.equal(await f.events.claim(f.owner,{planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:pending[0]!.event.id,controlGeneration:1}),null)
 assert.equal((await env.pool.query("select count(*)::int n from teloa_plan_work_events where owner_id=$1 and state='superseded'",[f.owner])).rows[0].n,1)
 await env.pool.query("update teloa_tasks set state='cancelled',version=version+1 where owner_id=$1 and id=$2",[f.owner,task.task.id])
 const second=await f.events.claim(f.owner,{planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:pending[0]!.event.id,controlGeneration:1});assert.ok(second);const next=await f.occurrences.dispatchTask(f.owner,{claimId:second.id,taskRequestId:second.taskRequestId,now:'2026-10-09T00:02:01.000Z'});assert.notEqual(next.task.id,task.task.id)
 assert.equal((await f.events.claim(f.owner,{planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:pending[0]!.event.id,controlGeneration:1}))?.id,second.id)
 const lineage=(await env.pool.query('select lineage from teloa_task_work_lineage where owner_id=$1 and task_id=$2',[f.owner,next.task.id])).rows[0].lineage;assert.equal(lineage.definition.planId,f.plan.id);assert.equal(lineage.budgetAccountId,f.plan.workDefinition!.budgetAccountId)
})
test('跨本人/旧定义/旧控制/资料撤回拒绝；未知配置恢复只读原回执且不续授',async()=>{
 const f=await fixture();await f.collect();const event=(await f.events.pending(f.owner))[0]!,input={planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:event.event.id,controlGeneration:1}
 await assert.rejects(f.events.claim('other',input),{code:'teloa/forbidden'});await assert.rejects(f.events.claim(f.owner,{...input,definitionVersion:1}),{code:'teloa/version-conflict'});await assert.rejects(f.events.claim(f.owner,{...input,controlGeneration:2}),{code:'teloa/version-conflict'})
 await env.pool.query("update teloa_work_controls set state='paused',generation=generation+1 where owner_id=$1 and id=$2",[f.owner,f.plan.workDefinition!.definitionControlId]);assert.deepEqual(await f.events.pending(f.owner),[])
 const recovered=await new PlanService(env.pool,identity,undefined,ownerAuthority).configureWorkConfirmed(f.owner,f.command);assert.equal(recovered.version,f.configured.version);assert.equal(recovered.state,'paused')
 const api=new WorkProgressService(env.pool,identity);await assert.rejects(api.change(f.owner,{requestId:randomUUID(),rootTaskId:randomUUID(),expectedVersion:0,progress:{stage:'已完成',completedStepIds:[randomUUID()],nextStep:null,wait:null,artifactIds:[],pendingActionIds:[]}}),{code:'teloa/forbidden'})
})
test('实际长期定义修改保留同累计预算，新控制第二周期仍可预留且不归零',async()=>{
 await initializeWorkControl(env.pool);const f=await fixture();await f.collect();const event=(await f.events.pending(f.owner))[0]!,claim=await f.events.claim(f.owner,{planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:event.event.id,controlGeneration:1});assert.ok(claim)
 const first=await f.occurrences.dispatchTask(f.owner,{claimId:claim.id,taskRequestId:claim.taskRequestId,now:'2026-10-09T00:00:01.000Z'}),budgets=new WorkBudgetService(env.pool,identity),budgetAccountId=f.plan.workDefinition!.budgetAccountId,reservation=await budgets.reserve(f.owner,{budgetAccountId,controlGeneration:1,modelRequestId:'first:'+first.task.id,kind:'team',tokens:100,rounds:1})
 await budgets.settle(f.owner,{reservationId:reservation.id,modelRequestId:reservation.modelRequestId,provider:'actual-fixture',providerRequestId:'operation-one',tokens:80,moneyMinorUnits:null,currency:null,receiptId:'first-receipt:'+first.task.id});await env.pool.query("update teloa_tasks set state='completed',version=version+1 where id=$1",[first.task.id])
 const paused=await f.plans.change(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:f.plan.version,action:'pause'}),fields={title:'第二版材料跟进',goal:'核对实际新版本',dataScope:'当前委托原件',delivery:'本轮版本小结'},changed=await f.plans.configureWorkConfirmed(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:paused.version,expectedConfigVersion:paused.configVersion,configuration:f.configuration,fields});assert.equal(changed.workDefinition!.budgetAccountId,budgetAccountId);assert.equal(changed.title,fields.title);assert.notEqual(changed.workDefinition!.definitionControlId,f.plan.workDefinition!.definitionControlId)
 const enabled=await f.plans.changeConfirmed(f.owner,{requestId:randomUUID(),planId:changed.id,expectedVersion:changed.version,action:'enable'});await writeFile(join(f.folder,'note.md'),'真实第二定义新材料。');f.setNow('2026-10-09T00:01:00.000Z');await f.collect();const nextEvent=(await f.events.pending(f.owner))[0]!,nextClaim=await f.events.claim(f.owner,{planId:enabled.id,definitionVersion:enabled.configVersion,eventId:nextEvent.event.id,controlGeneration:1});assert.ok(nextClaim);const second=await f.occurrences.dispatchTask(f.owner,{claimId:nextClaim.id,taskRequestId:nextClaim.taskRequestId,now:'2026-10-09T00:01:01.000Z'})
 await budgets.reserve(f.owner,{budgetAccountId,controlGeneration:1,modelRequestId:'second:'+second.task.id,kind:'team',tokens:100,rounds:1});const usage=await budgets.read(f.owner,{budgetAccountId});assert.equal(usage.usedTokens,180);assert.equal(usage.usedRounds,2);assert.equal(second.task.goal,fields.goal)
})
test('独立 Task Flow 资料等待没有 Plan 监听时仍由真实本机事件唤醒，闲置不调用模型',async()=>{
 await initializeWorkControl(env.pool);const f=await fixture(),archived=await f.plans.change(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:f.plan.version,action:'archive',note:'仅核验独立 Flow 来源，不使用计划监听'});assert.equal(archived.state,'archived')
 const task=await new TaskService(env.pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'独立材料等待',goal:'核对下个版本',scope:'general'},assignee:{roleId:f.role.id,expectedVersion:f.role.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,sessionId,ownerId:f.owner,status:'ready'})
 await new ObjectConversationService(env.pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(env.pool,identity,inspect),run=await runs.prepare(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:1,roleId:f.role.id,expectedRoleVersion:f.role.version,sessionId,expectedLinkVersion:1},undefined,async(_target,_role,db)=>f.resources.executionKnowledgeInTransaction(db,f.actor,['general'],f.role.knowledge));await runs.claim(f.owner,{runId:run.id});await runs.record(f.owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'accepted'}})
 const controls=new WorkControlService(env.pool,identity),flows=new TaskRunFlowService(env.pool,identity,{authority:ownerAuthority,admit:(db,owner,id)=>runs.executionAdmissionInTransaction(db,owner,id),verifiedSource:(db,owner,id)=>f.events.verifiedSourceInTransaction(db,owner,id)}),flow=await flows.createConfirmed(f.owner,{requestId:randomUUID(),runId:run.id,definitionVersion:1,steps:[{id:'wait',title:'等实际版本',kind:'wait_external',dependsOn:[],inputSummary:'只有新原件才推进'},{id:'work',title:'核对新版',kind:'work',dependsOn:['wait'],inputSummary:'核对原件'}],waitBindings:[{stepId:'wait',sourceKind:'material-version',sourceId:f.role.knowledge[0]}]})
 await flows.transition(f.owner,{requestId:randomUUID(),flowId:flow.flowId,stepId:'wait',expectedAttempts:0,action:'start'});await flows.transition(f.owner,{requestId:randomUUID(),flowId:flow.flowId,stepId:'wait',expectedAttempts:1,action:'wait',waitReason:'等待新原件'})
 const collect=()=>collectLocalMaterialEvents(env.pool,f.owner,f.resources,f.events,async()=>f.actor,new AbortController().signal,{runs:async()=>runs,controls}),wait={runId:run.id,flowId:flow.flowId,stepId:'wait',expectedAttempts:1};await collect();assert.equal(await flows.readWait(f.owner,wait),null);assert.deepEqual(await f.events.pending(f.owner),[])
 await writeFile(join(f.folder,'note.md'),'独立工作的新原件。');f.setNow(new Date(Date.now()+1000).toISOString());await collect();const receipt=await flows.readWait(f.owner,wait);assert.ok(receipt);await collect();assert.equal((await flows.readWait(f.owner,wait))!.eventId,receipt.eventId);assert.equal((await env.pool.query('select count(*)::int n from teloa_work_events where owner_id=$1',[f.owner])).rows[0].n,2)
})
test('长期日程重启默认从后续周期继续，遗漏范围持久，原工作进度仍可恢复',async()=>{
 const f=await fixture(true);await f.occurrences.recover(f.owner,{planId:f.plan.id,now:'2026-10-09T00:00:00.000Z'});const recovered=await f.occurrences.recover(f.owner,{planId:f.plan.id,now:'2026-10-12T00:00:00.000Z'});assert.equal(recovered.nextAt,'2026-10-12T01:00:00.000Z')
 assert.deepEqual(await f.occurrences.claim(f.owner,{planId:f.plan.id,now:'2026-10-12T00:00:00.000Z'}),{occurrence:null,dispatch:false})
 assert.deepEqual((await f.occurrences.overview(f.owner,{planId:f.plan.id})).missed,{schedule:{fromAt:'2026-10-09T01:00:00.000Z',throughAt:'2026-10-12T00:00:00.000Z',windows:1},events:null})
 const claimed=await f.occurrences.claim(f.owner,{planId:f.plan.id,now:'2026-10-12T01:00:00.000Z'});assert.ok(claimed.occurrence);assert.equal(claimed.occurrence.scheduledAt,'2026-10-12T01:00:00.000Z');assert.equal((await env.pool.query('select * from teloa_plan_schedule_coalesces where owner_id=$1',[f.owner])).rowCount,0)
 const task=await f.occurrences.dispatchTask(f.owner,{claimId:claimed.occurrence.id,taskRequestId:claimed.occurrence.taskRequestId,now:'2026-10-12T01:00:01.000Z'}),progress=new WorkProgressService(env.pool,identity),input={requestId:randomUUID(),rootTaskId:task.task.id,expectedVersion:0,progress:{stage:'核对来源',completedStepIds:[],nextStep:'等待资料',wait:{kind:'event',reason:'等新版本',nextAt:null},artifactIds:[],pendingActionIds:[]}}
 const saved=await progress.change(f.owner,input);assert.deepEqual(await progress.change(f.owner,input),saved);assert.equal((await progress.get(f.owner,{rootTaskId:task.task.id}))?.wait?.kind,'event');await assert.rejects(progress.change(f.owner,{...input,requestId:randomUUID(),expectedVersion:1,progress:{...input.progress,completedStepIds:[randomUUID()]}}),{code:'teloa/forbidden'})
})

test('正常运行的调度延迟仍合并当前到期周期，只有显式恢复跳过历史',async()=>{
 const f=await fixture(true)
 const claimed=await f.occurrences.claim(f.owner,{planId:f.plan.id,now:'2026-10-12T01:00:00.000Z'})
 assert.equal(claimed.occurrence?.scheduledAt,'2026-10-12T01:00:00.000Z')
 assert.equal((await env.pool.query('select omitted_count from teloa_plan_schedule_coalesces where owner_id=$1',[f.owner])).rows[0].omitted_count,3)
 assert.deepEqual((await f.occurrences.overview(f.owner,{planId:f.plan.id})).missed,{schedule:null,events:null})
})

test('计划重新启用不派发暂停期间事件，旧任务与领取保持身份，原请求重试不再移动边界',async()=>{
 const f=await fixture();await f.collect();const first=(await f.events.pending(f.owner))[0]!,firstInput={planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:first.event.id,controlGeneration:1}
 const claimed=await f.events.claim(f.owner,firstInput);assert.ok(claimed)
 const task=await f.occurrences.dispatchTask(f.owner,{claimId:claimed.id,taskRequestId:claimed.taskRequestId,now:'2026-10-09T00:00:01.000Z'})
 f.setNow('2026-10-09T00:01:00.000Z');const paused=await f.plans.change(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:f.plan.version,action:'pause'})
 await writeFile(join(f.folder,'note.md'),'暂停期间的新材料。');f.setNow('2026-10-10T00:00:00.000Z');await f.collect()
 const old=(await env.pool.query("select event_id from teloa_plan_work_events where owner_id=$1 and plan_id=$2 and state='pending'",[f.owner,f.plan.id])).rows[0].event_id
 assert.deepEqual(await f.events.pending(f.owner),[])
 f.setNow('2026-10-12T00:00:00.000Z');const input={requestId:randomUUID(),planId:f.plan.id,expectedVersion:paused.version,action:'enable'},enabled=await f.plans.changeConfirmed(f.owner,input)
 assert.deepEqual(await f.events.pending(f.owner),[]);assert.equal(await f.events.claim(f.owner,{...firstInput,eventId:old}),null)
 assert.deepEqual(await f.events.claim(f.owner,firstInput),claimed)
 assert.deepEqual((await f.occurrences.overview(f.owner,{planId:f.plan.id})).latest?.task,{id:task.task.id,state:'ready'})
 assert.deepEqual((await f.occurrences.overview(f.owner,{planId:f.plan.id})).missed,{schedule:null,events:{count:1,fromAt:'2026-10-10T00:00:00.000Z',throughAt:'2026-10-10T00:00:00.000Z'}})
 const boundaries=await env.pool.query('select * from teloa_plan_recovery_boundaries where owner_id=$1 order by event_sequence',[f.owner])
 await writeFile(join(f.folder,'note.md'),'恢复后的新材料。');f.setNow('2026-10-12T00:01:00.000Z');await f.collect();assert.equal((await f.events.pending(f.owner)).length,1)
 assert.deepEqual(await f.plans.changeConfirmed(f.owner,input),enabled)
 assert.deepEqual((await env.pool.query('select * from teloa_plan_recovery_boundaries where owner_id=$1 order by event_sequence',[f.owner])).rows,boundaries.rows)
 assert.equal((await f.occurrences.overview(f.owner,{planId:f.plan.id})).missed.events?.count,1,'新事件合并不能抹掉历史遗漏')
 await assert.rejects(f.occurrences.overview('another-owner',{planId:f.plan.id}),{code:'teloa/forbidden'})
})

test('恢复前接收但恢复后入队的事件仍被隔离，不淘汰恢复后的新事件，初始化不重排序号',{timeout:15000},async()=>{
 const f=await fixture(),db=await env.pool.connect(),query=db.query.bind(db);let event,append:ReturnType<WorkEventService['appendSource']>|undefined,received!:()=>void,release!:()=>void
 // 来源适配器给出当前固定版本与内容摘要；不让资源目录的版本更新锁替事件接收顺序串行化此场景。
 let content='先接收的内容'
 const events=new WorkEventService(env.pool,f.clock,{material:async(client,owner,id)=>({sourceVersion:(await client.query('select spec from teloa_resources where owner_id=$1 and id=$2',[owner,id])).rows[0].spec.sourceVersion,contentSha256:createHash('sha256').update(content).digest('hex')})})
 const arrived=new Promise<void>(resolve=>{received=resolve}),gate=new Promise<void>(resolve=>{release=resolve})
 db.query=(async(...args:any[])=>{const result=await (query as any)(...args);if(typeof args[0]==='string'&&args[0].startsWith('insert into teloa_work_events(')){received();await gate}return result}) as typeof db.query
 try{
  await db.query('begin');append=events.appendSource(db,{kind:'material-version',sourceId:f.role.knowledge[0]!});await arrived
  await f.occurrences.recover(f.owner,{planId:f.plan.id,now:'2026-10-10T00:00:00.000Z'})
  content='后接收的内容';f.setNow('2026-10-10T00:01:00.000Z');const second=await env.pool.connect();try{await second.query('begin');await events.appendSource(second,{kind:'material-version',sourceId:f.role.knowledge[0]!});await second.query('commit')}catch(error){await second.query('rollback');throw error}finally{second.release()}
  release();event=await append
  await db.query('commit')
 }catch(error){release();await append?.catch(()=>{});await db.query('rollback');throw error}finally{db.query=query;db.release()}
 assert.ok(event);const pending=await f.events.pending(f.owner);assert.equal(pending.length,1);assert.notEqual(pending[0]!.event.id,event.id)
 assert.equal(await f.events.claim(f.owner,{planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:event.id,controlGeneration:1}),null)
 assert.equal((await f.occurrences.overview(f.owner,{planId:f.plan.id})).missed.events?.count,1)
 const original=(await env.pool.query('select * from teloa_work_events where owner_id=$1 order by event_sequence',[f.owner])).rows
 await initializeWorkEvents(env.pool);const retry=await env.pool.connect();try{await retry.query('begin');await events.appendSource(retry,{kind:'material-version',sourceId:f.role.knowledge[0]!});await retry.query('commit')}finally{retry.release()}
 assert.deepEqual((await env.pool.query('select * from teloa_work_events where owner_id=$1 order by event_sequence',[f.owner])).rows,original)
 assert.deepEqual(await f.events.pending(f.owner),pending)
})

test('整项控制恢复原子保存事件边界，最终授权失效整体回滚，重复回执不扩大范围',async()=>{
 const f=await fixture();await initializeWorkRecovery(env.pool)
 const controls=new WorkControlService(env.pool,f.clock,{ownerAuthority,inspectRun:async()=>({settled:true,unknownOperationIds:[]})}),control=await controls.get(f.owner,{controlId:f.plan.workDefinition!.definitionControlId})
 const pausing=await controls.change(f.owner,{requestId:randomUUID(),controlId:control.id,expectedVersion:control.version,action:'pause',scope:'definition',roundControlId:null}),paused=await controls.reconcile(f.owner,{controlId:control.id,generation:pausing.generation})
 await f.collect();assert.deepEqual(await f.events.pending(f.owner),[])
 let failFinal=false,inserted=false
 const recovery=new WorkRecoveryService(env.pool,f.clock,controls,{hostGeneration:()=>1,ownerAuthority:{authorize:async()=>({assertCurrent(){if(failFinal&&inserted)throw new WorkError('teloa/forbidden','确认已撤销')}})},authorizeResume:async()=>({assertCurrent(){}}),inspectCheckpoint:async()=>{throw Error('没有执行候选，不应读取检查点')}})
 const input={requestId:randomUUID(),controlId:control.id,expectedVersion:paused.version,candidateRunIds:[]}
 f.setNow('2026-10-12T00:00:00.000Z')
 // 在恢复边界真正插入后撤销最后的提交许可，而不是在入口提前拒绝。
 const original=env.pool.connect.bind(env.pool)
 env.pool.connect=(async()=>{const db=await original(),query=db.query.bind(db);db.query=(async(...args:any[])=>{const result=await (query as any)(...args);if(failFinal&&typeof args[0]==='string'&&args[0].startsWith('insert into teloa_plan_recovery_boundaries'))inserted=true;return result}) as typeof db.query;const release=db.release.bind(db);db.release=((...args:any[])=>{db.query=query;return (release as any)(...args)}) as typeof db.release;return db}) as typeof env.pool.connect
 try{failFinal=true;await assert.rejects(recovery.resume(f.owner,input),{code:'teloa/forbidden'})}finally{env.pool.connect=original;failFinal=false}
 assert.equal(inserted,true);assert.equal((await controls.get(f.owner,{controlId:control.id})).state,'paused')
 assert.equal((await env.pool.query("select 1 from teloa_plan_recovery_boundaries where owner_id=$1 and reason='control-resume'",[f.owner])).rowCount,0)
 const active=await recovery.resume(f.owner,input);assert.equal(active.state,'active');assert.equal(active.generation,paused.generation+1)
 assert.deepEqual(await f.events.pending(f.owner),[]);assert.equal((await f.occurrences.overview(f.owner,{planId:f.plan.id})).missed.events?.count,1)
 assert.deepEqual(await recovery.resume(f.owner,input),active)
 assert.equal((await env.pool.query("select 1 from teloa_plan_recovery_boundaries where owner_id=$1 and reason='control-resume'",[f.owner])).rowCount,1)
 await assert.rejects(env.pool.query('update teloa_plan_recovery_boundaries set recovered_at=now() where owner_id=$1',[f.owner]),/immutable/)
})

test('配置修改前保存原日程遗漏，后续启用保存新定义窗口，不覆盖旧恢复事实',async()=>{
 const f=await fixture(true);f.setNow('2026-10-10T00:00:00.000Z')
 const paused=await f.plans.change(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:f.plan.version,action:'pause'})
 f.setNow('2026-10-12T00:00:00.000Z');const changed=await f.plans.configureWorkConfirmed(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:paused.version,expectedConfigVersion:paused.configVersion,configuration:f.configuration})
 f.setNow('2026-10-15T00:00:00.000Z');await f.plans.changeConfirmed(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:changed.version,action:'enable'})
 assert.deepEqual((await f.occurrences.overview(f.owner,{planId:f.plan.id})).missed,{schedule:{fromAt:'2026-10-09T01:00:00.000Z',throughAt:'2026-10-15T00:00:00.000Z',windows:2},events:null})
 const gaps=(await env.pool.query('select config_version,schedule_trigger from teloa_plan_recovery_boundaries where owner_id=$1 and plan_id=$2 and schedule_from is not null order by event_sequence',[f.owner,f.plan.id])).rows
 assert.deepEqual(gaps.map(r=>r.config_version),[f.plan.configVersion,changed.configVersion]);assert.deepEqual(gaps[0].schedule_trigger,f.plan.trigger)
})

test('旧事件表升级只增加接收位置，不改原件；无恢复基线的旧定义不会自动派发历史',async()=>{
 const db=await env.pool.connect(),schema='event_migration_'+randomUUID().replaceAll('-',''),owner=randomUUID(),planId=randomUUID(),eventId=randomUUID(),at='2026-10-01T00:00:00.000Z',payload={version:'原始字节'},event={schema:'teloa.work-event/v1',id:eventId,ownerId:owner,sourceEventId:'legacy-source',kind:'material-version',sourceId:randomUUID(),sourceVersion:'v1',createdAt:at}
 try{
  await db.query('begin');await db.query('create schema '+schema);await db.query('set local search_path to '+schema)
  await db.query(`create table teloa_plans(id uuid primary key,owner_id text not null,unique(id,owner_id));
   create table teloa_work_events(id uuid not null,owner_id text not null,source_event_id text not null,event jsonb not null,payload jsonb not null,payload_hash text not null,created_at timestamptz not null,primary key(owner_id,id),unique(owner_id,source_event_id));
   create function teloa_work_event_immutable() returns trigger language plpgsql as $$ begin raise exception 'work event source is immutable'; end $$;
   create trigger teloa_work_events_immutable before update or delete on teloa_work_events for each row execute function teloa_work_event_immutable()`)
  await db.query('insert into teloa_plans values($1,$2)',[planId,owner])
  await db.query('insert into teloa_work_events values($1,$2,$3,$4,$5,$6,$7)',[eventId,owner,event.sourceEventId,JSON.stringify(event),JSON.stringify(payload),createHash('sha256').update(JSON.stringify(payload)).digest('hex'),at])
  const old=(await db.query('select * from teloa_work_events')).rows[0],adapter=db as unknown as Parameters<typeof initializeWorkEvents>[0]
  await initializePlanRecoveryBoundaries(adapter);await initializeWorkEvents(adapter)
  const migrated=(await db.query('select * from teloa_work_events')).rows[0],{event_sequence:sequence,...original}=migrated
  assert.deepEqual(original,old);assert.match(sequence,/^[1-9]\d*$/)
  await initializeWorkEvents(adapter);assert.deepEqual((await db.query('select * from teloa_work_events')).rows[0],migrated)
  assert.equal(await eventAfterPlanRecovery(db,owner,planId,1,eventId),false)
  await recordPlanRecovery(db,{id:planId,ownerId:owner,version:1,configVersion:1,updatedAt:at,trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}},{now:'2026-10-10T00:00:00.000Z',reason:'host-recovery'})
  assert.equal(await eventAfterPlanRecovery(db,owner,planId,1,eventId),false)
  const nextId=randomUUID();await db.query('insert into teloa_work_events(id,owner_id,source_event_id,event,payload,payload_hash,created_at) values($1,$2,$3,$4,$5,$6,$7)',[nextId,owner,'new-source',JSON.stringify({...event,id:nextId,sourceEventId:'new-source'}),JSON.stringify(payload),old.payload_hash,at])
  assert.equal(await eventAfterPlanRecovery(db,owner,planId,1,nextId),true,'接收顺序不使用来源墙钟时间推断')
  await db.query('savepoint immutable_check');await assert.rejects(db.query('update teloa_work_events set payload=$1',[JSON.stringify({changed:true})]),/immutable/);await db.query('rollback to savepoint immutable_check')
 }finally{await db.query('rollback');db.release()}
})
