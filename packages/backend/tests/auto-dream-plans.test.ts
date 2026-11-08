import {useLocalContainerRuntime} from './testcontainers-env.ts'
import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Pool,type PoolClient} from './postgres-test-lifecycle.ts'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {RoleService,initializeRoles} from '../src/work/roles.ts'
import {TaskService,initializeTasks} from '../src/work/tasks.ts'
import {RoleLifecycleService,initializeRoleLifecycle} from '../src/work/role-lifecycle.ts'
import {PlanService,initializePlans} from '../src/work/plans.ts'
import {PlanOccurrenceService,initializePlanOccurrences} from '../src/work/plan-occurrences.ts'
import {BusinessSpaceService,initializeBusinessSpaces} from '../src/work/business-spaces.ts'
import {BusinessScopeService,initializeBusinessScopes} from '../src/work/business-scopes.ts'
import {AUTO_DREAM_DEFAULT_TRIGGER,AUTO_DREAM_PLAN_TITLE,ensureAutoDreamPlan,pauseAutoDreamPlan,readAutoDreamSetting} from '../src/work/auto-dream-plans.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {initializeCollaboration} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../src/work/group-agent-grants.ts'
import {workAccess} from '../src/work/work-access.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {insertRoleRun} from './role-work-test-fixture.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeRoleLifecycle(pool);await initializePlans(pool)
 // 标签表在场，未登记范围的判据才真实生效（缺表时 `registered` 整体放行）。
 await initializeBusinessSpaces(pool);await initializeBusinessScopes(pool);await initializePlanOccurrences(pool);await initializeTeloaDatabase(pool)
})
after(async()=>{await pool?.end();await container?.stop()})
const inTransaction=async<T>(run:(client:PoolClient)=>Promise<T>):Promise<T>=>{
 const client=await pool.connect()
 try{await client.query('begin');const value=await run(client);await client.query('commit');return value}
 catch(error){await client.query('rollback');throw error}
 finally{client.release()}
}

const services=()=>{const plans=new PlanService(pool,identity),ports={plans};return {plans,roles:new RoleService(pool,identity,ports),lifecycle:new RoleLifecycleService(pool,identity,ports)}}
const employee=(scopes:string[])=>({name:'调查岗',kind:'employee' as const,scopes,duty:'调查',dataScope:'资料',executionScope:'仅声明',skills:[],knowledge:[],responsibility:testRoleResponsibility})
const command=(roleId:string,expectedVersion:number,action:string)=>({roleId,expectedVersion,action,reason:'本人调整职责安排'})
const systemPlans=async(owner:string)=>(await new PlanService(pool,identity).list(owner,{})).filter(plan=>plan.source.kind==='system-digest')
// 系统小结只在已有工作证据的日期领取，不能用空日冒充可执行周期。
async function seedDailyWork(owner:string,roleId:string,roleVersion:number){
 const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'合成工作来源',goal:'核对合成来源',scope:'general'},assignee:{roleId,expectedVersion:roleVersion}})
 const runId=await insertRoleRun(pool,owner,roleId,task.id)
 await pool.query('update teloa_task_runs set role_version=$2,created_at=$3 where id=$1',[runId,roleVersion,'2029-12-31T10:00:00.000Z'])
}

test('新同事在岗即带一条启用的 Auto Dream 每日小结计划，范围取升序第一个',async()=>{
 const owner=randomUUID(),{roles}=services()
 const role=await roles.create(owner,{requestId:randomUUID(),fields:employee(['general','SOC'])})
 const plans=await systemPlans(owner)
 assert.equal(plans.length,1)
 const plan=plans[0]!
 assert.deepEqual(plan.source,{kind:'system-digest',roleId:role.id})
 assert.equal(plan.state,'active')
 assert.equal(plan.title,'Auto Dream · 每日小结')
 assert.equal(plan.title,AUTO_DREAM_PLAN_TITLE)
 assert.deepEqual(plan.trigger,{kind:'schedule',cadence:'daily',weekday:1,time:'23:30',timezone:'Asia/Singapore'})
 assert.deepEqual(plan.trigger,AUTO_DREAM_DEFAULT_TRIGGER)
 assert.equal(plan.notificationPolicy,'silent')
 assert.equal(plan.scope,'SOC')
 assert.equal(plan.roleId,role.id)
})

