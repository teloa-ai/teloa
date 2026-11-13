import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService,type IndustryLoadUnloadBlocker} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {RoleService} from '../src/work/roles.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {IndustryPlanService} from '../src/work/industry-plans.ts'
import {IndustryPlanSource} from '../src/work/industry-plan-source.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {ConversationWorkService} from '../src/work/conversation-work.ts'
import {TeamNativeWorkService,type TeamNativeInput} from '../src/work/team-native-work.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {createIndustryLoadsHandler} from '../../harness-dsh/src/industry-loads.ts'
import {readRoutingCandidates} from '../../harness-dsh/src/group-routing-dispatch.ts'
import {createIndustryLoadApi} from '../../client/ui-workbench/src/client/industry-load-api.ts'
import {CollaborationService} from '../src/work/collaboration.ts'
import {GroupAgentGrantService} from '../src/work/group-agent-grants.ts'
import {GroupRoutingDecisionService} from '../src/work/group-routing-decisions.ts'
import {GroupRoutingAttemptService} from '../src/work/group-routing-attempts.ts'
import {GroupRoutingOutboxService} from '../src/work/group-routing-outbox.ts'
import {GroupReplyExecutionService,groupReplyContentHash} from '../src/work/group-reply-executions.ts'
import {GroupTaskService} from '../src/work/group-tasks.ts'
import {GroupWorkInputService} from '../src/work/group-work-inputs.ts'
import {groupTaskAdmission,assertGroupTaskAdmission} from '../src/work/team-group-task.ts'
import {groupTaskCreateInput,taskDefinition,type GroupMessage,type GroupRoutingDecision} from '@teloa/contract'
import {groupTaskTitle} from '../src/work/task-title.ts'
import {GroupRunMessageService} from '../src/work/group-run-messages.ts'
import {readRunGroupContext} from '../src/work/task-run-group-context.ts'
import {BusinessSyncService} from '../src/work/business-sync.ts'
import {BusinessWarehouseService} from '../src/work/business-warehouse.ts'
import {readBusinessSourceMappingDefinition} from '@teloa/contract'
import {lockTeamWorkLifecycle,lockTeamUnloadRequest} from '../src/work/team-work-lifecycle.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {createBusinessScopeHandler} from '../../harness-dsh/src/business-scopes.ts'
import {createBusinessScopeApi} from '../../client/ui-workbench/src/client/business-scope-api.ts'
import {fixture as securityFixture,identity as securityIdentity,command as securityCommand,decision as securityDecision} from './security-action-fixture.ts'
import {SecurityActionExecutionService} from '../src/security/action-executions.ts'
import {SecurityActionExecutionDriver} from '../../harness-dsh/src/security-action-execution.ts'
import {persistentSecurityActionTarget} from '../../harness-dsh/tests/fixtures/security-action-conformance.ts'
import {TeamPurgeImpactService} from '../src/work/team-purge-impact.ts'
import {TeamPurgeService} from '../src/work/team-purge.ts'
import {inspectTeamPurgeNativeInventory} from '../../harness-dsh/src/team-purge-native-inventory.ts'
import {createTeamPurgeNativeOperations,type NativeQuiescence} from '../../harness-dsh/src/team-purge-native-preparation.ts'
import {readTeamPurgeNativePreparationSource} from '../src/work/team-purge-native-source.ts'
import {nativeInventoryStore} from '../../harness-dsh/tests/fixtures/native-inventory-store.ts'
import {createTeamPurgeHandler,createTeamPurgeImpactHandler} from '../../harness-dsh/src/team-purge-impact.ts'
import {createTeamPurgeImpactApi} from '../../client/ui-workbench/src/client/team-purge-impact-api.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=> '2026-11-11T00:00:00.000Z'}
const trigger={kind:'schedule' as const,cadence:'daily' as const,weekday:1,time:'09:00',timezone:'Asia/Singapore' as const}
const file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
before(async()=>{
 container=await new PostgreSqlContainer('postgres:17-alpine').start()
 pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)
},{timeout:180000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(withPlan=false,options:{owner?:string;id?:string;scope?:string}={}){
 const owner=options.owner??randomUUID(),market=new MarketContentStore(pool,identity),pack=applicationPackage({skill:false,...(options.id?{packageId:options.id}:{})})
 const scope=options.scope??'unload-work',resources=withPlan?[
  {id:'work',kind:'work-template',title:'核对方法',version:'1.0.0',required:true,source:{kind:'local',path:'work.json'},identity:{namespace:'example.work',name:'check'}},
  {id:'daily',kind:'plan',title:'每日核对',version:'1.0.0',required:true,source:{kind:'local',path:'plan.json'},identity:{namespace:'example.plans',name:'check'}},
  {id:'role',kind:'role',title:'核对岗',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'},identity:{namespace:'example.roles',name:'check'}},
 ]:[]
 const manifest={...pack.manifest,...(options.id?{id:options.id}:{}),purpose:'team',scope,resources:[...pack.manifest.resources,...resources],relations:withPlan?[{kind:'role-work',from:'role',to:'work'},{kind:'role-work',from:'role',to:'daily'}]:[],entrypoints:withPlan?['work']:[]}
 const files=withPlan?[
  file('work.json',{format:'teloa.work-template/v1',id:'work',title:'核对方法',version:'1.0.0',domain:'general',description:'逐项核对',requirements:['资料'],output:'核对结果',skills:[]}),
  file('plan.json',{format:'teloa.plan/v1',version:'1.0.0',title:'每日核对',workTemplate:'work',dataScope:'当天资料',trigger}),
  file('role.json',{format:'teloa.role/v1',kind:'employee',name:'核对岗',duty:'核对资料',dataScope:'已授权资料',executionScope:'只读整理',runtimeConfig:{agentPresetId:'reviewer'}}),
 ]:[]
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'团队卸载验收'},manifestPath:'teloa.json',files:[file('teloa.json',manifest),...pack.files.filter(file=>file.path!=='teloa.json'),...files]})
 const plans=new PlanService(pool,identity,market),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market),plans),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const tasks=new TaskService(pool,identity),transitions=new TaskTransitions(pool,identity)
 const command={requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash}
 const create=(scope=load.scope)=>tasks.create(owner,{requestId:randomUUID(),fields:{title:'普通工作',goal:'核对团队资料',scope}})
 const blocked=async(expected:IndustryLoadUnloadBlocker[])=>{
  const before=await tasks.list(owner,{})
  const {pendingUnload:priorProgress,...beforeLoad}=await loads.get(owner,{loadId:load.id})
  const result=await loads.unload(owner,command)
  assert.equal(result.status,'active');assert.equal(result.pendingUnload?.requestId,command.requestId)
  assert.deepEqual(result.pendingUnload?.blockers,expected)
  const {pendingUnload,...current}=await loads.get(owner,{loadId:load.id})
  assert.deepEqual(current,beforeLoad);assert.deepEqual(pendingUnload,result.pendingUnload)
  assert.deepEqual(await tasks.list(owner,{}),before,'检查卸载不能取消或改写原任务')
  assert.equal((await pool.query('select count(*)::int n from teloa_industry_load_unload_requests where owner_id=$1',[owner])).rows[0].n,0)
 }
 return {owner,market,loads,load,plans,tasks,transitions,command,create,blocked}
}

const employee=(f:Awaited<ReturnType<typeof fixture>>)=>new RoleService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{name:'核对员',kind:'employee',scopes:[f.load.scope],duty:'核对资料',dataScope:'已授权资料',executionScope:'已授权能力',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'reviewer'}}})
const drainError=(error:unknown)=>Reflect.get(error as object,'details')?.reason==='team-draining'

test('外部安全执行等待终态后归档，清除本地安全记录时保留真实外部效果',{timeout:30000},async t=>{
 const s=await securityFixture(pool),f=await fixture(false,{owner:s.principal.ownerId,scope:'SOC'})
 const target=await persistentSecurityActionTarget({token:'archive-test-'+randomUUID()});t.after(()=>target.close())
 await target.configure({mode:'accepted'})
 const approve=async()=>{
  const action=await s.actions.propose(s.principal,{...s.proposal,requestId:randomUUID()})
  const submitted=await s.actions.submit(s.principal,securityCommand(action))
  await s.approvals.decide(s.principal,securityDecision(submitted))
  return securityCommand(await s.actions.get(s.principal,{actionId:action.id}))
 }
 const first=await approve(),second=await approve(),service=new SecurityActionExecutionService(pool,securityIdentity,s.approvals,s.journal)
 const driver=new SecurityActionExecutionDriver(service,[target.adapter()]),signal=AbortSignal.timeout(20000)
 const accepted=await driver.run(s.principal,first,signal);assert.equal(accepted.state,'accepted')
 await target.configure({loseGet:true})
 const observation={requestId:randomUUID(),operationId:accepted.operationId,expectedRevision:accepted.revision}
 await assert.rejects(driver.observe(s.principal,observation,signal),{code:'teloa/dependency-unavailable'})
 assert.equal((await service.get(s.principal,{operationId:accepted.operationId})).state,'effect_unknown')
 await new TaskTransitions(pool,securityIdentity).change(f.owner,{requestId:randomUUID(),taskId:s.task.id,expectedVersion:s.task.version,action:'cancel'})
 await f.blocked([{kind:'security-execution',id:accepted.operationId}])
 await assert.rejects(driver.run(s.principal,second,signal),drainError)
 assert.equal((await s.actions.get(s.principal,{actionId:second.actionId})).state,'approved')
 assert.equal((await service.claim(s.principal,first)).dispatch,false,'原意图回执在待归档时仍可读取')
 assert.equal((await target.snapshot()).requests.filter(row=>row.method==='POST').length,1)
 await target.settle(accepted.operationId,'succeeded')
 const settled=await driver.observe(s.principal,observation,signal);assert.equal(settled.state,'succeeded')
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 await assert.rejects(driver.run(s.principal,second,signal),error=>Reflect.get(error as object,'details')?.reason==='team-archived')
 const facts=await target.snapshot();assert.equal(facts.requests.filter(row=>row.method==='POST').length,1)
 assert.equal(facts.operations[accepted.operationId]?.effectCount,1)
 assert.deepEqual(await driver.observe(s.principal,observation,signal),settled)
 const other=await securityFixture(pool),otherAction=await other.actions.propose(other.principal,other.proposal)
 const native=await nativeInventoryStore(t,'none',true),ports={list:(s:AbortSignal)=>native.store.list({signal:s}),attached:()=>[],retained:async()=>[]}
 const loop=native.ctx.get('agentLoop') as unknown as {withSessionQuiescence:NativeQuiescence}
 const ops=createTeamPurgeNativeOperations(ports,native.store,loop.withSessionQuiescence.bind(loop))
 const impacts=new TeamPurgeImpactService(pool,input=>inspectTeamPurgeNativeInventory(input,ports,signal))
 const scope='SOC',scopes=async()=>(await new BusinessScopeService(pool).list(f.owner)).map(row=>row.scope)
 const purge=new TeamPurgeService(pool,identity,impacts,{prepare:(actor,input,lease,s,evidence)=>ops.prepare({ownerId:actor.ownerId,...input},
  ()=>readTeamPurgeNativePreparationSource(pool,actor,input),lease,s,evidence),purge:ops.purge})
 const inspect=createTeamPurgeImpactHandler(f.owner,scopes,async()=>impacts),confirm=createTeamPurgeHandler(f.owner,scopes,async()=>purge),seal={assertCurrent(){signal.throwIfAborted()}}
 let loseReply=true
 const api=createTeamPurgeImpactApi(async(endpoint,input)=>{
  if(endpoint.endsWith('/impact'))return inspect(input,seal)
  const result=await confirm(endpoint,input,seal,signal)
  if(endpoint.endsWith('/confirm')&&loseReply){loseReply=false;throw Error('回包丢失')}
  return result
 },f.owner)
 const impact=await api.inspect(scope)
 assert.equal(impact.affected.find(row=>row.kind==='security-actions')?.count,2)
 assert.equal(impact.pending.securityActions,0)
 const input={scope,requestId:randomUUID(),archiveRequestId:impact.archiveRequestId,impactHash:impact.impactHash}
 await assert.rejects(api.confirm(input),/回包丢失/)
 const receipt=await api.status(scope)
 assert.equal(receipt?.state,'completed');assert.deepEqual(await api.confirm(input),receipt)
 for(const table of ['teloa_security_actions','teloa_security_approvals','teloa_security_requests','teloa_security_action_observation_requests','teloa_security_action_observation_audit','teloa_security_action_execution_audit','teloa_security_action_executions'])
  assert.equal((await pool.query(`select 1 from ${table} where owner_id=$1`,[f.owner])).rowCount,0,table)
 assert.equal((await pool.query('select 1 from teloa_security_action_execution_receipts where operation_id=$1',[accepted.operationId])).rowCount,0)
 assert.deepEqual(await other.actions.get(other.principal,{actionId:otherAction.id}),otherAction)
 assert.deepEqual(await target.snapshot(),facts,'清除不联系外部系统或改变已有处置')
 await assert.rejects(driver.run(s.principal,first,signal))
 assert.deepEqual(await target.snapshot(),facts,'旧请求不可重新发送')
})

