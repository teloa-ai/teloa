import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {ReferenceCatalog} from '@teloa/mcp-reference/catalog'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {WorkError,readTeamConfigurationRestorePreview} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {RoleDelegationService} from '../src/work/role-delegations.ts'
import {PlanService,type PersistentPlan} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {ownerAuthority} from './role-work-test-fixture.ts'
import {createConfirmedPlanHandler,createPlanHandler,readPlanResponse} from '../../harness-dsh/src/plans.ts'
import {createPlanApi,latestSavedPlan,readSavedPlan} from '../../client/ui-workbench/src/client/plan-api.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {WorkEventService} from '../src/work/work-events.ts'
import {WorkBudgetService} from '../src/work/work-budget.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'

let pool:Pool,container:StartedPostgreSqlContainer,dir:string
before(async()=>{useLocalContainerRuntime();dir=await mkdtemp(join(tmpdir(),'teloa-plan-restoration-'));container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container);if(dir)await rm(dir,{recursive:true,force:true})})
const trigger={kind:'schedule' as const,cadence:'daily' as const,weekday:1 as const,time:'09:00',timezone:'Asia/Singapore' as const}
const policy={maxGoalRounds:32,maxTokens:2000,maxElapsedMs:600000,maxConcurrent:1,maxRetries:3,stagnationRounds:3,money:null}
async function fixture(long=false,event=false){
 const owner=randomUUID(),actor={ownerId:owner,scopeIds:['SOC']},clock={now:'2030-01-01T00:00:00.000Z'},identity={id:randomUUID,now:()=>clock.now},roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),history=new TeamConfigurationRevisionService(pool),plans=new PlanService(pool,identity,undefined,ownerAuthority)
 const folder=join(dir,owner);await mkdir(folder);await writeFile(join(folder,'note.md'),'原材料')
 const catalog=new ReferenceCatalog(folder,[{id:'note',title:'计划资料',file:'note.md'}]),resources=new ResourceService(pool,catalog,identity),human={...actor,kind:'human' as const},source=(await catalog.list()).references[0]!
 const draft=event?await resources.create(human,{requestId:randomUUID(),title:'计划资料',sourceId:source.id,sourceVersion:source.version,scopeIds:['SOC']}):undefined,resource=draft?await resources.apply(human,{draftId:draft.id,expectedVersion:draft.version}):undefined
 let role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'恢复核对员',kind:'employee',scopes:['SOC'],duty:'核对资料',dataScope:'本人资料',executionScope:'只读',skills:[],knowledge:resource?[resource.id]:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'worker'}}},{state:long?'paused':'active'})
 if(long){const grant=await new RoleToolGrantService(pool,identity.now,async()=>{}).change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[{name:'get_goal',allowed:[{}]}]});role=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:grant.roleVersion,action:'resume',reason:'配置就绪'})).role;await new RoleDelegationService(pool,identity,ownerAuthority).change(owner,{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,expectedVersion:null,action:'save',fields:{scope:'SOC',allowedTools:['get_goal'],knowledgeIds:resource?[resource.id]:[],memoryViewId:null,groupIds:[],safeRecovery:false}})}
 const create=(title='原计划')=>plans.create(owner,{requestId:randomUUID(),fields:{title,goal:'原目标',dataScope:'原资料范围',delivery:'原交付',roleId:role.id,expectedRoleVersion:role.version,scope:'SOC',trigger,notificationPolicy:'attention'},source:{kind:'manual'}})
 let plan=await create()
 const configure=(p:PersistentPlan,maxTokens:number)=>plans.configureWorkConfirmed(owner,{requestId:randomUUID(),planId:p.id,expectedVersion:p.version,expectedConfigVersion:p.configVersion,configuration:{completion:{kind:'manual'},triggers:event?[{kind:'local-event',eventKind:'material-version',sourceId:resource!.id,coalesce:'latest'}]:[{kind:'schedule',schedule:trigger}],budget:{...policy,maxTokens},overlap:'forbid',missed:'coalesce',safeRecovery:false}})
 if(long)plan=await configure(plan,2000)
 const target=(await history.current(actor,{scope:'SOC'})).revision!
 const edited=long?await configure(plan,3000):await plans.change(owner,{requestId:randomUUID(),planId:plan.id,expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,action:'update',fields:{title:'新计划',goal:'新目标',dataScope:'新范围',delivery:'新交付',trigger,notificationPolicy:'failure'}})
 const service=new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,{authorize:async()=>({assertCurrent(){}})})
 const restore=async(version=target.version)=>{const preview=await service.preview(actor,{scope:'SOC',version});assert.deepEqual(preview.blockers,[]);return service.confirm(actor,{requestId:randomUUID(),scope:'SOC',version,previewHash:preview.previewHash})}
 const current=()=>plans.get(owner,{planId:plan.id}),activation=async()=>{const p=await current();return {requestId:randomUUID(),planId:p.id,expectedVersion:p.version,restorationRequestId:p.configurationRestoration!.retirement.requestId}}
 const events=new WorkEventService(pool,identity,{material:async(db,who,id)=>{const [value]=await resources.executionKnowledgeInTransaction(db,{ownerId:who,kind:'human',scopeIds:['SOC']},['SOC'],[id]);return {sourceVersion:value!.sourceVersion,contentSha256:createHash('sha256').update(value!.text).digest('hex')}}})
 const append=async()=>{const db=await pool.connect();try{await db.query('begin');const value=await events.appendSource(db,{kind:'material-version',sourceId:resource!.id});await db.query('commit');return value}catch(error){await db.query('rollback');throw error}finally{db.release()}}
 return {owner,actor,clock,identity,roles,role,lifecycle,history,plans,plan,edited,target,service,restore,current,activation,create,configure,events,append,resources,resource,human}
}