test('分身不产生系统计划；零系统计划时设置按默认开启（23:30 新加坡）',async()=>{
 const owner=randomUUID(),{roles}=services()
 assert.deepEqual(await readAutoDreamSetting(pool,owner),{enabled:true,trigger:AUTO_DREAM_DEFAULT_TRIGGER})
 await roles.create(owner,{requestId:randomUUID(),fields:{...employee(['general']),name:'我的分身',kind:'twin'}})
 assert.equal((await systemPlans(owner)).length,0)
 assert.deepEqual(await readAutoDreamSetting(pool,owner),{enabled:true,trigger:AUTO_DREAM_DEFAULT_TRIGGER})
})

test('系统计划随岗位暂停、复岗与退役同步，反复切换仍只有一条',async()=>{
 const owner=randomUUID(),{roles,lifecycle}=services()
 const role=await roles.create(owner,{requestId:randomUUID(),fields:employee(['SOC'])})
 const state=async()=>{const plans=await systemPlans(owner);assert.equal(plans.length,1);return plans[0]!.state}
 assert.equal(await state(),'active')
 await lifecycle.change(owner,command(role.id,1,'pause'));assert.equal(await state(),'paused')
 await lifecycle.change(owner,command(role.id,2,'resume'));assert.equal(await state(),'active')
 await lifecycle.change(owner,command(role.id,3,'pause'));assert.equal(await state(),'paused')
 await lifecycle.change(owner,command(role.id,4,'resume'));assert.equal(await state(),'active')
 await lifecycle.change(owner,command(role.id,5,'retire'));assert.equal(await state(),'paused')
 // 随退役 paused 的计划不算「本人关掉了小结」：在岗同事归零时设置回落成默认开启。
 assert.equal((await readAutoDreamSetting(pool,owner))?.enabled,true)
})

test('Auto Dream 默认开启：某位员工的小结被本人暂停只影响该员工，新同事仍建启用计划，原暂停不被唤醒',async()=>{
 const owner=randomUUID(),{roles,plans}=services()
 const first=await roles.create(owner,{requestId:randomUUID(),fields:employee(['SOC'])})
 const current=(await systemPlans(owner))[0]!
 const paused=await plans.change(owner,{planId:current.id,requestId:randomUUID(),expectedVersion:current.version,action:'pause'})
 assert.deepEqual(await readAutoDreamSetting(pool,owner),{enabled:true,trigger:AUTO_DREAM_DEFAULT_TRIGGER},'不再从暂停的计划推断全局关闭')
 const second=await roles.create(owner,{requestId:randomUUID(),fields:{...employee(['SOC']),name:'核对岗'}})
 const all=await systemPlans(owner)
 assert.equal(all.length,2)
 const kept=all.find(plan=>plan.roleId===first.id)!
 assert.equal(kept.state,'paused');assert.equal(kept.version,paused.version,'不批量唤醒原有暂停计划')
 assert.equal(all.find(plan=>plan.roleId===second.id)?.state,'active')
})