test('业务目录经真实宿主呈现生命周期：归档保留身份和计数，准备新资源不恢复接单状态',async()=>{
 const f=await fixture(),other=await fixture(),task=await f.create()
 const api=createBusinessScopeApi(createBusinessScopeHandler(f.owner,async()=>new BusinessScopeService(pool)))
 const read=async()=>(await api.list()).find(label=>label.scope===f.load.scope)!
 const before=await read();assert.equal(before.workState,undefined);assert.equal(before.tasks,1)
 await f.blocked([{kind:'task',id:task.id}]);assert.deepEqual(await read(),{...before,workState:'draining'})
 assert.equal((await new BusinessScopeService(pool).list(other.owner)).find(label=>label.scope===f.load.scope)?.workState,undefined)
 await f.loads.cancelUnload(f.owner,f.command);assert.deepEqual(await read(),before)
 const command={...f.command,requestId:randomUUID()};await f.loads.unload(f.owner,command)
 await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 await f.loads.unload(f.owner,command)
 assert.deepEqual(await read(),{...before,activeLoads:0,workState:'archived'})
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(f.owner)
 const handle=createIndustryLoadsHandler(f.owner,async()=>f.loads),loadApi=createIndustryLoadApi(async(endpoint,payload)=>{
  try{return await handle(endpoint,payload)}catch(error){throw Object.assign(error as Error,{rejected:true})}
 })
 const install={requestId:randomUUID(),contentId:f.load.contentId,contentHash:f.load.contentHash,
  target:{kind:'existing' as const,spaceId:space.id,expectedVersion:space.version}}
 await assert.rejects(loadApi.create({...install,teamIntent:'create'}),{code:'teloa/version-conflict',details:{reason:'team-load-intent-changed'}})
 assert.equal(loadApi.pending(),undefined)
 const preparation={...install,requestId:randomUUID(),teamIntent:'prepare-archived' as const}
 const result=await loadApi.create(preparation)
 assert.notEqual(result.id,f.load.id);assert.equal(result.scope,f.load.scope)
 assert.deepEqual(await loadApi.create(preparation),result)
 const prepared=await read();assert.equal(prepared.workState,'archived');assert.equal(prepared.activeLoads,1);assert.equal(prepared.tasks,1)
 assert.equal(prepared.scope,before.scope);assert.equal(prepared.title,before.title)
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'unloaded','原加载与历史保持可读')
})

test('后台沿原请求自动归档：在途工作保留、重建后继续、完成回执可供原客户端核对',async()=>{
 const f=await fixture(),task=await f.create(),signal=new AbortController().signal
 let now=identity.now(),raw:string|null=null
 const restarted=()=>new IndustryLoadService(pool,{...identity,now:()=>now},createIndustryLoadSource(f.market),f.plans)
 assert.deepEqual(await restarted().advancePendingUnloads(f.owner,signal),{checked:0,completed:0},'未申请归档不能由后台发起')
 const handler=createIndustryLoadsHandler(f.owner,async()=>f.loads),journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}
 const api=createIndustryLoadApi(handler,undefined,journal)
 assert.equal((await api.unload(f.command)).pendingUnload?.requestId,f.command.requestId)
 assert.deepEqual(await restarted().advancePendingUnloads(f.owner,signal),{checked:0,completed:0})
 now='2026-11-11T00:00:05.000Z'
 assert.deepEqual(await restarted().advancePendingUnloads(f.owner,signal),{checked:1,completed:0})
 assert.deepEqual(await f.tasks.list(f.owner,{}),[task]);assert.ok(raw)
 assert.deepEqual(await restarted().advancePendingUnloads(f.owner,signal),{checked:0,completed:0},'重建仍遵守持久核对间隔')
 await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 now='2026-11-11T00:00:10.000Z'
 assert.deepEqual(await restarted().advancePendingUnloads(f.owner,signal),{checked:1,completed:1})
 assert.equal((await api.get(f.load.id)).status,'unloaded');assert.ok(raw,'只读状态不冒充原请求成功回执')
 const restoredApi=createIndustryLoadApi(handler,undefined,journal)
 assert.equal((await restoredApi.recoverUnload()).status,'unloaded');assert.equal(raw,null)
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_load_unload_requests where owner_id=$1',[f.owner])).rows[0].n,1)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_unload_checks where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.deepEqual(await restarted().advancePendingUnloads(f.owner,signal),{checked:0,completed:0})
})

test('后台核对有界且并发服务实例去重；其他本人不被领取，待办多于批次也不会饥饿',{timeout:90000},async()=>{
 const owner=randomUUID(),signal=new AbortController().signal,items=[]
 for(let index=0;index<17;index++){
  const f=await fixture(false,{owner,id:'batch-'+index,scope:'batch-'+index}),task=await f.create();await f.blocked([{kind:'task',id:task.id}]);items.push(f)
 }
 const other=await fixture(),task=await other.create();await other.blocked([{kind:'task',id:task.id}])
 const f=items[0]!,create=()=>new IndustryLoadService(pool,{...identity,now:()=> '2026-11-11T00:00:05.000Z'},createIndustryLoadSource(f.market),f.plans)
 const results=await Promise.all([create().advancePendingUnloads(owner,signal),create().advancePendingUnloads(owner,signal)])
 assert.ok(results.every(row=>row.checked<=16&&row.completed===0));assert.equal(results.reduce((n,row)=>n+row.checked,0),17)
 assert.deepEqual(await create().advancePendingUnloads(owner,signal),{checked:0,completed:0})
 const checks=(await pool.query('select owner_id,checked_at from teloa_team_work_gates where owner_id=any($1::text[])',[ [owner,other.owner] ])).rows
 assert.equal(checks.filter(row=>row.owner_id===owner&&(row.checked_at as Date).toISOString()==='2026-11-11T00:00:05.000Z').length,17)
 assert.equal((await other.loads.get(other.owner,{loadId:other.load.id})).pendingUnload!.checkedAt,identity.now())
})

test('后台单项提交失败退避并保留待归档，其他团队仍可完成；重建后原请求重试',async()=>{
 const f=await fixture(),other=await fixture(false,{owner:f.owner,id:'other-auto',scope:'other-auto'}),signal=new AbortController().signal
 for(const item of [f,other]){const task=await item.create();await item.blocked([{kind:'task',id:task.id}]);await item.transitions.change(item.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})}
 const broken=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,key){if(key==='query')return async(...args:any[])=>{if(String(args[0]).startsWith("update teloa_industry_loads set status='unloaded'")&&args[1]?.[0]===f.load.id)throw Error('提交前失败');return (client.query as any)(...args)};const value=Reflect.get(client,key);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 let now='2026-11-11T00:00:05.000Z';const errors:unknown[]=[],create=(db=pool)=>new IndustryLoadService(db,{...identity,now:()=>now},createIndustryLoadSource(f.market),f.plans)
 assert.deepEqual(await create(broken).advancePendingUnloads(f.owner,signal,(id,code)=>{errors.push({id,code})}),{checked:2,completed:1})
 assert.deepEqual(errors,[{id:f.load.id,code:'teloa/host-unavailable'}]);assert.ok((await f.loads.get(f.owner,{loadId:f.load.id})).pendingUnload)
 assert.equal((await other.loads.get(f.owner,{loadId:other.load.id})).status,'unloaded')
 assert.deepEqual(await create().advancePendingUnloads(f.owner,signal),{checked:0,completed:0})
 now='2026-11-11T00:00:10.000Z';assert.deepEqual(await create().advancePendingUnloads(f.owner,signal),{checked:1,completed:1})
})

