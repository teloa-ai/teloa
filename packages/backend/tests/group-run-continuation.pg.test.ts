import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import * as api from '../src/index.ts'
import {groupWorkContinuationRunRequestId,type DigitalRole,type RoleDefinition} from '@teloa/contract'
import {readRunGroupContext} from '../src/work/task-run-group-context.ts'
import {readStoredTask} from '../src/work/tasks.ts'
import {createTaskRunHandler} from '../../harness-dsh/src/task-runs.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()}
const unavailable=async():Promise<never>=>{throw Error('续办不得创建新会话或读取新版配置')}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await api.initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const definition=(role:DigitalRole):RoleDefinition=>{const {id,ownerId,version,state,createdAt,updatedAt,...fields}=role;return fields}

async function fixture(){
 const owner=randomUUID(),roles=new api.RoleService(pool,identity),groups=new api.CollaborationService(pool,identity),grants=new api.GroupAgentGrantService(pool,identity.now),inputs=new api.GroupWorkInputService(pool,identity),tasks=new api.TaskService(pool,identity)
 const role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'整理员',kind:'employee',scopes:['general'],duty:'原整理方法',dataScope:'本群',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'original-preset'}}})
 const group=await groups.create(owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'续办群',scope:'general',announcement:'',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[role.id]}})
 await grants.change(owner,{requestId:randomUUID(),groupId:group.id,roleId:role.id,expectedGroupVersion:group.version,expectedRoleVersion:role.version,action:'save',resources:[],canPost:true,canAutoRun:true})
 const send=(text:string)=>groups.send(owner,{requestId:randomUUID(),groupId:group.id,expectedVersion:group.version,text})
 const makeTask=async(current=role)=>new api.GroupTaskService(pool,identity,tasks).create(owner,{requestId:randomUUID(),groupId:group.id,messageId:(await send('整理原记录')).id,expectedGroupVersion:group.version,goal:'整理原记录',assignee:{roleId:current.id,expectedVersion:current.version},trigger:'routed',executionMode:'work',routingAttemptVersion:1})
 const task=(await makeTask()).task,sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
 await new api.ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new api.TaskRunService(pool,identity,inspect,{allowedTools:['read_evidence'],groupContext:(db,who,current,employee,references,selection)=>readRunGroupContext(db,who,current,employee,undefined,pool,references,selection)})
 const command={requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1}
 const first=await runs.prepare(owner,command)
 const finish=async(run:api.TaskRun)=>{await runs.claim(owner,{runId:run.id});return runs.record(owner,{runId:run.id,sessionId:run.sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'ended',turn:1,messageSeq:1,endSeq:2,reason:'completed'}})}
 const currentTask=async()=>readStoredTask((await pool.query('select * from teloa_tasks where owner_id=$1 and id=$2',[owner,task.id])).rows[0])
 const reserve=async(text='继续整理，补上结论')=>{const message=await send(text),current=await currentTask(),db=await pool.connect();try{return await inputs.reserveInTransaction(db,owner,{requestId:randomUUID(),groupId:group.id,messageId:message.id,taskId:task.id,expectedTaskVersion:current.version,operation:'continue'})}finally{db.release()}}
 const next=async()=>{const receipt=await inputs.continueTask(owner,(await reserve()).requestId);assert.equal(receipt.state,'continued');return {...command,requestId:groupWorkContinuationRunRequestId(owner,receipt.requestId),expectedTaskVersion:receipt.taskVersion}}
 const edit=(current=role)=>roles.edit(owner,{roleId:role.id,expectedVersion:current.version,fields:{...definition(current),duty:'新整理方法 '+current.version,runtimeConfig:{agentPresetId:'new-preset'}}})
 let previousChecks=0
 const handler=createTaskRunHandler(owner,async()=>runs,{check:async target=>{assert.ok('previousRun' in target&&target.previousRun);previousChecks++},resolvePreset:unavailable,prepareSession:unavailable,prepareModels:unavailable,loadSkills:unavailable,loadKnowledge:unavailable,send:unavailable,stop:async()=>{},events:async()=>[]},undefined,{conversations:{} as never,links:{} as never,admitRun:async()=>{}})
 return {owner,role,roles,group,groups,grants,inputs,tasks,task,runs,first,command,finish,currentTask,reserve,next,edit,handler,makeTask,previousChecks:()=>previousChecks}
}