test('新同事沿用最早系统计划的时刻与时区，即使那条已被暂停',async()=>{
 const owner=randomUUID(),{roles,plans}=services()
 await roles.create(owner,{requestId:randomUUID(),fields:employee(['SOC'])})
 const original=(await systemPlans(owner))[0]!
 const trigger={kind:'schedule' as const,cadence:'daily' as const,weekday:1,time:'21:15',timezone:'Asia/Shanghai'}
 const updated=await plans.change(owner,{planId:original.id,requestId:randomUUID(),expectedVersion:original.version,expectedConfigVersion:original.configVersion,action:'update',fields:{title:original.title,goal:original.goal,dataScope:original.dataScope,delivery:original.delivery,trigger,notificationPolicy:original.notificationPolicy,completionPolicy:original.completionPolicy}})
 await plans.change(owner,{planId:updated.id,requestId:randomUUID(),expectedVersion:updated.version,action:'pause'})
 assert.deepEqual(await readAutoDreamSetting(pool,owner),{enabled:true,trigger})
 const second=await roles.create(owner,{requestId:randomUUID(),fields:{...employee(['SOC']),name:'核对岗'}})
 const plan=(await systemPlans(owner)).find(item=>item.roleId===second.id)!
 assert.equal(plan.state,'active');assert.deepEqual(plan.trigger,trigger)
})

test('Auto Dream 时刻更新不授予执行权：职责换版、暂停、移出范围与退役不锁死全局时刻',async()=>{
 const owner=randomUUID(),{roles,plans,lifecycle}=services()
 let role=await roles.create(owner,{requestId:randomUUID(),fields:employee(['SOC','general'])})
 let plan=(await systemPlans(owner))[0]!
 const update=async(time:string)=>{
  const previous=plan
  plan=await plans.change(owner,{planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,action:'update',fields:{title:plan.title,goal:plan.goal,dataScope:plan.dataScope,delivery:plan.delivery,trigger:{...plan.trigger,time},notificationPolicy:plan.notificationPolicy,completionPolicy:plan.completionPolicy}})
  assert.equal(plan.state,previous.state);assert.equal(plan.roleVersion,previous.roleVersion)
  assert.equal(plan.configVersion,previous.configVersion+1);assert.equal(plan.trigger.time,time)
 }
 role=await roles.edit(owner,{roleId:role.id,expectedVersion:role.version,fields:{...employee(['SOC','general']),duty:'更新后的只读核对职责'}})
 assert.notEqual(role.version,plan.roleVersion)
 await update('20:10')
 role=(await lifecycle.change(owner,command(role.id,role.version,'pause'))).role;plan=(await systemPlans(owner))[0]!
 await update('20:20');assert.equal(plan.state,'paused')
 role=await roles.edit(owner,{roleId:role.id,expectedVersion:role.version,fields:employee(['general'])})
 role=(await lifecycle.change(owner,command(role.id,role.version,'resume'))).role;plan=(await systemPlans(owner))[0]!
 await update('20:30');assert.equal(plan.state,'paused')
 await assert.rejects(plans.change(owner,{planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,action:'enable'}),{code:'teloa/forbidden'})
 role=(await lifecycle.change(owner,command(role.id,role.version,'retire'))).role;plan=(await systemPlans(owner))[0]!
 await update('20:40');assert.equal(plan.state,'paused')
 await assert.rejects(plans.change(owner,{planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,action:'enable'}),{code:'teloa/conflict'})
 for(const changed of [{goal:'越界业务任务'},{trigger:{...plan.trigger,cadence:'weekly'}},{completionPolicy:{kind:'manual'}}]){
  await assert.rejects(plans.change(owner,{planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,action:'update',fields:{title:plan.title,goal:plan.goal,dataScope:plan.dataScope,delivery:plan.delivery,trigger:plan.trigger,notificationPolicy:plan.notificationPolicy,completionPolicy:plan.completionPolicy,...changed}}),{code:'teloa/forbidden'})
  assert.deepEqual((await systemPlans(owner))[0],plan)
 }
 const fresh=await roles.create(owner,{requestId:randomUUID(),fields:{...employee(['general']),name:'新在岗核对员'}})
 assert.equal((await systemPlans(owner)).find(row=>row.roleId===fresh.id)?.trigger.time,'20:40')
 assert.equal((await roles.get(owner,role.id))?.state,'retired')
})