test('领取后取消再发起归档：迟到后台只核对旧请求；停机不继续处理已领取批次',async()=>{
 for(const cancel of [true,false]){
  const f=await fixture(),task=await f.create();await f.blocked([{kind:'task',id:task.id}])
  let entered!:()=>void,release!:()=>void
  const waiting=new Promise<void>(done=>{entered=done}),gate=new Promise<void>(done=>{release=done}),controller=new AbortController()
  const delayed=new Proxy(pool,{get(target,key){if(key==='query')return async(...args:any[])=>{const result=await (target.query as any)(...args);if(String(args[0]).startsWith('with candidates as (')){entered();await gate}return result};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
  const service=new IndustryLoadService(delayed,{...identity,now:()=> '2026-11-11T00:00:05.000Z'},createIndustryLoadSource(f.market),f.plans),checking=service.advancePendingUnloads(f.owner,controller.signal)
  await waiting;let request=f.command
  if(cancel){await f.loads.cancelUnload(f.owner,f.command);request={...f.command,requestId:randomUUID()};await f.loads.unload(f.owner,request)}else controller.abort()
  const outcome=cancel?checking:assert.rejects(checking,{name:'AbortError'})
  release();await outcome
  assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).pendingUnload?.requestId,request.requestId)
  assert.deepEqual(await f.tasks.list(f.owner,{}),[task]);assert.equal((await pool.query('select count(*)::int n from teloa_industry_load_unload_requests where owner_id=$1',[f.owner])).rows[0].n,0)
 }
})

test('后台遇到正在使用的请求或团队锁立即延期，不占住常驻调度等待',{timeout:30000},async()=>{
 for(const target of ['request','team']){
  const f=await fixture(),task=await f.create();await f.blocked([{kind:'task',id:task.id}])
  await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
  const db=await pool.connect(),signal=new AbortController().signal
  let now='2026-11-11T00:00:05.000Z'
  const service=new IndustryLoadService(pool,{...identity,now:()=>now},createIndustryLoadSource(f.market),f.plans)
  try{
   await db.query('begin')
   if(target==='request')await lockTeamUnloadRequest(db,f.owner,f.command.requestId)
   else await lockTeamWorkLifecycle(db,f.owner,f.load.scope)
   assert.deepEqual(await service.advancePendingUnloads(f.owner,signal),{checked:1,completed:0})
   assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
  }finally{await db.query('rollback');db.release()}
  now='2026-11-11T00:00:10.000Z'
  assert.deepEqual(await service.advancePendingUnloads(f.owner,signal),{checked:1,completed:1})
 }
})

function dataFixture(f:Awaited<ReturnType<typeof fixture>>,database=pool){
 const type={format:'teloa.business-object-type/v2',id:'inventory',version:'1.0.0',domain:f.load.scope,title:'盘点记录',unit:'条',lead:'盘点',sourceId:'inventory-source',fields:[{name:'id',label:'编号',type:'text',required:true,from:'id'}]}
 const mapping=readBusinessSourceMappingDefinition({format:'teloa.business-source-mapping/v1',id:'inventory-sync',version:'1.0.0',domain:f.load.scope,title:'盘点同步',objectType:'inventory',source:{kind:'mcp-tool',serverName:'inventory',tool:'list',arguments:{},itemsPath:'$.items[*]'},mapping:[{path:'$.id',field:'id'}],primaryKey:['id'],deletionSemantics:'compare',schedule:{kind:'every',seconds:60},acknowledgeShortInterval:false})
 const record=(definition:unknown)=>({source:{loadId:f.load.id,scope:f.load.scope,localId:(definition as {id:string}).id,version:'1.0.0',contentHash:'a'.repeat(64),fileHash:'b'.repeat(64),definitionHash:'c'.repeat(64),origin:'local'},definition})
 const definitions={forScope:async()=>[{origin:{kind:'market',loadId:f.load.id},scope:f.load.scope,domain:f.load.scope,objectTypes:[record(type)],views:[],actions:[],mappings:[record(mapping)],widgets:[],dashboards:[],sources:new Map()}] as never}
 let fetches=0,fetch=async()=>({items:[{id:'one'}],capturedAt:identity.now()})
 const sync=new BusinessSyncService(database,identity,definitions,new BusinessWarehouseService(database,identity),async()=>({key:'inventory/list',fetch:async()=>{fetches++;return fetch()}})),actor={ownerId:f.owner,scopeIds:[f.load.scope]}
 const run=(trigger:'manual'|'schedule'='manual',signal?:AbortSignal)=>sync.run(actor,{scope:f.load.scope,mappingId:mapping.id,trigger},signal)
 const rows=async()=>(await pool.query('select * from teloa_team_data_work where owner_id=$1 order by started_at,id',[f.owner])).rows
 return {sync,actor,run,rows,fetches:()=>fetches,setFetch:(fn:typeof fetch)=>{fetch=fn}}
}

test('数据同步先登记再跨事务拉取：等待归档阻止新同步，原分页完成后才解除阻塞',async()=>{
 const f=await fixture(),data=dataFixture(f);await data.run()
 let entered!:()=>void,release!:()=>void
 const waiting=new Promise<void>(done=>{entered=done}),gate=new Promise<void>(done=>{release=done})
 data.setFetch(async()=>{entered();await gate;return {items:[{id:'one'}],capturedAt:identity.now()}})
 const running=data.run();await waiting
 try{
  const active=(await data.rows()).filter(row=>row.finished_at===null);assert.equal(active.length,1)
  await f.blocked([{kind:'data-sync',id:active[0].id}])
  assert.equal((await new IndustryLoadService(pool,identity,createIndustryLoadSource(f.market),f.plans).unload(f.owner,f.command)).pendingUnload?.blockers[0]?.id,active[0].id)
  for(const trigger of ['manual','schedule'] as const)await assert.rejects(data.run(trigger),drainError)
  assert.deepEqual(await data.sync.due(f.owner,'2026-11-11T01:00:00.000Z'),[])
  assert.equal(data.fetches(),2,'拒绝和核对都不再次请求来源')
 }finally{release()}
 assert.equal((await running).status,'ok');assert.ok((await data.rows()).every(row=>row.finished_at!==null))
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 await assert.rejects(data.run(),error=>Reflect.get(error as object,'details')?.reason==='team-archived')
 assert.ok((await pool.query('select 1 from teloa_business_object_snapshots where owner_id=$1',[f.owner])).rowCount,'归档不删除已同步记录')
})

test('来源失败或本地取消按真实返回结束同步；收尾持久化失败则保留待核对且不重放来源',async()=>{
 for(const cancelled of [false,true]){
  const f=await fixture(),data=dataFixture(f),controller=new AbortController()
  data.setFetch(async()=>{if(cancelled){controller.abort();controller.signal.throwIfAborted()}throw Error('来源返回失败')})
  if(cancelled)await assert.rejects(data.run('manual',controller.signal))
  else assert.equal((await data.run()).status,'failed')
  assert.ok((await data.rows()).every(row=>row.finished_at!==null));assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 }
 const f=await fixture(),failed=new Proxy(pool,{get(target,key){if(key==='query')return async(...args:any[])=>{if(String(args[0]).startsWith('update teloa_team_data_work'))throw Error('收尾数据库不可用');return (target.query as any)(...args)};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}}),data=dataFixture(f,failed)
 await assert.rejects(data.run(),/收尾数据库不可用/)
 const [active]=await data.rows();assert.equal(active.finished_at,null);await f.blocked([{kind:'data-sync',id:active.id}]);assert.equal(data.fetches(),1)
 const later=new IndustryLoadService(pool,{...identity,now:()=> '2027-11-11T00:00:00.000Z'},createIndustryLoadSource(f.market),f.plans)
 assert.deepEqual((await later.unload(f.owner,f.command)).pendingUnload?.blockers,[{kind:'data-sync',id:active.id}])
})

async function groupFixture(f:Awaited<ReturnType<typeof fixture>>,scope=f.load.scope){
 const role=await employee(f),outbox=new GroupRoutingOutboxService(pool,identity),groups=new CollaborationService(pool,identity,outbox)
 const group=await groups.create(f.owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'归档群工作',scope,announcement:'',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[role.id]}})
 await new GroupAgentGrantService(pool,identity.now).change(f.owner,{requestId:randomUUID(),groupId:group.id,roleId:role.id,expectedGroupVersion:group.version,expectedRoleVersion:role.version,action:'save',canPost:true,canAutoRun:true,resources:[]})
 const decisions=new GroupRoutingDecisionService(pool,identity),attempts=new GroupRoutingAttemptService(pool,identity),replies=new GroupReplyExecutionService(pool,identity)
 const sendInput=(text='请核对这项工作')=>({requestId:randomUUID(),groupId:group.id,expectedVersion:group.version,text})
 const send=(text?:string)=>groups.send(f.owner,sendInput(text))
 const route=async(message:GroupMessage,mode:'none'|'reply'|'work'='none',businessTarget?:{scope:string})=>{
  const decision:GroupRoutingDecision={kind:mode==='none'?'no-candidate':'direct',respond:mode==='none'?[]:[role.id],reactions:[],hops:0,candidateIds:[role.id],truncatedCandidates:false,stopMessageId:null,at:identity.now(),intent:mode==='work'?'work':'reply',assignments:mode==='work'?[{roleId:role.id,instructionRange:{start:0,end:message.text.length},...(businessTarget?{businessTarget}: {})}]:[],workTarget:null}
  return decisions.withTopicLock(f.owner,group.id,message.rootId??message.id,async db=>{const saved=await decisions.record(db,f.owner,{groupId:group.id,messageId:message.id,decision});assert.ok(saved);return outbox.recordRecipients(db,f.owner,{groupId:group.id,messageId:message.id,decision:saved,decisionVersion:1})})
 }
 const settleWake=async(message:GroupMessage)=>{const wake=await outbox.claimWake(f.owner);assert.ok(wake);assert.equal(wake.messageId,message.id);await outbox.settleWake(f.owner,{messageId:message.id,leaseGeneration:wake.leaseGeneration,settled:true})}
 return {role,outbox,groups,group,decisions,attempts,replies,sendInput,send,route,settleWake}
}

test('群消息在路由前阻止归档；等待时拒绝新消息与显式重试，原发送回执可重放',async()=>{
 const f=await fixture(),g=await groupFixture(f),input=g.sendInput(),message=await g.groups.send(f.owner,input)
 await f.blocked([{kind:'group-routing',id:message.id}])
 assert.deepEqual(await g.groups.send(f.owner,input),message)
 await assert.rejects(g.send(),drainError)
 await g.route(message)
 await f.blocked([{kind:'group-routing',id:message.id}])
 await g.settleWake(message)
 await assert.rejects(g.attempts.retry(f.owner,{requestId:randomUUID(),groupId:g.group.id,messageId:message.id,expectedGroupVersion:g.group.version,expectedAttempt:1}),drainError)
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 await assert.rejects(g.send(),error=>Reflect.get(error as object,'details')?.reason==='team-archived')
 assert.equal((await g.groups.list(f.owner,{})).length,1,'原群与历史仍可读')
})