test('配置恢复保留原计划身份，单独确认后启用原定义；旧请求重放不再覆盖后续操作',async()=>{
 const f=await fixture(),before=await f.current(),receipt=await f.restore(),pending=await f.current()
 assert.equal(pending.id,before.id);assert.equal(pending.version,before.version);assert.equal(pending.configVersion,before.configVersion);assert.equal(pending.title,'新计划');assert.equal(pending.configurationRestoration!.configuration!.fields.title,'原计划');assert.equal(pending.triggerRetirement!.reason,'configuration-restore')
 assert.equal((await f.history.current(f.actor,{scope:'SOC'})).matchesCurrent,true);assert.equal(receipt.result.version,f.target.version+2)
 await assert.rejects(f.plans.change(f.owner,{requestId:randomUUID(),planId:pending.id,expectedVersion:pending.version,action:'enable'}),{code:'teloa/conflict'})
 f.clock.now='2030-01-05T00:00:00.000Z';const command=await f.activation(),enabled=await f.plans.activateRestoredConfirmed(f.owner,command)
 assert.equal(enabled.title,'原计划');assert.equal(enabled.state,'active');assert.equal(enabled.version,before.version+1);assert.equal(enabled.configVersion,before.configVersion+1);assert.equal(enabled.configurationRestoration,undefined)
 assert.equal((await f.history.current(f.actor,{scope:'SOC'})).revision!.version,receipt.result.version,'配置意图没有变化，启用不额外生成修订')
 const schedule=(await pool.query('select next_at from teloa_plan_schedule_state where plan_id=$1',[enabled.id])).rows[0];assert.ok(schedule.next_at.toISOString()>f.clock.now)
 const paused=await f.plans.change(f.owner,{requestId:randomUUID(),planId:enabled.id,expectedVersion:enabled.version,action:'pause'});assert.deepEqual(await f.plans.activateRestoredConfirmed(f.owner,command),enabled);assert.deepEqual(await f.current(),paused)
})