test('真实群续办跨连续配置修订复用原会话、员工快照；重放不重复准备，新任务采用当前版本',async()=>{
 const f=await fixture();await f.finish(f.first);let role=await f.edit(),previous=f.first
 for(let round=0;round<2;round++){
  const receipt=await f.inputs.continueTask(f.owner,(await f.reserve('第 '+round+' 次补充')).requestId)
  const command={requestId:groupWorkContinuationRunRequestId(f.owner,receipt.requestId),taskId:f.task.id,expectedTaskVersion:receipt.taskVersion}
  assert.equal((await f.runs.sourceContinuation(f.owner,command))?.id,previous.id)
  const next=await f.handler('task-runs/prepare',command,new AbortController().signal) as api.TaskRun
  assert.equal(next.sessionId,f.first.sessionId);assert.equal(next.agentPresetId,'original-preset');assert.deepEqual(next.roleSnapshot,f.first.roleSnapshot)
  assert.equal(JSON.parse(next.inputText).groupContinuation.text,'第 '+round+' 次补充')
  assert.equal((await f.handler('task-runs/prepare',command,new AbortController().signal) as api.TaskRun).id,next.id)
  await f.inputs.settle(f.owner,{requestId:receipt.requestId,state:'continued',runId:next.id,reason:null})
  assert.equal((await f.runs.sourceContinuationForRun(f.owner,{runId:next.id}))?.id,previous.id)
  assert.equal((await f.runs.sessionRun(f.owner,{sessionId:next.sessionId}))?.id,next.id,'持久群续办链可恢复到最新一轮')
  await f.finish(next);await f.inputs.settle(f.owner,{requestId:receipt.requestId,state:'accepted',runId:next.id,nativeRequestId:next.nativeRequestId,acceptedSeq:1,reason:null})
  previous=next;role=await f.edit(role)
 }
 assert.equal(f.previousChecks(),2);assert.equal((await f.runs.get(f.owner,{runId:f.first.id})).inputText,f.first.inputText)
 const fresh=(await f.makeTask(role)).task,target=await f.runs.preparationTarget(f.owner,{taskId:fresh.id,expectedTaskVersion:fresh.version})
 assert.equal(target.roleVersion,role.version);assert.equal(target.agentPresetId,'new-preset')
})