test('单独员工待归档保留原群提及及受理回复，拒绝新增提及和未绑定的派工',async()=>{
 const f=await fixture(),g=await groupFixture(f),lifecycle=new RoleLifecycleService(pool,identity)
 const input={...g.sendInput('@核对岗 请检查'),mentions:[{roleId:g.role.id,expectedVersion:g.role.version}]}
 const message=await g.groups.send(f.owner,input),retire={roleId:g.role.id,expectedVersion:g.role.version,action:'retire',reason:'结束岗位'}
 const pending=await lifecycle.change(f.owner,retire)
 assert.equal(pending.appliedVersion,null);assert.equal(pending.role.state,'active')
 assert.deepEqual(await g.groups.send(f.owner,input),message)
 const stopped={code:'teloa/conflict',details:{reason:'role-retiring'}}
 await assert.rejects(g.groups.send(f.owner,{...input,requestId:randomUUID()}),stopped)
 const other=await g.send('未指定员工的其他群消息')
 await g.decisions.withTopicLock(f.owner,g.group.id,message.id,async db=>{
  assert.deepEqual(await readRoutingCandidates(f.owner,g.group.id,db,pool,other.id),[])
  assert.deepEqual((await readRoutingCandidates(f.owner,g.group.id,db,pool,message.id)).map(row=>row.roleId),[g.role.id])
 })
 await assert.rejects(g.route(other,'reply'),stopped)
 const [item]=await g.route(message,'reply');assert.ok(item)
 assert.equal((await lifecycle.change(f.owner,retire)).appliedVersion,null)
 const claimed=await g.outbox.claim(f.owner,{itemId:item.id,expectedLeaseGeneration:0});assert.ok(claimed)
 const reply=await g.replies.prepare(f.owner,item.id)
 assert.equal(reply.snapshot.role.id,g.role.id);assert.equal(reply.snapshot.role.version,g.role.version)
 await g.replies.stop(f.owner,{requestId:randomUUID(),groupId:g.group.id,replyExecutionId:item.id})
 const final=await lifecycle.change(f.owner,retire)
 assert.equal(final.role.state,'retired');assert.equal(final.role.version,g.role.version+1)
 assert.ok((await g.groups.messages(f.owner,{groupId:g.group.id})).some(row=>row.id===message.id))
})

test('已受理群回复在待归档期间继续，结果发布后的新路由仍阻止提前归档',async()=>{
 const f=await fixture(),g=await groupFixture(f),message=await g.send()
 await f.blocked([{kind:'group-routing',id:message.id}])
 const [item]=await g.route(message,'reply');assert.ok(item);await g.settleWake(message)
 await f.blocked([{kind:'group-dispatch',id:item.id}])
 const claimed=await g.outbox.claim(f.owner,{itemId:item.id,expectedLeaseGeneration:0});assert.ok(claimed)
 const prepared=await g.replies.prepare(f.owner,item.id),sha=groupReplyContentHash([{type:'text',text:message.text}])
 assert.equal(await g.replies.submitting(f.owner,item.id,claimed.leaseGeneration,{nativeInputSha256:sha}),true)
 await g.replies.admitNativeInput(f.owner,item.id,randomUUID(),sha)
 await f.blocked([{kind:'group-dispatch',id:item.id}])
 // 显式合成的原生完成输入，只验证真实PG收尾／发布事务，不代表模型端到端验收。
 await g.replies.observe(f.owner,item.id,{state:'ended',evidence:{turn:0,messageSeq:1,endSeq:3,reason:'completed'},text:'核对完成'})
 await f.blocked([{kind:'group-dispatch',id:item.id}])
 const reply=await g.replies.publish(f.owner,item.id)
 await f.blocked([{kind:'group-routing',id:reply.id}])
 await g.route(reply);await g.settleWake(reply)
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 assert.equal((await g.replies.get(f.owner,prepared.id))?.resultMessageId,reply.id)
})

test('停止或失败的群回复仍等待原生终态；终态核对不恢复执行，也不能改写原证据',async()=>{
 for(const kind of ['withdrawn','configuration_failed'] as const){
  const f=await fixture(),g=await groupFixture(f),message=await g.send(),[item]=await g.route(message,'reply');assert.ok(item);await g.settleWake(message)
  const claimed=await g.outbox.claim(f.owner,{itemId:item.id,expectedLeaseGeneration:0});assert.ok(claimed)
  await g.replies.prepare(f.owner,item.id)
  const sha=groupReplyContentHash([{type:'text',text:'固定原生输入'}]),nativeMessageId=randomUUID()
  await g.replies.submitting(f.owner,item.id,claimed.leaseGeneration,{nativeInputSha256:sha});await g.replies.admitNativeInput(f.owner,item.id,nativeMessageId,sha)
  if(kind==='withdrawn')await g.replies.stop(f.owner,{requestId:randomUUID(),groupId:g.group.id,replyExecutionId:item.id})
  else await g.replies.observe(f.owner,item.id,{state:kind,reason:'teloa/execution-failed'})
  await f.blocked([{kind:'group-dispatch',id:item.id}])
  const later=new GroupReplyExecutionService(pool,{...identity,now:()=> '2026-11-11T00:01:00.000Z'})
  assert.deepEqual((await later.pendingTerminations(f.owner)).map(row=>row.id),[item.id]);assert.deepEqual(await later.pendingTerminations(f.owner),[],'有界核对不会每次重扫同一未知结果')
  // 合成终态证明验证SQL接缝；真实SDK取消/队列删除及冷日志在宿主测试中验证。
  const terminal={kind:'turn-end' as const,nativeMessageId,contentSha256:sha,seq:8,sha256:'a'.repeat(64)}
  await assert.rejects(later.recordTerminal(f.owner,item.id,{...terminal,nativeMessageId:randomUUID()}),{code:'teloa/storage-corrupt'})
  await assert.rejects(later.recordTerminal(randomUUID(),item.id,terminal),{code:'teloa/forbidden'})
  await later.recordTerminal(f.owner,item.id,terminal);await later.recordTerminal(f.owner,item.id,terminal)
  assert.deepEqual(await later.pendingTerminations(f.owner),[])
  await assert.rejects(later.authorize(f.owner,item.id),{code:'teloa/forbidden'})
  await assert.rejects(later.publish(f.owner,item.id),{code:'teloa/storage-corrupt'})
  await assert.rejects(pool.query("update teloa_group_routing_outbox set reply_execution=jsonb_set(reply_execution,'{nativeTerminal,seq}','9') where owner_id=$1 and id=$2",[f.owner,item.id]),/group reply proof is immutable/)
  assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 }
})

test('群回复尚未发送即可停止；进入原生提交后即使租约到期、进程重建仍保留阻塞',async()=>{
 for(const submitted of [false,true]){
  const f=await fixture(),g=await groupFixture(f),message=await g.send(),[item]=await g.route(message,'reply');assert.ok(item);await g.settleWake(message)
  const claimed=await g.outbox.claim(f.owner,{itemId:item.id,expectedLeaseGeneration:0});assert.ok(claimed);await g.replies.prepare(f.owner,item.id)
  if(submitted){const sha='a'.repeat(64);await g.replies.submitting(f.owner,item.id,claimed.leaseGeneration,{nativeInputSha256:sha});await g.replies.admitNativeInput(f.owner,item.id,randomUUID(),sha)}
  await g.replies.stop(f.owner,{requestId:randomUUID(),groupId:g.group.id,replyExecutionId:item.id})
  if(submitted){await f.blocked([{kind:'group-dispatch',id:item.id}]);const restarted=new IndustryLoadService(pool,{...identity,now:()=> '2027-11-11T00:00:00.000Z'},createIndustryLoadSource(f.market),f.plans);assert.deepEqual((await restarted.unload(f.owner,f.command)).pendingUnload?.blockers,[{kind:'group-dispatch',id:item.id}])}
  else assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 }
})

test('原群派工只按持久原请求继续；改目标、借用许可或手工新派工均不能穿过待归档',async()=>{
 const f=await fixture(),g=await groupFixture(f),message=await g.send(),[item]=await g.route(message,'work');assert.ok(item);await g.settleWake(message)
 await f.blocked([{kind:'group-dispatch',id:item.id}])
 const tasks=new GroupTaskService(pool,identity,f.tasks),input=await g.outbox.taskInput(f.owner,{itemId:item.id})
 await assert.rejects(tasks.create(f.owner,{...input,goal:'换个目标'}),{code:'teloa/conflict'})
 const {executionMode,routingAttemptVersion,...manual}=input
 await assert.rejects(tasks.create(f.owner,{...manual,requestId:randomUUID(),trigger:'manual'}),drainError)
 const created=await tasks.create(f.owner,input)
 assert.equal(created.task.scope,f.load.scope);assert.deepEqual(await tasks.create(f.owner,input),created)
 await f.blocked([{kind:'task',id:created.task.id},{kind:'group-dispatch',id:item.id}])
 const db=await pool.connect()
 try{
  await db.query('begin');const permit=await groupTaskAdmission(db,f.owner,groupTaskCreateInput(input));assert.ok(permit)
  const fields=taskDefinition({title:groupTaskTitle(message.text),goal:input.goal,scope:f.load.scope,groupId:g.group.id}),check={requestId:input.requestId,fields,assignee:input.assignee}
  await assertGroupTaskAdmission(permit,db,f.owner,check)
  await assert.rejects(assertGroupTaskAdmission({...permit},db,f.owner,check),{code:'teloa/conflict'})
  await assert.rejects(assertGroupTaskAdmission(permit,db,f.owner,{...check,fields:{...fields,scope:'general'}}),{code:'teloa/conflict'})
  await db.query('rollback');await db.query('begin')
  await assert.rejects(assertGroupTaskAdmission(permit,db,f.owner,check),{code:'teloa/conflict'})
 }finally{await db.query('rollback');db.release()}
})

test('群任务已结束但结果尚未贴回仍阻止归档，贴回与新路由之间没有空档',async()=>{
 const f=await fixture(),g=await groupFixture(f),source=await g.send(),[item]=await g.route(source,'work');assert.ok(item);await g.settleWake(source)
 const task=(await new GroupTaskService(pool,identity,f.tasks).create(f.owner,await g.outbox.taskInput(f.owner,{itemId:item.id}))).task
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:f.owner,sessionId,status:'ready' as const})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],groupContext:(db,owner,current,role)=>readRunGroupContext(db,owner,current,role,undefined,pool)})
 const run=await runs.prepare(f.owner,{requestId:item.requestId,taskId:task.id,expectedTaskVersion:task.version,roleId:g.role.id,expectedRoleVersion:g.role.version,sessionId,expectedLinkVersion:1})
 const claimed=await g.outbox.claim(f.owner,{itemId:item.id,expectedLeaseGeneration:0});assert.ok(claimed)
 await g.outbox.reserveSubmission(f.owner,{itemId:item.id,leaseGeneration:claimed.leaseGeneration,taskId:task.id,runId:run.id})
 await runs.claim(f.owner,{runId:run.id})
 // 显式合成模型结束，以下验收真实持久发布接缝，不宣称模型端到端。
 await runs.record(f.owner,{runId:run.id,sessionId:run.sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:3,reason:'completed'}})
 await g.outbox.settle(f.owner,{itemId:item.id,leaseGeneration:claimed.leaseGeneration,taskId:task.id,runId:run.id,state:'settled',reason:null})
 await pool.query("update teloa_tasks set state='completed' where owner_id=$1 and id=$2",[f.owner,task.id])
 await f.blocked([{kind:'group-dispatch',id:run.id}])
 const publication=new GroupRunMessageService(pool,identity,undefined,undefined,g.outbox)
 await publication.failure(f.owner,{runId:run.id,nativeRequestId:run.nativeRequestId,code:'teloa/dependency-unavailable'})
 await f.blocked([{kind:'group-dispatch',id:run.id}])
 const reply=await publication.post(f.owner,{requestId:randomUUID(),runId:run.id,text:'原任务完成'})
 await f.blocked([{kind:'group-routing',id:reply.id}])
 await g.route(reply);await g.settleWake(reply)
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 await assert.rejects(publication.post(f.owner,{requestId:randomUUID(),runId:run.id,text:'新的迟到发布'}),error=>Reflect.get(error as object,'details')?.reason==='team-archived')
})