test('长期计划恢复只停新触发，重新启用换控制许可且保留累计账户',async()=>{
 const f=await fixture(true),before=await f.current(),account=before.workDefinition!.budgetAccountId
 const original=(await pool.query('select * from teloa_work_budget_accounts where owner_id=$1 and id=$2',[f.owner,account])).rows[0],control=(await pool.query('select * from teloa_work_controls where id=$1',[before.workDefinition!.definitionControlId])).rows[0]
 await f.restore();assert.deepEqual((await pool.query('select * from teloa_work_controls where id=$1',[control.id])).rows[0],control);assert.deepEqual((await pool.query('select * from teloa_work_budget_accounts where id=$1',[account])).rows[0],original)
 const enabled=await f.plans.activateRestoredConfirmed(f.owner,await f.activation());assert.equal(enabled.workDefinition!.budget.maxTokens,2000);assert.equal(enabled.workDefinition!.budgetAccountId,account);assert.notEqual(enabled.workDefinition!.definitionControlId,control.id)
 assert.equal((await pool.query('select state from teloa_work_controls where id=$1',[control.id])).rows[0].state,'ended')
 const after=(await pool.query('select * from teloa_work_budget_accounts where id=$1',[account])).rows[0];for(const k of Object.keys(original).filter(k=>!['version','policy'].includes(k)))assert.deepEqual(after[k],original[k],k)
})