test('普通计划时刻更新仍核对冻结岗位版本，不能借系统小结规则绕过',async()=>{
 const owner=randomUUID(),{roles,plans}=services(),role=await roles.create(owner,{requestId:randomUUID(),fields:employee(['general'])})
 const plan=await plans.create(owner,{requestId:randomUUID(),fields:{title:'本人计划',goal:'核对已给资料',scope:'general',dataScope:'本人资料',delivery:'私有核对稿',roleId:role.id,expectedRoleVersion:role.version,trigger:AUTO_DREAM_DEFAULT_TRIGGER,notificationPolicy:'silent'},source:{kind:'manual'}})
 await roles.edit(owner,{roleId:role.id,expectedVersion:role.version,fields:{...employee(['general']),duty:'修订职责'}})
 await assert.rejects(plans.change(owner,{planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,action:'update',fields:{title:plan.title,goal:plan.goal,dataScope:plan.dataScope,delivery:plan.delivery,trigger:{...plan.trigger,time:'20:00'},notificationPolicy:plan.notificationPolicy}}),{code:'teloa/version-conflict'})
 assert.equal((await plans.list(owner,{})).find(row=>row.id===plan.id)?.trigger.time,'23:30')
})

test('本人手动暂停的小结不会因员工复岗重新启用，已有日程和修订号不变',async()=>{
 const owner=randomUUID(),{roles,plans,lifecycle}=services()
 const role=await roles.create(owner,{requestId:randomUUID(),fields:employee(['general'])})
 const original=(await systemPlans(owner))[0]!
 const paused=await plans.change(owner,{planId:original.id,requestId:randomUUID(),expectedVersion:original.version,action:'pause',note:'本人暂时不需要每日小结'})
 await lifecycle.change(owner,command(role.id,role.version,'pause'))
 await lifecycle.change(owner,command(role.id,role.version+1,'resume'))
 const current=(await systemPlans(owner))[0]!
 assert.equal(current.state,'paused');assert.equal(current.version,paused.version)
 assert.deepEqual(current.trigger,paused.trigger)
 const savedRole=await roles.get(owner,role.id);assert.ok(savedRole)
 assert.equal(savedRole.state,'active')
})

test('未接线端口的岗位与生命周期服务照旧工作，不碰系统计划',async()=>{
 const owner=randomUUID()
 const role=await new RoleService(pool,identity).create(owner,{requestId:randomUUID(),fields:employee(['SOC'])})
 assert.equal(role.state,'active')
 assert.equal((await systemPlans(owner)).length,0)
 await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'调查',goal:'核对来源',scope:'SOC'},assignee:{roleId:role.id,expectedVersion:1}})
 // 生命周期服务同样：接线的建出计划，未接线的那个暂停岗位时不动它。
 const wired=randomUUID(),{roles}=services(),other=await roles.create(wired,{requestId:randomUUID(),fields:employee(['SOC'])})
 await new RoleLifecycleService(pool,identity).change(wired,command(other.id,1,'pause'))
 assert.equal((await systemPlans(wired))[0]?.state,'active')
})

test('岗位暂停期间收窄范围，复岗照常成功而小结留在暂停',async()=>{
 const owner=randomUUID(),{roles,lifecycle}=services()
 const role=await roles.create(owner,{requestId:randomUUID(),fields:employee(['SOC','general'])})
 assert.equal((await systemPlans(owner))[0]?.scope,'SOC')
 await lifecycle.change(owner,command(role.id,1,'pause'))
 await roles.edit(owner,{roleId:role.id,expectedVersion:2,fields:employee(['general'])})
 const resumed=await lifecycle.change(owner,command(role.id,3,'resume'))
 assert.equal(resumed.role.state,'active')
 const plans=await systemPlans(owner)
 assert.equal(plans.length,1);assert.equal(plans[0]?.state,'paused');assert.equal(plans[0]?.scope,'SOC')
})