test('群工作归档按本人和业务隔离，通用群不能给待归档业务新派工',async()=>{
 const f=await fixture(),g=await groupFixture(f,'general'),source=await g.send(),other=await fixture(),foreign=await groupFixture(other)
 await foreign.send()
 const task=await f.create();await f.blocked([{kind:'task',id:task.id}])
 await assert.rejects(g.route(source,'work',{scope:f.load.scope}),drainError)
 assert.equal((await pool.query('select count(*)::int n from teloa_group_routing_decisions where owner_id=$1 and message_id=$2',[f.owner,source.id])).rows[0].n,0,'跨业务准入失败必须回滚整个决策')
 await g.send('通用范围仍接收工作')
 await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
})

test('已登记的群追加在原任务完成后仍阻止归档；同业务原消息可登记，通用群不能新续办已停止接单的业务',async()=>{
 const f=await fixture(),g=await groupFixture(f),source=await g.send(),task=await f.tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'待追加工作',goal:'核对',scope:f.load.scope,groupId:g.group.id}})
 const inputs=new GroupWorkInputService(pool,identity),request={requestId:randomUUID(),groupId:g.group.id,messageId:source.id,taskId:task.id,expectedTaskVersion:task.version,operation:'continue' as const}
 await g.route(source);await g.settleWake(source)
 await f.blocked([{kind:'task',id:task.id}])
 const db=await pool.connect()
 try{await db.query('begin');assert.equal((await inputs.reserveInTransaction(db,f.owner,request)).state,'reserved');await db.query('commit')}finally{db.release()}
 // 仅置入终态夹具，验证追加账本独立于任务终态；不冒充真实执行完成。
 await pool.query("update teloa_tasks set state='completed' where owner_id=$1 and id=$2",[f.owner,task.id])
 await f.blocked([{kind:'group-input',id:request.requestId}])
 assert.equal((await inputs.continueTask(f.owner,request.requestId)).state,'continued')
 const general=await groupFixture(f,'general'),cross=await general.send()
 const bound=await pool.connect()
 try{
  await bound.query('begin')
  await bound.query('update teloa_tasks set definition=jsonb_set(definition,\'{groupId}\',to_jsonb($3::text)) where owner_id=$1 and id=$2',[f.owner,task.id,general.group.id])
  await assert.rejects(inputs.reserveInTransaction(bound,f.owner,{...request,requestId:randomUUID(),groupId:general.group.id,messageId:cross.id}),drainError)
 }finally{await bound.query('rollback');bound.release()}
})

const nativeInput=():TeamNativeInput=>({sessionId:randomUUID(),messageId:randomUUID(),nativeRequestId:randomUUID(),payloadSha256:'a'.repeat(64),runtimeId:randomUUID()})
const evidence={seq:10,sha256:'b'.repeat(64)}
const assertCurrent=()=>{}
test('原生输入在发布前即阻止卸载，真实终态后收尾；归档不丢失原受理证据',async()=>{
 const f=await fixture(),service=new TeamNativeWorkService(pool,identity),input=nativeInput(),inspect=async()=>({scopes:[f.load.scope],binding:'c'.repeat(64)})
 const receipt=await service.reserve(f.owner,input,inspect,assertCurrent);assert.ok(receipt)
 await f.blocked([{kind:'native-input',id:receipt.id}])
 await assert.rejects(service.reserve(f.owner,nativeInput(),inspect,assertCurrent),drainError)
 await service.published(receipt,evidence)
 const restarted=new TeamNativeWorkService(pool,identity)
 await restarted.checkpoint(f.owner,[input],{required:true},assertCurrent)
 await f.blocked([{kind:'native-input',id:receipt.id}])
 await assert.rejects(restarted.checkpoint(f.owner,[{...input,payloadSha256:'d'.repeat(64)}],{required:true,terminal:evidence},assertCurrent),{code:'teloa/conflict'})
 await restarted.checkpoint(f.owner,[input],{required:true,terminal:{...evidence,seq:20}},assertCurrent)
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 const row=(await pool.query('select * from teloa_team_native_work where id=$1',[receipt.id])).rows[0]
 assert.equal(row.state,'ended');assert.deepEqual(row.accepted_evidence,evidence);assert.equal(row.terminal_evidence.seq,20)
 await assert.rejects(service.reserve(f.owner,nativeInput(),inspect,assertCurrent),error=>Reflect.get(error as object,'details')?.reason==='team-archived')
})

test('发布失败可释放；结果不明、旧进程消失或序列化回执均不能自动解除阻塞',async()=>{
 const f=await fixture(),service=new TeamNativeWorkService(pool,identity),input=nativeInput(),inspect=async()=>({scopes:[f.load.scope],binding:'c'.repeat(64)})
 const receipt=await service.reserve(f.owner,input,inspect,assertCurrent);assert.ok(receipt)
 await assert.rejects(service.published({...receipt},null),{code:'teloa/invalid-input'})
 await assert.rejects(new TeamNativeWorkService(pool,identity).published(receipt,null),{code:'teloa/invalid-input'})
 await service.published(receipt,null)
 const retried=await service.reserve(f.owner,input,inspect,assertCurrent);assert.ok(retried);assert.equal(retried.id,receipt.id)
 await f.blocked([{kind:'native-input',id:receipt.id}])
 await service.published(retried,null)
 await assert.rejects(service.reserve(f.owner,input,inspect,assertCurrent),drainError)
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
})

test('归档只读取本人实际业务的原生输入，多业务受理会阻止相应团队归档',async()=>{
 const f=await fixture(),other=await fixture(),service=new TeamNativeWorkService(pool,identity)
 const independent=await service.reserve(f.owner,nativeInput(),async()=>({scopes:['general'],binding:'c'.repeat(64)}),assertCurrent)
 const foreign=await service.reserve(other.owner,nativeInput(),async()=>({scopes:[f.load.scope],binding:'c'.repeat(64)}),assertCurrent)
 const input=nativeInput(),receipt=await service.reserve(f.owner,input,async()=>({scopes:['general',f.load.scope],binding:'c'.repeat(64)}),assertCurrent);assert.ok(receipt&&independent&&foreign)
 await f.blocked([{kind:'native-input',id:receipt.id}])
 await service.published(receipt,null)
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 assert.deepEqual((await pool.query('select state from teloa_team_native_work where id=any($1::uuid[])',[ [independent.id,foreign.id] ])).rows.map(r=>r.state),['reserved','reserved'])
})

test('已登记的首条原生输入阻止业务切换，确定未发布后允许继续设置',async()=>{
 const f=await fixture(),service=new TeamNativeWorkService(pool,identity),input=nativeInput(),work=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId:input.sessionId,status:'ready',submitted:false}))
 const receipt=await service.reserve(f.owner,input,async()=>({scopes:['general'],binding:'c'.repeat(64)}),assertCurrent);assert.ok(receipt)
 const change={requestId:randomUUID(),sessionId:input.sessionId,scopeId:f.load.scope,roleId:null,expectedVersion:0}
 await assert.rejects(work.setContext(f.owner,change),{code:'teloa/conflict'})
 await service.published(receipt,null)
 assert.equal((await work.setContext(f.owner,change)).scopeId,f.load.scope)
})

test('原生预约和业务切换共用事务锁，不存在先读旧业务再切换后发布的间隙',async()=>{
 const f=await fixture(),service=new TeamNativeWorkService(pool,identity),input=nativeInput(),work=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId:input.sessionId,status:'ready',submitted:false}))
 let entered!:()=>void,release!:()=>void
 const arrived=new Promise<void>(done=>{entered=done}),resume=new Promise<void>(done=>{release=done})
 const reservation=service.reserve(f.owner,input,async()=>{entered();await resume;return {scopes:['general'],binding:'c'.repeat(64)}},assertCurrent)
 await arrived
 const changing=assert.rejects(work.setContext(f.owner,{requestId:randomUUID(),sessionId:input.sessionId,scopeId:f.load.scope,roleId:null,expectedVersion:0}),{code:'teloa/conflict'})
 release();const receipt=await reservation;assert.ok(receipt);await changing
 assert.equal((await pool.query('select count(*)::int n from teloa_conversation_work_contexts where owner_id=$1 and session_id=$2',[f.owner,input.sessionId])).rows[0].n,0)
 await service.published(receipt,null)
})