test('恢复后的真实第二轮派发沿用已消费额度账户，不重建预算或重放第一轮任务',async()=>{
 const f=await fixture(true),active=await f.plans.changeConfirmed(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:f.edited.version,action:'enable'}),occurrences=new PlanOccurrenceService(pool,f.identity),budgets=new WorkBudgetService(pool,f.identity),account=active.workDefinition!.budgetAccountId
 const dispatch=async()=>{const claim=(await occurrences.claim(f.owner,{planId:active.id,now:f.clock.now})).occurrence!;assert.ok(claim);return (await occurrences.dispatchTask(f.owner,{claimId:claim.id,taskRequestId:claim.taskRequestId,now:f.clock.now})).task}
 f.clock.now='2030-01-01T01:00:00.000Z';const first=await dispatch(),reservation=await budgets.reserve(f.owner,{budgetAccountId:account,controlGeneration:1,modelRequestId:'first:'+first.id,kind:'team',tokens:100,rounds:1})
 await budgets.settle(f.owner,{reservationId:reservation.id,modelRequestId:reservation.modelRequestId,provider:'test-provider',providerRequestId:'test-request',tokens:80,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
 await new TaskTransitions(pool,f.identity).change(f.owner,{requestId:randomUUID(),taskId:first.id,expectedVersion:first.version,action:'cancel'})
 await f.restore();const enabled=await f.plans.activateRestoredConfirmed(f.owner,await f.activation());assert.equal(enabled.workDefinition!.budgetAccountId,account);assert.equal((await budgets.read(f.owner,{budgetAccountId:account})).usedTokens,80)
 f.clock.now='2030-01-02T01:00:00.000Z';const second=await dispatch();assert.notEqual(second.id,first.id)
 await budgets.reserve(f.owner,{budgetAccountId:account,controlGeneration:1,modelRequestId:'second:'+second.id,kind:'team',tokens:100,rounds:1})
 const usage=await budgets.read(f.owner,{budgetAccountId:account});assert.equal(usage.usedTokens,180);assert.equal(usage.usedRounds,2)
 assert.equal((await pool.query('select count(*)::int n from teloa_plan_occurrences where owner_id=$1',[f.owner])).rows[0].n,2)
 await new TaskTransitions(pool,f.identity).change(f.owner,{requestId:randomUUID(),taskId:second.id,expectedVersion:second.version,action:'cancel'})
 await f.restore(f.target.version-1);const ordinary=await f.plans.activateRestoredConfirmed(f.owner,await f.activation());assert.equal(ordinary.workDefinition,undefined)
 await f.restore();const restored=await f.plans.activateRestoredConfirmed(f.owner,await f.activation());assert.equal(restored.workDefinition!.budgetAccountId,account,'中途恢复为普通日程也不重建累计账户')
 const retained=await budgets.read(f.owner,{budgetAccountId:account});assert.equal(retained.usedTokens,180);assert.equal(retained.usedRounds,2)
})

test('启用恢复配置先等员工锁，不提前占住计划；重复并发只产生一个控制和回执',async()=>{
 const f=await fixture(true);await f.restore();const command=await f.activation(),blocker=await pool.connect(),probe=await pool.connect(),name='plan-restoration-'+randomUUID(),bounded=new Pool({connectionString:container.getConnectionUri(),application_name:name,options:'-c statement_timeout=10000'})
 let promise:Promise<PersistentPlan>|undefined
 try{
  await blocker.query('begin');await blocker.query('select id from teloa_roles where id=$1 for share',[f.role.id])
  promise=new PlanService(bounded,f.identity,undefined,ownerAuthority).activateRestoredConfirmed(f.owner,command);const outcome=promise.then(value=>({value}),error=>({error}))
  let blocked=false;for(let i=0;i<100;i++){blocked=!!(await pool.query("select 1 from pg_stat_activity where application_name=$1 and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0",[name])).rowCount;if(blocked)break;await new Promise(r=>setTimeout(r,20))}assert.equal(blocked,true)
  await probe.query('begin');await probe.query('select id from teloa_plans where id=$1 for update nowait',[f.plan.id]);await probe.query('rollback')
  await blocker.query('commit');const result=await outcome;if('error'in result)throw result.error
  assert.deepEqual(await f.plans.activateRestoredConfirmed(f.owner,command),result.value)
  assert.equal((await pool.query('select count(*)::int n from teloa_plan_changes where owner_id=$1 and request_id=$2',[f.owner,command.requestId])).rows[0].n,1)
 }finally{await blocker.query('rollback');await probe.query('rollback');await promise?.catch(()=>{});blocker.release();probe.release();await bounded.end()}
})

test('真实已准备的日程工作继续使用原输入；恢复配置不会放过未完成任务的再次启用',async()=>{
 const f=await fixture(),active=await f.plans.change(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:f.edited.version,action:'enable'}),occurrences=new PlanOccurrenceService(pool,f.identity)
 f.clock.now='2030-01-01T01:00:00.000Z';const claim=(await occurrences.claim(f.owner,{planId:active.id,now:f.clock.now})).occurrence!;assert.ok(claim)
 const task=(await occurrences.dispatchTask(f.owner,{claimId:claim.id,taskRequestId:claim.taskRequestId,now:f.clock.now})).task,sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,sessionId,ownerId:f.owner,status:'ready'})
 await new ObjectConversationService(pool,inspect,f.identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,f.identity,inspect,{allowedTools:[],planContext:(db,owner,id)=>occurrences.executionContext(db,owner,id)}),run=await runs.prepare(f.owner,{requestId:claim.id,taskId:task.id,expectedTaskVersion:1,roleId:f.role.id,expectedRoleVersion:f.role.version,sessionId,expectedLinkVersion:1})
 await f.restore();assert.equal((await runs.claim(f.owner,{runId:run.id})).run.inputText,run.inputText)
 await assert.rejects(f.plans.activateRestoredConfirmed(f.owner,await f.activation()),{code:'teloa/conflict'});assert.equal((await f.current()).configVersion,active.configVersion)
 await assert.rejects(occurrences.claim(f.owner,{planId:active.id,now:'2030-01-02T01:00:00.000Z'}),{code:'teloa/conflict'})
})

