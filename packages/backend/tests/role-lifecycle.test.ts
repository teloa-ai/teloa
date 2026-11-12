import {useLocalContainerRuntime} from './testcontainers-env.ts'
import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Pool} from './postgres-test-lifecycle.ts'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {RoleService} from '../src/work/roles.ts'
import {TaskService} from '../src/work/tasks.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ConversationWorkService} from '../src/work/conversation-work.ts'
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()}
// 改岗位定义与恢复在岗都会在同一笔事务里按新岗位版本续签群授权（`collaboration.ts` 的 `renewRoleGrants`），
// 所以这套用例也要把群协作与群授权两张表建起来——否则岗位写口会因为表不存在整笔回滚。
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)})
after(async()=>{await pool?.end();await container?.stop()})
const fixture=async()=>{const owner=randomUUID(),roles=new RoleService(pool,identity),role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'调查岗',kind:'employee',scopes:['SOC'],duty:'调查',dataScope:'资料',executionScope:'仅声明',skills:[],knowledge:[],responsibility:testRoleResponsibility}});return {owner,role,roles,service:new RoleLifecycleService(pool,identity),tasks:new TaskService(pool,identity)}}
const command=(roleId:string,expectedVersion:number,action:string)=>({roleId,expectedVersion,action,reason:'本人调整职责安排'})
test('在岗与暂停转换有版本回执，旧重试不恢复已退役岗位',async()=>{
 const {owner,role,service}=await fixture()
 // 创建后直接在岗，先暂停一次才能核对恢复的并发去重与版本回执
 await service.change(owner,command(role.id,1,'pause'));const resume=command(role.id,2,'resume')
 const [a,b]=await Promise.all([service.change(owner,resume),service.change(owner,resume)]);assert.deepEqual(a,b);assert.equal(a.role.state,'active');assert.equal(a.appliedVersion,3)
 const paused=await service.change(owner,command(role.id,3,'pause'));assert.equal(paused.role.version,4)
 const retired=await service.change(owner,command(role.id,4,'retire'));assert.equal(retired.role.state,'retired')
 const retry=await service.change(owner,resume);assert.equal(retry.role.state,'retired');assert.equal(retry.appliedVersion,3)
 await assert.rejects(service.change(owner,command(role.id,5,'resume')),{code:'teloa/conflict'})
 await assert.rejects(service.change('other',resume),{code:'teloa/forbidden'})
 await assert.rejects(service.change(owner,{...resume,reason:'另一意图'}),{code:'teloa/version-conflict'})
})
test('个人分身是默认代拟身份，不能暂停或退役',async()=>{
 const owner=randomUUID(),roles=new RoleService(pool,identity),service=new RoleLifecycleService(pool,identity)
 const twin=await roles.create(owner,{requestId:randomUUID(),fields:{name:'我的分身',kind:'twin',scopes:['general'],duty:'代拟',dataScope:'个人工作资料',executionScope:'仅代拟，不执行',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 for(const action of ['pause','retire'])await assert.rejects(service.change(owner,command(twin.id,1,action)),{code:'teloa/conflict'})
 const stored=(await roles.list(owner,{})).find(role=>role.id===twin.id)
 assert.equal(stored?.state,'active');assert.equal(stored?.version,1)
})
test('退役待归档可重启恢复，原任务保持原版本，明确取消后常驻宿主完成原请求',async()=>{
 const {owner,role,roles,tasks}=await fixture()
 let now=Date.now()
 const clock={...identity,now:()=>new Date(now).toISOString()},service=new RoleLifecycleService(pool,clock)
 const request={requestId:randomUUID(),fields:{title:'调查',goal:'核对来源',scope:'SOC'},assignee:{roleId:role.id,expectedVersion:1}}
 const task=await tasks.create(owner,request),retire=command(role.id,1,'retire')
 const pending=await service.change(owner,retire)
 assert.equal(pending.appliedVersion,null);assert.equal(pending.role.state,'active');assert.equal(pending.role.version,1)
 assert.equal(pending.role.retirement?.expectedVersion,1)
 assert.deepEqual(await roles.list(owner,{}),[pending.role])
 assert.deepEqual(await tasks.create(owner,request),task)
 assert.deepEqual(await tasks.list(owner,{}),[task])
 await assert.rejects(tasks.create(owner,{...request,requestId:randomUUID()}),{code:'teloa/conflict',details:{reason:'role-retiring'}})
 await assert.rejects(service.change(owner,{...retire,reason:'不同原意图'}),{code:'teloa/version-conflict'})
 const restarted=new RoleLifecycleService(pool,clock),signal=new AbortController().signal
 const errors:string[]=[]
 now+=6000;await restarted.advancePendingRetirements(owner,signal,(_,code)=>errors.push(code))
 assert.deepEqual(await restarted.change(owner,retire),pending)
 const cancelled=await new TaskTransitions(pool,clock).change(owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 assert.equal(cancelled.state,'cancelled')
 now+=6000;await restarted.advancePendingRetirements(owner,signal,(_,code)=>errors.push(code))
 assert.deepEqual(errors,[])
 const result=await restarted.change(owner,retire)
 assert.equal(result.role.state,'retired');assert.equal(result.appliedVersion,2)
 assert.equal(result.role.retirement,undefined);assert.deepEqual(result.handoffTaskIds,[])
 assert.deepEqual(await tasks.list(owner,{}),[cancelled])
 assert.equal((await pool.query('select 1 from teloa_task_handoffs where from_role_id=$1',[role.id])).rowCount,0)
})
test('归档受理和最终归档分别服从同事务最终授权，失败后原请求可核对',async()=>{
 const {owner,role,roles,service,tasks}=await fixture()
 const task=await tasks.create(owner,{requestId:randomUUID(),fields:{title:'调查',goal:'证据',scope:'SOC'},assignee:{roleId:role.id,expectedVersion:1}})
 const retire=command(role.id,1,'retire'),rejected=new RoleLifecycleService(pool,identity,undefined,undefined,async()=>{throw Error('authorization revoked')})
 await assert.rejects(rejected.change(owner,retire),/authorization revoked/)
 assert.equal((await roles.list(owner,{}))[0]?.retirement,undefined)
 const pending=await service.change(owner,retire)
 await new TaskTransitions(pool,identity).change(owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 await assert.rejects(rejected.change(owner,retire),/authorization revoked/)
 assert.deepEqual(await roles.list(owner,{}),[pending.role])
 assert.equal((await service.change(owner,retire)).role.state,'retired')
})
test('原会话已受理交办可以建任务与领取运行，待归档期间仍可明确停用',async()=>{
 const {owner,role,service,tasks}=await fixture()
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({ownerId:owner,id:conversationId,sessionId,status:'ready'})
 const work=new ConversationWorkService(pool,identity.now,async()=>({...await inspect(),submitted:false}))
 const workRequest={requestId:randomUUID(),sessionId,messageId:'owner-instruction',messageSeq:1,kind:'task',scope:'SOC',title:'原会话交办',goal:'核对来源',roleId:role.id,expectedRoleVersion:1}
 const accepted=await work.reserve(owner,workRequest)
 const retire=command(role.id,1,'retire')
 assert.equal((await service.change(owner,retire)).appliedVersion,null)
 assert.deepEqual(await work.reserve(owner,workRequest),accepted)
 await assert.rejects(work.reserve(owner,{...workRequest,requestId:randomUUID(),messageId:'new-instruction'}),{code:'teloa/conflict',details:{reason:'role-retiring'}})
 const task=await tasks.createForConversation(owner,{sessionId,requestId:accepted.requestId,roleId:role.id})
 const links=new ObjectConversationService(pool,inspect,identity.now)
 await links.change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect)
 const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:1,sessionId,expectedLinkVersion:1},undefined,undefined,undefined,async()=>'retirement-test-preset')
 const lease=await runs.executionAdmission(owner,run.id)
 assert.equal((await runs.claim(owner,{runId:run.id})).dispatch,true)
 const fixed={runId:run.id,sessionId,nativeRequestId:run.nativeRequestId}
 await runs.record(owner,{...fixed,evidence:{state:'accepted'}})
 await runs.record(owner,{...fixed,evidence:{state:'active',turn:0,messageSeq:1}})
 const paused=await service.change(owner,command(role.id,1,'pause'))
 assert.equal(paused.role.state,'paused');assert.equal(paused.appliedVersion,2);assert.equal(paused.role.retirement?.expectedVersion,1)
 assert.throws(()=>lease.assertCurrent())
 assert.equal((await service.change(owner,retire)).appliedVersion,null)
 await runs.record(owner,{...fixed,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'cancelled'}})
 const [current]=await tasks.list(owner,{})
 await new TaskTransitions(pool,identity).change(owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:current!.version,action:'cancel'})
 const final=await service.change(owner,retire)
 assert.equal(final.role.state,'retired');assert.equal(final.appliedVersion,3)
 assert.equal((await runs.get(owner,{runId:run.id})).state,'ended')
})
test('退役前领取的计划仍可派发，停止新手动领取与定时领取',async()=>{
 const {owner,role}=await fixture()
 let now=Date.parse(role.updatedAt)
 const clock={...identity,now:()=>new Date(now).toISOString()}
 const plans=new PlanService(pool,clock),occurrences=new PlanOccurrenceService(pool,clock),service=new RoleLifecycleService(pool,clock)
 const trigger={kind:'schedule',cadence:'daily',weekday:1,time:'01:30',timezone:'UTC'}
 const draft=await plans.create(owner,{requestId:randomUUID(),source:{kind:'manual'},fields:{title:'独立计划',goal:'核对资料',scope:'SOC',dataScope:'获准资料',delivery:'结果',roleId:role.id,expectedRoleVersion:role.version,trigger,notificationPolicy:'attention'}})
 const plan=await plans.change(owner,{requestId:randomUUID(),planId:draft.id,expectedVersion:draft.version,action:'enable'})
 now+=26*60*60*1000
 const request={planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,now:clock.now()}
 const claimed=await occurrences.trigger(owner,request),retire=command(role.id,role.version,'retire')
 assert.equal((await service.change(owner,retire)).appliedVersion,null)
 assert.deepEqual((await occurrences.trigger(owner,request)).occurrence,claimed.occurrence)
 const stop={code:'teloa/conflict',details:{reason:'role-retiring'}}
 await assert.rejects(occurrences.trigger(owner,{...request,requestId:randomUUID()}),stop)
 const dispatch={claimId:claimed.occurrence.id,taskRequestId:claimed.occurrence.taskRequestId,now:request.now}
 const {task}=await occurrences.dispatchTask(owner,dispatch)
 assert.equal(task.assigneeRoleId,role.id)
 await new TaskTransitions(pool,clock).change(owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 await assert.rejects(occurrences.claim(owner,{planId:plan.id,now:request.now}),stop)
 assert.equal((await service.change(owner,retire)).role.state,'retired')
})
test('未知字段、数组动作与无效原因不能改变岗位',async()=>{
 const {owner,role,roles,service}=await fixture()
 for(const change of [{...command(role.id,1,'resume'),action:['resume']},{...command(role.id,1,'resume'),ownerId:'forged'},{...command(role.id,1,'resume'),reason:''}])await assert.rejects(service.change(owner,change),{code:'teloa/invalid-input'})
 assert.equal((await roles.list(owner,{}))[0]?.version,1)
})
test('退役与新交办竞争，先提交的任务进入等待或新交办被拒绝',async()=>{
 const {owner,role,service,tasks}=await fixture()
 const [assigned,retired]=await Promise.allSettled([tasks.create(owner,{requestId:randomUUID(),fields:{title:'竞争交办',goal:'核对',scope:'SOC'},assignee:{roleId:role.id,expectedVersion:1}}),service.change(owner,command(role.id,1,'retire'))])
 assert.equal(retired.status,'fulfilled')
 if(assigned.status==='fulfilled'){
  assert.equal(retired.value.appliedVersion,null)
  assert.deepEqual(await tasks.list(owner,{}),[assigned.value])
 }else{
  assert.equal(retired.value.role.state,'retired')
  assert.equal(assigned.reason.code,'teloa/version-conflict');assert.deepEqual(await tasks.list(owner,{}),[])
 }
})