test('归档先完成时，尚未提交的原生登记回滚，不残留可执行输入',async()=>{
 const f=await fixture(),service=new TeamNativeWorkService(pool,identity)
 let entered!:()=>void,release!:()=>void
 const arrived=new Promise<void>(done=>{entered=done}),resume=new Promise<void>(done=>{release=done})
 const reservation=service.reserve(f.owner,nativeInput(),async()=>{entered();await resume;return {scopes:[f.load.scope],binding:'c'.repeat(64)}},assertCurrent)
 const rejected=assert.rejects(reservation,error=>Reflect.get(error as object,'details')?.reason==='team-archived')
 await arrived
 try{assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')}finally{release()}
 await rejected
 assert.equal((await pool.query('select count(*)::int n from teloa_team_native_work where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('没有 Skill 的普通任务阻止卸载，暂停不等于完成；明确取消后保留历史并可卸载',async()=>{
 const f=await fixture();let task=await f.create()
 for(const action of [undefined,'start','pause'] as const){
  if(action)task=await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action})
  await f.blocked([{kind:'task',id:task.id}])
 }
 await assert.rejects(f.create(),error=>Reflect.get(error as object,'details')?.reason==='team-draining')
 task=await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 await assert.rejects(f.create(),error=>Reflect.get(error as object,'details')?.reason==='team-archived')
 assert.deepEqual(await f.tasks.list(f.owner,{}),[task])
 assert.equal((await f.loads.unload(f.owner,f.command)).id,f.load.id,'已提交请求恢复不重复卸载')
})

test('待核对或被阻塞的普通任务仍须处理，未完成状态不能被当作无在途工作',async()=>{
 const f=await fixture(),task=await f.create()
 // 重建两种由运行服务投影的任务状态，仅用于核对卸载读取；不伪造外部完成证据。
 for(const state of ['waiting','blocked']){
  await pool.query('update teloa_tasks set state=$3 where owner_id=$1 and id=$2',[f.owner,task.id,state])
  await f.blocked([{kind:'task',id:task.id}])
 }
})

test('卸载按真实团队和本人隔离，不阻止其他业务或其他本人的未完成工作',async()=>{
 const f=await fixture(),other=await fixture(),independent=await f.create('general'),foreign=await other.create()
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 assert.deepEqual(await f.tasks.list(f.owner,{}),[independent])
 assert.deepEqual(await other.tasks.list(other.owner,{}),[foreign])
 assert.equal((await other.loads.get(other.owner,{loadId:other.load.id})).status,'active')
})

test('同一业务域采用两个业务包，分别以包内员工身份接单和领取运行',async()=>{
 const first=await fixture(true),second=await fixture(true,{owner:first.owner,id:'second-package'}),owner=first.owner,scope=first.load.scope
 assert.notEqual(first.load.id,second.load.id)
 assert.equal(second.load.scope,scope)
 const roleIds=new Set<string>()
 for(const f of [first,second]){
  const roles=new RoleService(pool,identity),employees=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),{get:async()=>assert.fail('无外部员工')},roles)
  const result=await employees.instantiate(owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:f.load.items.find(item=>item.kind==='role')!.instanceId})
  assert.ok(result.role)
  const role=(await new RoleLifecycleService(pool,identity).change(owner,{roleId:result.role.id,expectedVersion:result.role.version,action:'resume',reason:'已核对职责'})).role
  roleIds.add(role.id);assert.deepEqual(role.scopes,[scope])
  const task=await f.tasks.create(owner,{requestId:randomUUID(),fields:{title:'核对资料',goal:'以对应包的员工执行',scope},assignee:{roleId:role.id,expectedVersion:role.version}})
  const id=randomUUID(),sessionId=randomUUID(),inspect=async()=>({id,sessionId,ownerId:owner,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1})
  const claimed=await runs.claim(owner,{runId:run.id})
  assert.equal(claimed.dispatch,true);assert.equal(claimed.target?.scope,scope);assert.equal(claimed.run.roleId,role.id)
  await assert.rejects(runs.get(randomUUID(),{runId:run.id}),{code:'teloa/forbidden'})
 }
 assert.equal(roleIds.size,2)
 const team=(await new BusinessScopeService(pool).list(owner)).filter(label=>label.scope===scope)
 assert.equal(team.length,1);assert.equal(team[0]?.tasks,2)
})

test('无 Skill 的真实运行从准备到执行均阻止卸载，运行结束后仍须处理原任务',async()=>{
 const f=await fixture(),role=await new RoleService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{name:'核对员',kind:'employee',scopes:[f.load.scope],duty:'核对资料',dataScope:'已授权资料',executionScope:'已授权能力',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'reviewer'}}})
 const task=await f.tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'核对工作',goal:'核对团队资料',scope:f.load.scope},assignee:{roleId:role.id,expectedVersion:role.version}})
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,sessionId,ownerId:f.owner,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect),run=await runs.prepare(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1})
 const fixed={runId:run.id,sessionId,nativeRequestId:run.nativeRequestId}
 await f.blocked([{kind:'task-run',id:run.id}])
 await runs.claim(f.owner,{runId:run.id});await f.blocked([{kind:'task-run',id:run.id}])
 await runs.record(f.owner,{...fixed,evidence:{state:'accepted'}});await f.blocked([{kind:'task-run',id:run.id}])
 await runs.record(f.owner,{...fixed,evidence:{state:'active',turn:0,messageSeq:1}});await f.blocked([{kind:'task-run',id:run.id}])
 const before=await runs.get(f.owner,{runId:run.id})
 assert.equal(before.state,'active');assert.equal(before.inputText,run.inputText)
 await runs.record(f.owner,{...fixed,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'completed'}})
 await f.blocked([{kind:'task',id:task.id}])
 const current=(await f.tasks.list(f.owner,{}))[0]!
 await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:current.version,action:'cancel'})
 const completed=await runs.get(f.owner,{runId:run.id})
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 assert.deepEqual(await runs.get(f.owner,{runId:run.id}),completed,'卸载保留原运行和完成证据')
})

test('卸载清单有界且按稳定任务身份排序，不把截断当作全部已结束',async()=>{
 const f=await fixture(),tasks=[]
 for(let i=0;i<102;i++)tasks.push(await f.create())
 await f.blocked(tasks.map(task=>task.id).sort().slice(0,100).map(id=>({kind:'task' as const,id})))
 assert.equal((await f.tasks.list(f.owner,{})).length,102)
})

test('新格式团队的真实自动化在卸载后保持暂停，不能重新触发；独立计划不受影响',async()=>{
 const f=await fixture(true),roles=new RoleService(pool,identity)
 const instance=await new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),{get:async()=>assert.fail('无外部员工')},roles).instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:f.load.items.find(item=>item.kind==='role')!.instanceId})
 const role=(await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:instance.role!.id,expectedVersion:instance.role!.version,action:'resume',reason:'已核对职责'})).role
 const industryPlans=new IndustryPlanService(pool,identity,new IndustryPlanSource(f.market,f.loads,new IndustryWorkSource(f.market,f.loads)),f.plans)
 const {plan:created}=await industryPlans.create(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:f.load.items.find(item=>item.kind==='plan')!.instanceId,goal:'核对当天资料',delivery:'核对结果',trigger,roleId:role.id,expectedRoleVersion:role.version,notificationPolicy:'attention'})
 const enabled=await f.plans.change(f.owner,{requestId:randomUUID(),planId:created.id,expectedVersion:created.version,action:'enable'})
 await f.loads.unload(f.owner,f.command)
 const paused=(await f.plans.list(f.owner,{}))[0]!
 assert.equal(paused.id,enabled.id);assert.equal(paused.state,'paused')
 await assert.rejects(f.plans.change(f.owner,{requestId:randomUUID(),planId:paused.id,expectedVersion:paused.version,action:'enable'}),{code:'teloa/conflict'})
 assert.deepEqual((await f.plans.list(f.owner,{}))[0],paused)
 const independent=await f.plans.create(f.owner,{requestId:randomUUID(),source:{kind:'manual'},fields:{title:'独立核对',goal:'核对本人资料',scope:'general',dataScope:'获准资料',delivery:'结果',roleId:role.id,expectedRoleVersion:role.version,trigger,notificationPolicy:'attention'}})
 assert.equal((await f.plans.change(f.owner,{requestId:randomUUID(),planId:independent.id,expectedVersion:independent.version,action:'enable'})).state,'active')
})

test('待归档保存尚未派发的会话交办，允许恢复原任务；显式停止才能放弃未派发工作',async t=>{
 const f=await fixture(),role=await employee(f),sessionId=randomUUID()
 const dispatchPool=new Pool({connectionString:container.getConnectionUri(),max:2});t.after(()=>dispatchPool.end())
 const work=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId,status:'ready',submitted:false}),undefined,undefined,dispatchPool)
 const input={requestId:randomUUID(),sessionId,messageId:'original',messageSeq:1,kind:'task' as const,scope:f.load.scope,title:'已受理交办',goal:'继续核对',roleId:role.id,expectedRoleVersion:role.version}
 const accepted=await work.reserve(f.owner,input),stopInput={...input,requestId:randomUUID(),messageId:'stop-original',messageSeq:2}
 await work.reserve(f.owner,stopInput)
 await f.blocked([input.requestId,stopInput.requestId].sort().map(id=>({kind:'conversation-work',id})))
 await assert.rejects(work.reserve(f.owner,{...input,requestId:randomUUID(),messageId:'after-draining',messageSeq:3}),drainError)
 assert.deepEqual(await work.reserve(f.owner,input),accepted)
 const task=await f.tasks.createForConversation(f.owner,{sessionId,requestId:input.requestId,roleId:role.id})
 assert.equal(task.assigneeRoleId,role.id)
 await f.blocked([{kind:'task',id:task.id},{kind:'conversation-work',id:stopInput.requestId}])
 await work.stop(f.owner,{sessionId,requestId:stopInput.requestId})
 await assert.rejects(f.tasks.createForConversation(f.owner,{sessionId,requestId:stopInput.requestId,roleId:role.id}),{code:'teloa/conflict'})
 await f.blocked([{kind:'task',id:task.id}])
 await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 assert.equal((await work.get(f.owner,{sessionId,requestId:stopInput.requestId}))?.stoppedAt!==null,true)
 assert.equal((await f.tasks.list(f.owner,{})).length,1)
})

test('同业务的手建自动化也参与待归档，旧领取可以派发；新的手动与定时领取被拒绝',async()=>{
 const f=await fixture(),role=await employee(f),occurrences=new PlanOccurrenceService(pool,identity)
 const created=await f.plans.create(f.owner,{requestId:randomUUID(),source:{kind:'manual'},fields:{title:'独立核对',goal:'核对团队资料',scope:f.load.scope,dataScope:'获准资料',delivery:'结果',roleId:role.id,expectedRoleVersion:role.version,trigger,notificationPolicy:'attention'}})
 const plan=await f.plans.change(f.owner,{requestId:randomUUID(),planId:created.id,expectedVersion:created.version,action:'enable'})
 const request={planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,now:'2026-11-11T00:30:00.000Z'}
 const claimed=await occurrences.trigger(f.owner,request)
 await f.blocked([{kind:'plan-occurrence',id:claimed.occurrence.id}])
 assert.deepEqual((await occurrences.trigger(f.owner,request)).occurrence,claimed.occurrence)
 await assert.rejects(occurrences.trigger(f.owner,{...request,requestId:randomUUID()}),{code:'teloa/conflict'})
 const input={claimId:claimed.occurrence.id,taskRequestId:claimed.occurrence.taskRequestId,now:'2026-11-11T00:35:00.000Z'}
 const dispatched=await occurrences.dispatchTask(f.owner,input)
 assert.equal(dispatched.task.state,'ready')
 assert.equal((await occurrences.dispatchTask(f.owner,input)).task.id,dispatched.task.id)
 await new TaskTransitions(pool,{...identity,now:()=> '2026-11-11T00:40:00.000Z'}).change(f.owner,{requestId:randomUUID(),taskId:dispatched.task.id,expectedVersion:dispatched.task.version,action:'cancel'})
 await assert.rejects(occurrences.trigger(f.owner,{...request,requestId:randomUUID()}),drainError)
 await assert.rejects(occurrences.claim(f.owner,{planId:plan.id,now:'2026-11-11T01:00:00.000Z'}),drainError)
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 await assert.rejects(occurrences.trigger(f.owner,{...request,requestId:randomUUID()}),error=>Reflect.get(error as object,'details')?.reason==='team-archived')
})