test('配置恢复可移除新增自动化，再恢复同一身份；移除不删除执行和来源',async()=>{
 const f=await fixture(),extra=await f.create('后来新增'),withExtra=(await f.history.current(f.actor,{scope:'SOC'})).revision!
 await f.restore();const detached=await f.plans.get(f.owner,{planId:extra.id});assert.equal(detached.configurationRestoration!.configuration,null)
 await assert.rejects(f.plans.activateRestoredConfirmed(f.owner,{requestId:randomUUID(),planId:extra.id,expectedVersion:extra.version,restorationRequestId:detached.configurationRestoration!.retirement.requestId}),{code:'teloa/conflict'})
 await f.restore(withExtra.version);const restored=await f.plans.get(f.owner,{planId:extra.id});assert.equal(restored.configurationRestoration!.configuration!.planId,extra.id);assert.equal((await pool.query('select count(*)::int n from teloa_plans where owner_id=$1',[f.owner])).rows[0].n,2)
})

for(const kind of ['employee-paused','delegation-paused','wrong-owner','stale-target'] as const)test('当前授权或恢复身份变化拒绝启用：'+kind,async()=>{
 const f=await fixture(true);await f.restore();const command=await f.activation(),before=await f.current()
 if(kind==='employee-paused')await f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'pause',reason:'停用'})
 if(kind==='delegation-paused'){const d=(await pool.query('select * from teloa_role_work_delegations where owner_id=$1',[f.owner])).rows[0];await new RoleDelegationService(pool,f.identity,ownerAuthority).change(f.owner,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,expectedVersion:d.version,action:'pause'})}
 if(kind==='stale-target')command.restorationRequestId=randomUUID()
 await assert.rejects(f.plans.activateRestoredConfirmed(kind==='wrong-owner'?randomUUID():f.owner,command),(e:unknown)=>e instanceof WorkError&&['teloa/forbidden','teloa/version-conflict','teloa/conflict'].includes(e.code))
 assert.equal((await f.current()).configurationRestoration!.retirement.requestId,before.configurationRestoration!.retirement.requestId);assert.equal((await pool.query('select count(*)::int n from teloa_plan_changes where owner_id=$1 and request_id=$2',[f.owner,command.requestId])).rows[0].n,0)
})

test('本人宿主与客户端真实链路保留恢复请求，回包丢失后不重复启用；缓存拒绝旧恢复响应',async()=>{
 const f=await fixture();await f.restore();const handler=createConfirmedPlanHandler(f.owner,async()=>f.plans),read=createPlanHandler(f.owner,async()=>f.plans),journal={value:null as string|null,read(){return this.value},write(v:string){this.value=v},clear(){this.value=null}},before=readSavedPlan(await f.current());let lost=true
 const call=async(endpoint:string,payload:unknown)=>{const value=await (endpoint.endsWith('-confirmed')?handler:read)(endpoint,payload);if(endpoint==='plans/activate-restored-confirmed'&&lost){lost=false;throw Error('response lost')}return value}
 const api=createPlanApi(call,journal,randomUUID)
 await assert.rejects(api.activateRestored(before));assert.ok(journal.value);const recovered=await createPlanApi(call,journal,randomUUID).recover();assert.ok('state'in recovered&&recovered.state==='active');assert.equal(journal.value,null)
 await f.restore((await f.history.current(f.actor,{scope:'SOC'})).revision!.version-1);const newer=readSavedPlan(await f.current());await f.restore();const newest=readSavedPlan(await f.current());assert.equal(newest.version,newer.version);assert.equal(latestSavedPlan(newest,newer),newest)
})