test('退役同事的系统计划不能手工重新启用',async()=>{
 const owner=randomUUID(),{roles,lifecycle,plans}=services()
 const role=await roles.create(owner,{requestId:randomUUID(),fields:employee(['SOC'])})
 await lifecycle.change(owner,command(role.id,1,'retire'))
 const plan=(await systemPlans(owner))[0]!
 assert.equal(plan.state,'paused')
 await assert.rejects(plans.change(owner,{planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,action:'enable'}),{code:'teloa/conflict'})
})

test('唯一同事退役后再招新人，小结仍按默认开启',async()=>{
 const owner=randomUUID(),{roles,lifecycle}=services()
 const first=await roles.create(owner,{requestId:randomUUID(),fields:employee(['SOC'])})
 await lifecycle.change(owner,command(first.id,1,'retire'))
 // 随退役 paused 的那条记的是岗位状态，不是本人的开关意图。
 assert.equal((await readAutoDreamSetting(pool,owner))?.enabled,true)
 const second=await roles.create(owner,{requestId:randomUUID(),fields:{...employee(['SOC']),name:'核对岗'}})
 assert.equal((await systemPlans(owner)).find(plan=>plan.roleId===second.id)?.state,'active')
})

test('未登记的业务范围不拖垮招聘：取升序第一个已登记的范围',async()=>{
 const owner=randomUUID(),{roles}=services()
 const space=await inTransaction(client=>new BusinessSpaceService(pool,identity).ensurePersonalInTransaction(client,owner))
 // 升序第一个未登记、第二个是内置范围：计划落在第二个上。
 const mixed=await roles.create(owner,{requestId:randomUUID(),fields:employee(['AAA-unregistered','SOC'])})
 assert.equal((await systemPlans(owner)).find(plan=>plan.roleId===mixed.id)?.scope,'SOC')
 // 已登记的自定义范围同样算数。
 await BusinessScopeService.ensure(pool,owner,{scope:'AAA-finance',title:'财务风控',kind:'domain',spaceId:space.id})
 const custom=await roles.create(owner,{requestId:randomUUID(),fields:{...employee(['AAA-finance','SOC']),name:'财务岗'}})
 assert.equal((await systemPlans(owner)).find(plan=>plan.roleId===custom.id)?.scope,'AAA-finance')
 // 一个都没登记：岗位照常招聘成功，只是不带小结。
 const none=await roles.create(owner,{requestId:randomUUID(),fields:{...employee(['ZZZ-unknown-a','ZZZ-unknown-b']),name:'待登记岗'}})
 assert.equal(none.state,'active')
 assert.equal((await systemPlans(owner)).find(plan=>plan.roleId===none.id),undefined)
})