test('跨业务汇报按已确认目标检查待归档，原汇报仍可派发，其他业务交办不受影响',async()=>{
 const f=await fixture(),other=await fixture(false,{owner:f.owner,id:'other-scope-content',scope:'other-work'})
 const role=await employee(f),otherRole=await employee(other),sessionId=randomUUID()
 const work=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId,status:'ready',submitted:false}),undefined,async()=>['general',f.load.scope,other.load.scope])
 const input={requestId:randomUUID(),sessionId,messageId:'report',messageSeq:1,kind:'report' as const,scope:'general',allBusinesses:true,title:'跨业务汇报',goal:'汇报进展',expectedReportTargets:[role,otherRole].map(r=>({roleId:r.id,roleVersion:r.version,name:r.name,scope:r.scopes[0],unavailable:null}))}
 await work.reserve(f.owner,input)
 await f.blocked([{kind:'conversation-work',id:input.requestId}])
 await assert.rejects(work.reserve(f.owner,{...input,requestId:randomUUID(),messageId:'new-report',messageSeq:2}),drainError)
 const task=await f.tasks.createForConversation(f.owner,{sessionId,requestId:input.requestId,roleId:role.id})
 await f.blocked([{kind:'task',id:task.id}])
 await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded','其他业务的未派发汇报不属于本次归档')
 assert.equal((await f.tasks.createForConversation(f.owner,{sessionId,requestId:input.requestId,roleId:otherRole.id})).assigneeRoleId,otherRole.id)
 assert.equal((await other.create()).state,'ready')
})

test('待归档重建服务仍保留同一请求，不能更换请求或并行加载；同业务剩余包继续可用',async()=>{
 const f=await fixture(),other=await fixture(false,{owner:f.owner,id:'other-team-content'}),task=await f.create()
 await f.blocked([{kind:'task',id:task.id}])
 const restarted=new IndustryLoadService(pool,identity,createIndustryLoadSource(f.market),f.plans)
 assert.equal((await restarted.get(f.owner,{loadId:f.load.id})).pendingUnload?.requestId,f.command.requestId)
 await assert.rejects(restarted.unload(f.owner,{...f.command,requestId:randomUUID()}),error=>Reflect.get(error as object,'details')?.reason==='team-unload-pending')
 await assert.rejects(restarted.unload(f.owner,{...f.command,loadId:other.load.id,expectedMappingHash:other.load.mappingHash}),{code:'teloa/conflict'})
 await assert.rejects(restarted.create(f.owner,{requestId:randomUUID(),contentId:other.load.contentId,contentHash:other.load.contentHash,target:{kind:'existing',spaceId:other.load.space.id,expectedVersion:other.load.space.version}}),drainError)
 await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 assert.equal((await restarted.unload(f.owner,f.command)).status,'unloaded')
 assert.equal((await other.loads.get(f.owner,{loadId:other.load.id})).status,'active')
 const syncRecovery=(await pool.query('select scope_id,reason,request_id from teloa_business_sync_recoveries where owner_id=$1',[f.owner])).rows
 assert.deepEqual(syncRecovery,[{scope_id:f.load.scope,reason:'team',request_id:f.command.requestId}])
 assert.equal((await f.create()).state,'ready','仍有生效包时恢复该业务的新交办')
})

test('归档后的资源准备与清理不恢复接收工作，移除通用包不归档个人通用入口',async()=>{
 const f=await fixture();await f.loads.unload(f.owner,f.command)
 const prepared=await fixture(false,{owner:f.owner,id:'prepared-content'}),remaining=await fixture(false,{owner:f.owner,id:'remaining-content'})
 const archived=(error:unknown)=>Reflect.get(error as object,'details')?.reason==='team-archived'
 await assert.rejects(prepared.create(),archived)
 assert.equal((await prepared.loads.unload(f.owner,prepared.command)).status,'unloaded')
 await assert.rejects(remaining.create(),archived)
 assert.equal((await remaining.loads.unload(f.owner,remaining.command)).status,'unloaded')
 await assert.rejects(f.create(),archived)
 assert.equal((await f.loads.unload(f.owner,f.command)).id,f.load.id,'历史卸载回执不因后续清理被改写')
 const general=await fixture(false,{scope:'general'})
 assert.equal((await general.loads.unload(general.owner,general.command)).status,'unloaded')
 assert.equal((await general.create()).state,'ready')
})

function delayed(pattern:RegExp,observeBefore=false){
 let entered!:(pid:number)=>void,release!:()=>void
 const waiting=new Promise<number>(resolve=>{entered=resolve}),released=new Promise<void>(resolve=>{release=resolve})
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,key){if(key==='query')return async(...args:any[])=>{const matches=pattern.test(String(args[0])),pid=Reflect.get(client,'processID') as number;if(matches&&observeBefore)entered(pid);const result=await (client.query as any)(...args);if(matches&&!observeBefore){entered(pid);await released}return result};const value=Reflect.get(client,key);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 return {pool:wrapped,waiting,release}
}
async function waitingOn(pid:number,blocker:number){
 for(let attempt=0;attempt<100;attempt++){
  if((await pool.query('select pg_blocking_pids($1) pids',[pid])).rows[0].pids.includes(blocker))return
  await new Promise(resolve=>setTimeout(resolve,10))
 }
 assert.fail('应观察到待归档在等待新工作受理事务')
}