test('真实资料事件恢复后保留原件和旧队列，新定义不重放旧事件；资料撤回拒绝启用',async()=>{
 const f=await fixture(true,true),active=await f.plans.changeConfirmed(f.owner,{requestId:randomUUID(),planId:f.plan.id,expectedVersion:f.edited.version,action:'enable'}),event=await f.append()
 assert.equal((await f.events.pending(f.owner)).length,1)
 await f.restore();const queued=(await pool.query('select * from teloa_plan_work_events where owner_id=$1',[f.owner])).rows
 assert.deepEqual(await f.events.pending(f.owner),[])
 const enabled=await f.plans.activateRestoredConfirmed(f.owner,await f.activation())
 assert.deepEqual((await pool.query('select * from teloa_plan_work_events where owner_id=$1',[f.owner])).rows,queued)
 assert.deepEqual(await f.events.pending(f.owner),[]);await assert.rejects(f.events.claim(f.owner,{planId:enabled.id,definitionVersion:enabled.configVersion,eventId:event.id,controlGeneration:1}),{code:'teloa/forbidden'})
 assert.equal((await pool.query('select count(*)::int n from teloa_plan_occurrences where owner_id=$1',[f.owner])).rows[0].n,0)
 const g=await fixture(true,true);await g.restore();await g.resources.withdraw(g.human,{resourceId:g.resource!.id,expectedVersion:g.resource!.version})
 await assert.rejects(g.plans.activateRestoredConfirmed(g.owner,await g.activation()),(e:unknown)=>e instanceof WorkError&&['teloa/forbidden','teloa/source-unavailable'].includes(e.code));assert.equal((await g.current()).configVersion,g.edited.configVersion)
 assert.equal(active.id,enabled.id)
})

test('恢复并发确认去重，预览后状态变化失效；已保存的旧恢复请求不覆盖后来的采用',async()=>{
 const f=await fixture(),preview=await f.service.preview(f.actor,{scope:'SOC',version:f.target.version}),command={requestId:randomUUID(),scope:'SOC',version:f.target.version,previewHash:preview.previewHash}
 const [a,b]=await Promise.all([f.service.confirm(f.actor,command),f.service.confirm(f.actor,command)]);assert.deepEqual(a,b)
 const baseline=await f.restore(f.target.version+1),current=await f.current();assert.deepEqual(await f.service.confirm(f.actor,command),a);assert.deepEqual(await f.current(),current)
 assert.equal((await f.history.current(f.actor,{scope:'SOC'})).revision!.hash,baseline.result.hash)
 const g=await fixture(),stale=await g.service.preview(g.actor,{scope:'SOC',version:g.target.version});await g.plans.change(g.owner,{requestId:randomUUID(),planId:g.plan.id,expectedVersion:g.edited.version,action:'enable'})
 await assert.rejects(g.service.confirm(g.actor,{requestId:randomUUID(),scope:'SOC',version:g.target.version,previewHash:stale.previewHash}),{code:'teloa/version-conflict'});assert.equal((await g.current()).configurationRestoration,undefined)
})

test('恢复准备不能遗漏自动化，跨计划恢复内容和损坏摘要在宿主、页面与数据库边界均拒绝',async()=>{
 const f=await fixture(),preview=await f.service.preview(f.actor,{scope:'SOC',version:f.target.version}),{automationConfiguration,...missing}=preview
 assert.throws(()=>readTeamConfigurationRestorePreview(missing),{code:'teloa/invalid-input'})
 for(const patch of [{plans:[]},{plans:[{...automationConfiguration!.plans[0],action:'detach'}]},{plans:[automationConfiguration!.plans[0],automationConfiguration!.plans[0]]}])assert.throws(()=>readTeamConfigurationRestorePreview({...preview,automationConfiguration:{...automationConfiguration,...patch}}),{code:'teloa/invalid-input'})
 await f.restore();const pending=await f.current(),wrong=structuredClone(pending);wrong.configurationRestoration!.configuration!.planId=randomUUID()
 assert.throws(()=>readSavedPlan(wrong));assert.throws(()=>readPlanResponse(wrong,f.owner),{code:'teloa/invalid-host-response'})
 await pool.query("update teloa_plans set configuration_restoration=jsonb_set(configuration_restoration,'{configuration,fields,title}','\"modified\"') where owner_id=$1 and id=$2",[f.owner,pending.id])
 await assert.rejects(f.current(),{code:'teloa/storage-corrupt'});assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:f.target.version}),f.target)
})

