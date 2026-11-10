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
import {createIndustryLoadApi} from '../../client/ui-workbench/src/client/industry-load-api.ts'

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