test('复岗后系统计划仍能领到日程，同一次岗位版本变化仍挡住人类计划',async()=>{
 const owner=randomUUID(),{roles,lifecycle,plans}=services()
 const role=await roles.create(owner,{requestId:randomUUID(),fields:employee(['general','SOC'])})
 // 人类自建的普通计划与系统计划并排，经历同一次暂停/复岗（岗位版本 1→3）。
 const manual=await plans.create(owner,{requestId:randomUUID(),fields:{title:'每日资料核对',goal:'核对新增资料并形成明确结论。',scope:'SOC',dataScope:'已授权资料。',delivery:'变化与待核对项。',roleId:role.id,expectedRoleVersion:1,trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'},notificationPolicy:'attention'},source:{kind:'manual'}})
 const enabled=await plans.change(owner,{planId:manual.id,requestId:randomUUID(),expectedVersion:manual.version,action:'enable'})
 await lifecycle.change(owner,command(role.id,1,'pause'))
 const resumed=await lifecycle.change(owner,command(role.id,2,'resume'))
 assert.equal(resumed.role.version,3)
 const system=(await systemPlans(owner))[0]!
 assert.equal(system.state,'active');assert.equal(system.roleVersion,1)
 const occurrences=new PlanOccurrenceService(pool,identity),now='2030-01-01T00:00:00.000Z'
 // 系统计划的 role_version 恒为创建时的 1，但它随岗位生命周期走，领取不该被岗位版本挡住。
 await seedDailyWork(owner,role.id,resumed.role.version)
 const claimed=await occurrences.claim(owner,{planId:system.id,now})
 assert.ok(claimed.occurrence);assert.equal(claimed.dispatch,true)
 assert.equal(claimed.occurrence.roleVersion,resumed.role.version)
 const dispatch={claimId:claimed.occurrence.id,taskRequestId:claimed.occurrence.taskRequestId,now}
 const dispatched=await occurrences.dispatchTask(owner,dispatch)
 assert.equal(dispatched.task.assigneeRoleId,role.id)
 assert.equal(dispatched.task.assigneeRoleVersion,resumed.role.version)
 assert.equal((await occurrences.dispatchTask(owner,dispatch)).task.id,dispatched.task.id)
 // 人类计划的判据一字未放宽。
 await assert.rejects(occurrences.claim(owner,{planId:enabled.id,now}),{code:'teloa/version-conflict'})
})

test('系统计划领取后岗位再次变化，旧领取不得改绑新版本派发',async()=>{
 const owner=randomUUID(),{roles,lifecycle}=services()
 const role=await roles.create(owner,{requestId:randomUUID(),fields:employee(['general','SOC'])})
 const plan=(await systemPlans(owner))[0]!,occurrences=new PlanOccurrenceService(pool,identity),now='2030-01-01T00:00:00.000Z'
 await seedDailyWork(owner,role.id,role.version)
 const {occurrence}=await occurrences.claim(owner,{planId:plan.id,now})
 assert.ok(occurrence)
 await lifecycle.change(owner,command(role.id,1,'pause'))
 await lifecycle.change(owner,command(role.id,2,'resume'))
 const beforeTasks=await new TaskService(pool,identity).list(owner,{})
 await assert.rejects(occurrences.dispatchTask(owner,{claimId:occurrence.id,taskRequestId:occurrence.taskRequestId,now}),{code:'teloa/version-conflict'})
 assert.deepEqual(await new TaskService(pool,identity).list(owner,{}),beforeTasks,'旧领取不得创建任务，也不改已有工作来源')
})

test('零业务范围与零计划的直呼路径都返回 undefined，不报错',async()=>{
 const owner=randomUUID(),ports={plans:new PlanService(pool,identity)}
 const role=await new RoleService(pool,identity).create(owner,{requestId:randomUUID(),fields:employee(['SOC'])})
 assert.equal(await inTransaction(client=>ensureAutoDreamPlan(client,ports,owner,{...role,scopes:[]})),undefined)
 assert.equal(await inTransaction(client=>pauseAutoDreamPlan(client,ports,owner,role.id)),undefined)
 assert.equal((await systemPlans(owner)).length,0)
})


test('私有系统小结不能通过普通计划编辑扩大发布到群',async()=>{
 const owner=randomUUID(),{roles,plans}=services();await roles.create(owner,{requestId:randomUUID(),fields:employee(['general'])})
 const plan=(await systemPlans(owner))[0]!
 await assert.rejects(plans.change(owner,{planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,action:'update',fields:{title:plan.title,goal:plan.goal,dataScope:plan.dataScope,delivery:plan.delivery,trigger:plan.trigger,notificationPolicy:plan.notificationPolicy,completionPolicy:plan.completionPolicy,groupId:randomUUID()}}),{code:'teloa/forbidden'})
})

test('系统小结只改时刻也必须通过 automation edit 许可，拒绝时不写新版本',async()=>{
 const owner=randomUUID(),{roles,plans}=services();await roles.create(owner,{requestId:randomUUID(),fields:employee(['general'])})
 const plan=(await systemPlans(owner))[0]!,requests:unknown[]=[]
 let mode:'deny'|'revoke'='deny',checks=0
 workAccess.installPolicy(async request=>{if(request.kind==='capability'&&request.ownerId===owner&&request.capability==='automation'&&request.operation==='edit'){requests.push(request);if(mode==='deny')throw Error('本轮测试拒绝编辑');return {assertCurrent(){if(++checks===3)throw Error('写入后提交前失效')}}}return {assertCurrent(){}}})
 await assert.rejects(plans.change(owner,{planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,action:'update',fields:{title:plan.title,goal:plan.goal,dataScope:plan.dataScope,delivery:plan.delivery,trigger:{...plan.trigger,time:'20:00'},notificationPolicy:plan.notificationPolicy,completionPolicy:plan.completionPolicy}}),{code:'teloa/forbidden'})
 assert.equal(requests.length,1);assert.deepEqual((await systemPlans(owner))[0],plan)
 mode='revoke';const requestId=randomUUID()
 await assert.rejects(plans.change(owner,{planId:plan.id,requestId,expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,action:'update',fields:{title:plan.title,goal:plan.goal,dataScope:plan.dataScope,delivery:plan.delivery,trigger:{...plan.trigger,time:'20:00'},notificationPolicy:plan.notificationPolicy,completionPolicy:plan.completionPolicy}}),{code:'teloa/forbidden'})
 assert.equal(checks,3);assert.deepEqual((await systemPlans(owner))[0],plan)
 assert.equal((await pool.query('select 1 from teloa_plan_changes where owner_id=$1 and request_id=$2',[owner,requestId])).rowCount,0)
})

test('会话提交复核失败时员工、系统小结及交接同笔回滚，已有回执不能绕过复核',async()=>{
 const owner=randomUUID(),plans=new PlanService(pool,identity),ports={plans}
 const deny=async()=>{throw Object.assign(Error('会话业务范围已变化'),{code:'teloa/forbidden'})}
 const blockedRoles=new RoleService(pool,identity,ports,undefined,deny),input={requestId:randomUUID(),fields:employee(['SOC'])}
 await assert.rejects(blockedRoles.create(owner,input),{code:'teloa/forbidden'})
 assert.deepEqual(await blockedRoles.list(owner,{}),[]);assert.deepEqual(await systemPlans(owner),[])
 const roles=new RoleService(pool,identity,ports),role=await roles.create(owner,input),baseline=await systemPlans(owner)
 await assert.rejects(blockedRoles.create(owner,input),{code:'teloa/forbidden'})
 const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'继续保留的工作',goal:'保持原有任务',scope:'SOC'},assignee:{roleId:role.id,expectedVersion:1}})
 const blockedLifecycle=new RoleLifecycleService(pool,identity,ports,undefined,deny)
 for(const action of ['pause','retire']){
  await assert.rejects(blockedLifecycle.change(owner,command(role.id,1,action)),{code:'teloa/forbidden'})
  assert.deepEqual(await roles.get(owner,role.id),role);assert.deepEqual(await systemPlans(owner),baseline)
  assert.equal((await pool.query('select count(*)::int n from teloa_task_handoffs where task_id=$1',[task.id])).rows[0].n,0)
  assert.equal((await pool.query('select count(*)::int n from teloa_role_transitions where role_id=$1',[role.id])).rows[0].n,0)
 }
 const lifecycle=new RoleLifecycleService(pool,identity,ports),pause=command(role.id,1,'pause')
 await lifecycle.change(owner,pause)
 const pausedRole=await roles.get(owner,role.id),pausedPlans=await systemPlans(owner)
 await assert.rejects(blockedLifecycle.change(owner,pause),{code:'teloa/forbidden'})
 await assert.rejects(blockedLifecycle.change(owner,command(role.id,2,'resume')),{code:'teloa/forbidden'})
 assert.deepEqual(await roles.get(owner,role.id),pausedRole);assert.deepEqual(await systemPlans(owner),pausedPlans)
})