test('批量恢复逐计划核对编辑能力，后项写入后撤销前项权限整批回滚',async()=>{
 const {workAccess}=await import('../src/work/work-access.ts'),f=await fixture(),extra=await f.create('待移出计划'),preview=await f.service.preview(f.actor,{scope:'SOC',version:f.target.version}),before=await f.plans.list(f.owner,{}),seen=new Set<string>();let valid=true,writes=0
 workAccess.installPolicy(async request=>{if(request.kind==='capability'&&request.ownerId===f.owner&&request.capability==='automation'&&request.operation==='edit'){assert.ok(request.objectId);seen.add(request.objectId);return {assertCurrent(){if(request.objectId===f.plan.id&&!valid)throw new WorkError('teloa/forbidden','plan permission revoked')}}}return {assertCurrent(){}}})
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args);if(String(args[0]).startsWith('update teloa_plans set trigger_retirement')&&++writes===2)valid=false;return result};const v=Reflect.get(db,key);return typeof v==='function'?v.bind(db):v}})};const v=Reflect.get(target,key);return typeof v==='function'?v.bind(target):v}})
 const restore=new TeamConfigurationRestoreService(wrapped,f.identity,f.roles,f.lifecycle,{authorize:async()=>({assertCurrent(){}})})
 await assert.rejects(restore.confirm(f.actor,{requestId:randomUUID(),scope:'SOC',version:f.target.version,previewHash:preview.previewHash}),{code:'teloa/forbidden'})
 assert.equal(writes,2);assert.deepEqual([...seen].sort(),[f.plan.id,extra.id].sort());assert.deepEqual(await f.plans.list(f.owner,{}),before)
})

for(const phase of ['restore','activate'] as const)for(const failure of ['receipt','authorization'] as const)test('写入后故障原子回滚：'+phase+'/'+failure,async()=>{
 const f=await fixture(true);if(phase==='activate')await f.restore()
 const before=await f.current(),snapshot=async()=>({plans:(await pool.query('select * from teloa_plans where owner_id=$1 order by id',[f.owner])).rows,controls:(await pool.query('select * from teloa_work_controls where owner_id=$1 order by id',[f.owner])).rows,accounts:(await pool.query('select * from teloa_work_budget_accounts where owner_id=$1 order by id',[f.owner])).rows,bindings:(await pool.query('select * from teloa_work_plan_bindings where owner_id=$1 order by config_version',[f.owner])).rows,history:await f.history.current(f.actor,{scope:'SOC'})}),original=await snapshot();let valid=true,reached=false
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,property){if(property==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args);if(String(args[0]).startsWith(phase==='restore'?'insert into teloa_team_configuration_restores':'insert into teloa_plan_changes')){reached=true;if(failure==='authorization')valid=false;else throw Error('injected failure')}return result};const value=Reflect.get(db,property);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}}),authority={authorize:async()=>({assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','confirmation revoked')}})}
 if(phase==='restore'){const preview=await f.service.preview(f.actor,{scope:'SOC',version:f.target.version}),service=new TeamConfigurationRestoreService(wrapped,f.identity,f.roles,f.lifecycle,authority);await assert.rejects(service.confirm(f.actor,{requestId:randomUUID(),scope:'SOC',version:f.target.version,previewHash:preview.previewHash}),/injected failure|confirmation revoked/)}
 else await assert.rejects(new PlanService(wrapped,f.identity,undefined,authority).activateRestoredConfirmed(f.owner,await f.activation()),/injected failure|confirmation revoked/)
 assert.equal(reached,true);assert.deepEqual(await snapshot(),original);assert.deepEqual(await f.current(),before)
})