test('确定续办请求不能换会话、员工或任务；随意新请求不能借用原版本',async()=>{
 const f=await fixture();await f.finish(f.first);await f.edit();const next=await f.next()
 await assert.rejects(f.runs.prepare(f.owner,{...next,sessionId:randomUUID()}),{code:'teloa/forbidden'})
 await assert.rejects(f.runs.prepare(f.owner,{...next,expectedRoleVersion:f.role.version+1}),{code:'teloa/forbidden'})
 assert.equal(await f.runs.sourceContinuation(f.owner,{requestId:randomUUID(),taskId:f.task.id,expectedTaskVersion:next.expectedTaskVersion}),null)
 await assert.rejects(f.runs.prepare(f.owner,{...next,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 const other=(await f.makeTask((await f.roles.get(f.owner,f.role.id))!)).task
 assert.equal(await f.runs.sourceContinuation(f.owner,{requestId:next.requestId,taskId:other.id,expectedTaskVersion:other.version}),null)
 assert.equal((await f.runs.prepare(f.owner,next)).roleVersion,f.role.version)
})

test('续办等待员工锁时不占任务和账本；并发重放只推进一次',{timeout:15000},async()=>{
 const f=await fixture();await f.finish(f.first);await f.edit();const reserved=await f.reserve(),before=await f.currentTask(),db=await pool.connect(),probe=await pool.connect()
 const waitingPool=new Pool({connectionString:container.getConnectionUri(),application_name:'group-continuation-wait',max:1});let work:Promise<unknown>|undefined
 try{
  await db.query('begin');await db.query('select id from teloa_roles where owner_id=$1 and id=$2 for update',[f.owner,f.role.id])
  work=new api.GroupWorkInputService(waitingPool,identity).continueTask(f.owner,reserved.requestId)
  let waiting=false
  for(let n=0;n<100&&!waiting;n++){waiting=(await pool.query("select 1 from pg_stat_activity where application_name='group-continuation-wait' and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0")).rowCount!>0;if(!waiting)await new Promise(resolve=>setTimeout(resolve,10))}
  assert.equal(waiting,true)
  await probe.query('begin');await probe.query('select id from teloa_tasks where owner_id=$1 and id=$2 for update nowait',[f.owner,f.task.id]);await probe.query('select request_id from teloa_group_work_inputs where owner_id=$1 and request_id=$2 for update nowait',[f.owner,reserved.requestId]);await probe.query('commit')
  await db.query('commit');await work
  const repeated=await Promise.all([f.inputs.continueTask(f.owner,reserved.requestId),f.inputs.continueTask(f.owner,reserved.requestId)])
  assert.deepEqual(repeated[0],repeated[1]);assert.equal((await f.currentTask()).version,before.version+1)
 }finally{await probe.query('rollback');await db.query('rollback');await work?.catch(()=>{});probe.release();db.release();await waitingPool.end()}
})

test('原工作目标变化、员工暂停再恢复及群撤权均阻止旧配置续办',async t=>{
 await t.test('登记前本人明确改目标时使用当前任务的常规准备',async()=>{
  const f=await fixture();await f.finish(f.first);const before=await f.currentTask()
  await f.tasks.edit(f.owner,{taskId:f.task.id,expectedVersion:before.version,fields:{title:before.title,goal:'本人确认的新目标'}})
  const next=await f.next(),selection={requestId:next.requestId,taskId:next.taskId,expectedTaskVersion:next.expectedTaskVersion}
  assert.equal(await f.runs.sourceContinuation(f.owner,selection),null,'目标改变不能继承原会话配置')
  assert.equal((await f.runs.preparationTarget(f.owner,{taskId:next.taskId,expectedTaskVersion:next.expectedTaskVersion})).roleVersion,f.role.version)
 })
 await t.test('未正常完成的原执行不能借配置兼容重开',async()=>{
  const f=await fixture();await f.runs.withdraw(f.owner,{runId:f.first.id});await f.edit()
  const before=await f.currentTask(),receipt=await f.inputs.continueTask(f.owner,(await f.reserve()).requestId)
  assert.equal(receipt.state,'rejected');assert.deepEqual(await f.currentTask(),before)
 })
 await t.test('登记后改目标不空升版本',async()=>{
  const f=await fixture();await f.finish(f.first);await f.edit();const reserved=await f.reserve(),before=await f.currentTask()
  const changed=await f.tasks.edit(f.owner,{taskId:f.task.id,expectedVersion:before.version,fields:{title:before.title,goal:'新的目标'}})
  assert.equal((await f.inputs.continueTask(f.owner,reserved.requestId)).state,'rejected');assert.equal((await f.currentTask()).version,changed.version)
 })
 await t.test('暂停恢复不能复活原许可',async()=>{
  const f=await fixture();await f.finish(f.first);const lifecycle=new api.RoleLifecycleService(pool,identity)
  const paused=(await lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'pause',reason:'本人暂停'})).role
  await lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:paused.version,action:'resume',reason:'本人恢复'})
  const before=await f.currentTask();assert.equal((await f.inputs.continueTask(f.owner,(await f.reserve()).requestId)).state,'rejected');assert.deepEqual(await f.currentTask(),before)
 })
 await t.test('准备后撤群权限仍拦领取',async()=>{
  const f=await fixture();await f.finish(f.first);const updated=await f.edit(),next=await f.runs.prepare(f.owner,await f.next())
  await f.grants.change(f.owner,{requestId:randomUUID(),groupId:f.group.id,roleId:f.role.id,expectedGroupVersion:f.group.version,expectedRoleVersion:updated.version,action:'revoke',resources:[],canPost:false,canAutoRun:false})
  await assert.rejects(f.runs.claim(f.owner,{runId:next.id}),{code:'teloa/forbidden'})
 })
})