test('真实并发：群消息先受理就进入阻塞；归档先取得团队锁则新消息不落库',{timeout:30000},async()=>{
 const f=await fixture(),g=await groupFixture(f),sendingGate=delayed(/^insert into teloa_group_messages/)
 const sending=new CollaborationService(sendingGate.pool,identity,g.outbox).send(f.owner,g.sendInput())
 const senderPid=await sendingGate.waiting,observer=delayed(/^select pg_advisory_xact_lock\(/,true)
 const unloading=new IndustryLoadService(observer.pool,identity,createIndustryLoadSource(f.market),f.plans).unload(f.owner,f.command)
 try{await waitingOn(await observer.waiting,senderPid)}finally{sendingGate.release()}
 const message=await sending;assert.deepEqual((await unloading).pendingUnload?.blockers,[{kind:'group-routing',id:message.id}])
 const second=await fixture(),other=await groupFixture(second),archiveGate=delayed(/^insert into teloa_team_work_gates/)
 const archiving=new IndustryLoadService(archiveGate.pool,identity,createIndustryLoadSource(second.market),second.plans).unload(second.owner,second.command)
 await archiveGate.waiting
 try{await assert.rejects(other.send(),error=>Reflect.get(error as object,'details')?.reason==='team-lifecycle-changing')}finally{archiveGate.release()}
 assert.equal((await archiving).status,'unloaded')
 assert.equal((await pool.query('select count(*)::int n from teloa_group_messages where owner_id=$1',[second.owner])).rows[0].n,0)
})

test('真实并发：数据拉取受理与归档互斥，等待拉取不长期占用团队锁',{timeout:30000},async()=>{
 const f=await fixture(),accepting=delayed(/^insert into teloa_team_data_work/),data=dataFixture(f,accepting.pool)
 let releaseFetch!:()=>void;const fetchGate=new Promise<void>(done=>{releaseFetch=done})
 data.setFetch(async()=>{await fetchGate;return {items:[{id:'one'}],capturedAt:identity.now()}})
 const running=data.run(),senderPid=await accepting.waiting,observer=delayed(/^select pg_advisory_xact_lock\(/,true)
 const unloading=new IndustryLoadService(observer.pool,identity,createIndustryLoadSource(f.market),f.plans).unload(f.owner,f.command)
 try{await waitingOn(await observer.waiting,senderPid)}finally{accepting.release()}
 try{
  const result=await unloading,active=(await data.rows()).find(row=>row.finished_at===null)
  assert.ok(active);assert.deepEqual(result.pendingUnload?.blockers,[{kind:'data-sync',id:active.id}])
 }finally{releaseFetch()}
 await running;assert.equal((await f.loads.unload(f.owner,f.command)).status,'unloaded')
 const second=await fixture(),other=dataFixture(second),archivingGate=delayed(/^insert into teloa_team_work_gates/)
 const archiving=new IndustryLoadService(archivingGate.pool,identity,createIndustryLoadSource(second.market),second.plans).unload(second.owner,second.command)
 await archivingGate.waiting
 try{await assert.rejects(other.run(),error=>Reflect.get(error as object,'details')?.reason==='team-lifecycle-changing');assert.equal(other.fetches(),0);assert.deepEqual(await other.rows(),[])}finally{archivingGate.release()}
 assert.equal((await archiving).status,'unloaded')
})

test('群路由阻塞列表有界；已经受理的显式重试保留原尝试，重复请求不增加工作',async()=>{
 const f=await fixture(),g=await groupFixture(f),message=await g.send();await g.route(message);await g.settleWake(message)
 const request={requestId:randomUUID(),groupId:g.group.id,messageId:message.id,expectedGroupVersion:g.group.version,expectedAttempt:1},retried=await g.attempts.retry(f.owner,request)
 await f.blocked([{kind:'group-routing',id:message.id}]);assert.deepEqual(await g.attempts.retry(f.owner,request),retried)
 const many=await fixture(),list=await groupFixture(many),ids:string[]=[]
 for(let i=0;i<103;i++)ids.push((await list.send('待路由 '+i)).id)
 const result=await many.loads.unload(many.owner,many.command)
 assert.equal(result.status,'active');assert.deepEqual(result.pendingUnload?.blockers,ids.sort().slice(0,100).map(id=>({kind:'group-routing',id})))
})

test('真实客户端经宿主取消待归档：保留工作和配置，原请求永久封闭，重建与迟到回执不取消新请求',async()=>{
 const f=await fixture(),task=await f.create();await f.blocked([{kind:'task',id:task.id}])
 const before=await f.loads.get(f.owner,{loadId:f.load.id}),handler=createIndustryLoadsHandler(f.owner,async()=>f.loads)
 let lost=true,cancelRaw:string|null=null
 const journal={read:()=>cancelRaw,write:(s:string)=>{cancelRaw=s},clear:()=>{cancelRaw=null}}
 const call=async(endpoint:string,payload:unknown)=>{const result=await handler(endpoint,payload);if(endpoint==='industry-loads/cancel-unload'&&lost){lost=false;throw Error('已提交后回包丢失')}return result}
 await assert.rejects(createIndustryLoadApi(call,undefined,undefined,undefined,journal).cancelUnload(f.command),/回包丢失/)
 const restarted=new IndustryLoadService(pool,identity,createIndustryLoadSource(f.market),f.plans)
 const api=createIndustryLoadApi(call,undefined,undefined,undefined,journal),receipt=await api.recoverUnloadCancellation()
 assert.equal(cancelRaw,null);assert.equal(receipt.requestId,f.command.requestId)
 assert.deepEqual(await restarted.cancelUnload(f.owner,f.command),receipt)
 const {pendingUnload,...prior}=before
 assert.deepEqual(await restarted.get(f.owner,{loadId:f.load.id}),prior)
 assert.deepEqual(await f.tasks.list(f.owner,{}),[task])
 assert.equal((await f.create()).state,'ready')
 await assert.rejects(restarted.unload(f.owner,f.command),error=>Reflect.get(error as object,'details')?.reason==='team-unload-cancelled')
 const again={...f.command,requestId:randomUUID()},second=await restarted.unload(f.owner,again)
 assert.equal(second.pendingUnload?.requestId,again.requestId)
 assert.deepEqual(await restarted.cancelUnload(f.owner,f.command),receipt)
 assert.equal((await restarted.get(f.owner,{loadId:f.load.id})).pendingUnload?.requestId,again.requestId)
 await assert.rejects(f.create(),drainError)
})

test('取消仅限本人和原固定请求；未等待、已结束、错误映射及更换目标均不产生取消事实',async()=>{
 const f=await fixture(),other=await fixture(),task=await f.create()
 await assert.rejects(f.loads.cancelUnload(f.owner,f.command),{code:'teloa/conflict'})
 await f.blocked([{kind:'task',id:task.id}])
 for(const input of [{...f.command,requestId:randomUUID()},{...f.command,expectedMappingHash:'f'.repeat(64)},{...f.command,loadId:other.load.id},{...f.command,ownerId:other.owner}])await assert.rejects(f.loads.cancelUnload(f.owner,input))
 await assert.rejects(f.loads.cancelUnload(other.owner,f.command),{code:'teloa/forbidden'})
 assert.equal((await pool.query('select count(*)::int n from teloa_team_unload_cancellations where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).pendingUnload?.requestId,f.command.requestId)
 await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 await f.loads.unload(f.owner,f.command)
 await assert.rejects(f.loads.cancelUnload(f.owner,f.command),error=>Reflect.get(error as object,'details')?.reason==='team-unload-finished')
 assert.equal((await pool.query('select count(*)::int n from teloa_team_unload_cancellations where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('取消等待从后续日程恢复，遗漏与事件边界持久保留，原领取可继续且其他业务不推进',async()=>{
 const f=await fixture(),role=await employee(f),occurrences=new PlanOccurrenceService(pool,identity)
 const createPlan=async(scope:string,title:string)=>{const created=await f.plans.create(f.owner,{requestId:randomUUID(),source:{kind:'manual'},fields:{title,goal:'核对资料',scope,dataScope:'获准资料',delivery:'结果',roleId:role.id,expectedRoleVersion:role.version,trigger,notificationPolicy:'attention'}});return f.plans.change(f.owner,{requestId:randomUUID(),planId:created.id,expectedVersion:created.version,action:'enable'})}
 const plan=await createPlan(f.load.scope,'团队计划'),independent=await createPlan('general','个人计划')
 const original={planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,now:'2026-11-11T00:30:00.000Z'},claimed=await occurrences.trigger(f.owner,original)
 const before=await f.plans.list(f.owner,{}),other=(await pool.query('select * from teloa_plan_schedule_state where plan_id=$1',[independent.id])).rows
 await f.loads.unload(f.owner,f.command)
 const sequence=(await pool.query("select nextval('teloa_work_event_sequence') value")).rows[0].value
 const resumed=new IndustryLoadService(pool,{...identity,now:()=> '2026-11-13T00:00:00.000Z'},createIndustryLoadSource(f.market),f.plans)
 await resumed.cancelUnload(f.owner,f.command)
 const boundary=(await pool.query("select * from teloa_plan_recovery_boundaries where owner_id=$1 and reason='team-resume'",[f.owner])).rows
 assert.equal(boundary.length,1);assert.equal(boundary[0].plan_id,plan.id)
 assert.ok(BigInt(boundary[0].event_sequence)>BigInt(sequence),'恢复边界排除此前已接收、尚未领取的事件')
 assert.equal(boundary[0].schedule_from.toISOString(),'2026-11-11T01:00:00.000Z')
 assert.equal(boundary[0].recovered_at.toISOString(),'2026-11-13T00:00:00.000Z')
 assert.deepEqual(await f.plans.list(f.owner,{}),before,'不改计划状态、配置或授权')
 assert.deepEqual((await pool.query('select * from teloa_plan_schedule_state where plan_id=$1',[independent.id])).rows,other)
 assert.equal((await occurrences.claim(f.owner,{planId:plan.id,now:'2026-11-13T00:30:00.000Z'})).occurrence,null)
 assert.equal((await occurrences.trigger(f.owner,original)).occurrence.id,claimed.occurrence.id)
 assert.equal((await occurrences.dispatchTask(f.owner,{claimId:claimed.occurrence.id,taskRequestId:claimed.occurrence.taskRequestId,now:'2026-11-13T00:30:00.000Z'})).task.state,'ready')
 await resumed.cancelUnload(f.owner,f.command)
 assert.equal((await pool.query("select count(*)::int n from teloa_plan_recovery_boundaries where owner_id=$1 and reason='team-resume'",[f.owner])).rows[0].n,1)
 const syncRecoveries=(await pool.query('select scope_id,request_id,resumed_at from teloa_business_sync_recoveries where owner_id=$1',[f.owner])).rows
 assert.deepEqual(syncRecoveries,[{scope_id:f.load.scope,request_id:f.command.requestId,resumed_at:new Date('2026-11-13T00:00:00.000Z')}])
})

test('真实并发：取消先提交封闭迟到卸载，卸载先提交则取消明确失败',{timeout:30000},async()=>{
 const f=await fixture(),task=await f.create();await f.blocked([{kind:'task',id:task.id}])
 await f.transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 const cancelDelay=delayed(/^insert into teloa_team_unload_cancellations/),cancelling=new IndustryLoadService(cancelDelay.pool,identity,createIndustryLoadSource(f.market),f.plans).cancelUnload(f.owner,f.command)
 const pid=await cancelDelay.waiting,observer=delayed(/^select pg_advisory_xact_lock\(/,true)
 const rejected=assert.rejects(new IndustryLoadService(observer.pool,identity,createIndustryLoadSource(f.market),f.plans).unload(f.owner,f.command),error=>Reflect.get(error as object,'details')?.reason==='team-unload-cancelled')
 try{await waitingOn(await observer.waiting,pid)}finally{cancelDelay.release()}
 await cancelling;await rejected
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 const second=await fixture(),archiveDelay=delayed(/^update teloa_industry_loads set status='unloaded'/)
 const archiving=new IndustryLoadService(archiveDelay.pool,identity,createIndustryLoadSource(second.market),second.plans).unload(second.owner,second.command)
 const archivePid=await archiveDelay.waiting,cancelObserver=delayed(/^select pg_advisory_xact_lock\(/,true)
 const failed=assert.rejects(new IndustryLoadService(cancelObserver.pool,identity,createIndustryLoadSource(second.market),second.plans).cancelUnload(second.owner,second.command),error=>Reflect.get(error as object,'details')?.reason==='team-unload-finished')
 try{await waitingOn(await cancelObserver.waiting,archivePid)}finally{archiveDelay.release()}
 assert.equal((await archiving).status,'unloaded');await failed
})

test('取消在提交前失败保留原待归档；归档团队的准备清理取消也不会恢复接单',async()=>{
 const f=await fixture(),task=await f.create();await f.blocked([{kind:'task',id:task.id}])
 const db=await pool.connect()
 try{
  // 仅注入归档前接单状态，以独立核对清理取消的分支；不冒充完整归档恢复流程。
  await db.query('update teloa_team_work_gates set resume_after_unload=false where owner_id=$1',[f.owner])
 }finally{db.release()}
 await f.loads.cancelUnload(f.owner,f.command)
 await assert.rejects(f.create(),error=>Reflect.get(error as object,'details')?.reason==='team-archived')
 assert.deepEqual(await f.tasks.list(f.owner,{}),[task])
 const second=await fixture(),pending=await second.create();await second.blocked([{kind:'task',id:pending.id}])
 const broken=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const client=await target.connect();return new Proxy(client,{get(c,k){if(k==='query')return async(...args:any[])=>{if(String(args[0]).startsWith('delete from teloa_team_work_gates'))throw Error('提交前失败');return (c.query as any)(...args)};const value=Reflect.get(c,k);return typeof value==='function'?value.bind(c):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 await assert.rejects(new IndustryLoadService(broken,identity,createIndustryLoadSource(second.market),second.plans).cancelUnload(second.owner,second.command),/提交前失败/)
 assert.equal((await second.loads.get(second.owner,{loadId:second.load.id})).pendingUnload?.requestId,second.command.requestId)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_unload_cancellations where owner_id=$1',[second.owner])).rows[0].n,0)
 assert.equal((await pool.query('select 1 from teloa_business_sync_recoveries where owner_id=any($1::text[])',[[f.owner,second.owner]])).rowCount,0)
 await second.loads.cancelUnload(second.owner,second.command)
 assert.equal((await second.create()).state,'ready')
})

test('真实并发：先受理任务会进入归档清单，先开始归档则拒绝新任务且不会死锁',{timeout:30000},async()=>{
 const f=await fixture(),delay=delayed(/^insert into teloa_tasks\(/),tasks=new TaskService(delay.pool,identity)
 const creating=tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'并发交办',goal:'核对资料',scope:f.load.scope}})
 const taskPid=await delay.waiting,observer=delayed(/^select pg_advisory_xact_lock\(/,true)
 const archiving=new IndustryLoadService(observer.pool,identity,createIndustryLoadSource(f.market),f.plans).unload(f.owner,f.command)
 try{await waitingOn(await observer.waiting,taskPid)}finally{delay.release()}
 const [task,pending]=await Promise.all([creating,archiving])
 assert.deepEqual(pending.pendingUnload?.blockers,[{kind:'task',id:task.id}])
 const second=await fixture(),archiveDelay=delayed(/^insert into teloa_team_work_gates/)
 const finishing=new IndustryLoadService(archiveDelay.pool,identity,createIndustryLoadSource(second.market),second.plans).unload(second.owner,second.command)
 await archiveDelay.waiting
 try{await assert.rejects(second.create(),error=>Reflect.get(error as object,'details')?.reason==='team-lifecycle-changing')}finally{archiveDelay.release()}
 assert.equal((await finishing).status,'unloaded')
 assert.deepEqual(await second.tasks.list(second.owner,{}),[])
})
