import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {LlmAdapter,ToolCallId,createUserMessage,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionId} from '@deepseek-ai/dsh-session'
import type {TaskRun} from '@teloa/backend'
import type {WorkBudgetPolicy} from '@teloa/contract'
import {setupRoleWork,identity,ownerAuthority} from '../../backend/tests/role-work-test-fixture.ts'
import {TaskService} from '../../backend/src/work/tasks.ts'
import {TaskRunService} from '../../backend/src/work/task-runs.ts'
import {ObjectConversationService} from '../../backend/src/work/object-conversations.ts'
import {ConversationWorkService,initializeConversationWork} from '../../backend/src/work/conversation-work.ts'
import {WorkBudgetService,initializeWorkBudgets,defaultWorkBudgetPolicy} from '../../backend/src/work/work-budget.ts'
import {WorkControlService,initializeWorkControl} from '../../backend/src/work/work-control.ts'
import {initializeWorkRetries} from '../../backend/src/work/work-retries.ts'
import {WorkAccess} from '../../backend/src/work/work-access.ts'
import {initializeTeloaDatabase} from '../../backend/src/work/initialize-database.ts'
import {ProjectService} from '../../backend/src/work/projects.ts'
import {ProjectContextService} from '../../backend/src/work/project-context.ts'
import {ProjectRuntimeService} from '../../backend/src/work/project-runtime.ts'
import {registerConversationWorkTools,type ConversationWorkToolsPorts} from '../src/conversation-work-tools.ts'
import {registerTaskConfigurationTools} from '../src/task-configuration-tools.ts'
import {createPlatformTaskDraft} from '../src/task-draft-conversation.ts'
import {createNativeWorkInput} from '../src/native-work-input.ts'
import {installResidentModelBudget} from '../src/resident-model-budget.ts'
import {readSessionEvents} from '../src/session-events.ts'
import {patchedSessionFixture} from './fixtures/native-final-session.ts'
import {loopWorkFixture} from './fixtures/native-loop-work-admission.ts'
import {until,deferred} from './fixtures/native-schedule-admission.ts'

const choices:Array<{workTokenLimit?:number|null;workBudgetPolicy?:WorkBudgetPolicy}>=[{},{workTokenLimit:6_000_000},{workTokenLimit:null},{workBudgetPolicy:{maxTokens:6_000_000,maxGoalRounds:12,maxConcurrent:2,maxElapsedMs:120_000,maxRetries:0,stagnationRounds:4,money:null}}]

test('原生任务保存与审批交办在落库时复核实际项目来源，拒绝后保留原草稿',{timeout:60000},async t=>{
 const db=await setupRoleWork();t.after(db.close);await initializeTeloaDatabase(db.pool)
 const {agent,ctx}=await loopWorkFixture(t,true),owner=randomUUID(),sessionId=agent.id,conversationId=randomUUID()
 const conversation=async(id:string)=>{assert.equal(id,sessionId);return {id:conversationId,ownerId:owner,sessionId,status:'ready' as const}}
 const requests=new ConversationWorkService(db.pool,identity.now,async(_owner,id)=>({...await conversation(id),submitted:true})),tasks=new TaskService(db.pool,identity)
 const projects=new ProjectService(db.pool,identity),runtime=new ProjectRuntimeService(db.pool,identity,{inspect:async(actor,id)=>{
  assert.equal(actor,owner);assert.equal(id,sessionId)
  return {sessionId,title:'核对工作',kind:'ordinary',scope:'general',submitted:false,running:false}
 }})
 t.after(()=>runtime.dispose())
 const project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'项目资料验收',goal:'保留工作来源',state:'planning',dueDate:null,links:[],references:[]}})
 await runtime.bind(owner,{requestId:randomUUID(),sessionId,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const readTaskPolicy=async()=>null,list=()=>tasks.list(owner,{}),links=new ObjectConversationService(db.pool,async(_owner,id)=>conversation(id),identity.now)
 registerTaskConfigurationTools(ctx,{owner,conversation,readTaskPolicy,list,scopes:async()=>[{scope:'general',title:'通用工作',kind:'builtin'}],groups:async()=>[],
  request:requestId=>tasks.configurationRequest(owner,{requestId}),createRequest:requestId=>tasks.createConfigurationRequest(owner,{requestId}),
  create:(input,signal,revalidate)=>createPlatformTaskDraft({owner,conversation,list,links,create:(value,signal,check)=>tasks.createConfiguration(owner,value,signal,check)},input,signal,revalidate),
  configure:(input,signal,revalidate,source)=>tasks.configure(owner,input,signal,revalidate,source),
 })
 registerConversationWorkTools(ctx,{owner,conversation,readTaskPolicy,isRoleConversation:async()=>false,context:async()=>null,freeze:async()=>null,scopes:async()=>['general'],roles:async()=>[],status:async()=>({}),stop:async()=>({}),facts:async()=>({}),data:async()=>({}),now:identity.now,
  dispatch:async(input,_signal,revalidate)=>{
   await revalidate?.();await requests.reserve(owner,input)
   return tasks.createForConversation(owner,{sessionId,requestId:input.requestId,executor:'general'})
  },
 })
 agent.session.append('turn/start',{turn:0} as never)
 const user=createUserMessage({source:{kind:'user'},content:[{type:'text',text:'先保存核对草稿，再考虑交办项目核对。'}]})
 agent.session.append('user/message',user,{surfaceOp:'append'})
 const call=(name:string,args:Record<string,unknown>,callId:string=randomUUID())=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(callId),signal:AbortSignal.timeout(15000)})
 const args={title:'原有草稿',goal:'列出核对步骤'},createId=randomUUID()
 const ordinary=await call('teloa_task_configuration_create',args,createId);assert.equal(ordinary.isError,false,JSON.stringify(ordinary))
 const [original]=await list();assert.ok(original)

 const entered=deferred(),allow=deferred()
 ctx.provide('approval',{request:async()=>{entered.resolve();await allow.promise;return 'allowed-once'}})
 const denied=(result:{isError?:boolean})=>{assert.equal(result.isError,true,JSON.stringify(result));assert.match(JSON.stringify(result),/来源限制/)}
 const pending=call('teloa_work_dispatch',{scope:'general',title:'项目核对',goal:'基于项目资料输出报告',executor:'general'})
 await Promise.race([entered.promise,pending.then(result=>assert.fail(JSON.stringify(result)))])
 try{
  await new ProjectContextService(db.pool,identity).mutate(owner,{requestId:randomUUID(),projectId:project.id,expectedVersion:0,change:{kind:'save-brief',brief:'这份项目简报需要保留来源'}})
  const prepared=await runtime.prepare(owner,{sessionId,messageId:user.id,query:'基于项目资料核对'});assert.ok(prepared)
  await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 }finally{allow.resolve()}
 denied(await pending)
 denied(await call('teloa_task_configuration_create',{title:'项目资料草稿',goal:'保留核对详情'}))
 denied(await call('teloa_task_configuration_save',{task:original.title,goal:'附上项目资料内容'}))
 const replay=await call('teloa_task_configuration_create',args,createId)
 assert.equal(replay.isError,false);assert.equal(replay.value,ordinary.value)
 assert.deepEqual(await list(),[original])
 assert.deepEqual(await requests.list(owner,{sessionId}),[])
 assert.equal((await db.pool.query('select 1 from teloa_task_runs where owner_id=$1',[owner])).rowCount,0)
})

for(const choice of choices)test('原生交办'+(choice.workBudgetPolicy?'完整额度':choice.workTokenLimit===null?'明确不限':choice.workTokenLimit?'明确6M':'省略仍2M')+'：批准前零Task/Run/预算，首次真实流先采用已批准额度',{timeout:60000},async t=>{
 const {workTokenLimit,workBudgetPolicy}=choice,effective=workBudgetPolicy??{...defaultWorkBudgetPolicy,...(workTokenLimit===undefined?{}:{maxTokens:workTokenLimit})}
 const db=await setupRoleWork();t.after(db.close)
 await initializeConversationWork(db.pool);await initializeWorkControl(db.pool);await initializeWorkBudgets(db.pool);await initializeWorkRetries(db.pool)
 const f=await patchedSessionFixture(t),native=await loopWorkFixture(t,true),owner=randomUUID(),source=native.agent
 const {agent:worker}=await f.ctx.agents.create({sessionId:SessionId(randomUUID()),agentOptions:{provider:'new-work-budget',model:'synthetic',maxTokens:3_000_000}})
 source.session.append('turn/start',{turn:0} as never)
 source.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:workTokenLimit?'请交办通用核对，本次工作token上限600万；这是新的独立轮次。':'请交办通用核对，维持默认额度。'}]}),{surfaceOp:'append'})
 let approve=async()=> 'rejected',physicalRequests=0,run:TaskRun|undefined
 const reasons:string[]=[]
 native.ctx.provide('approval',{request:async(input:{reason:string})=>{reasons.push(input.reason);return approve()}})
 const requests=new ConversationWorkService(db.pool,identity.now,async()=>({ownerId:owner,sessionId:source.id,status:'ready',submitted:true})),tasks=new TaskService(db.pool,identity)
 const conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId:worker.id,status:'ready'})
 const runs=new TaskRunService(db.pool,identity,inspect),budgets=new WorkBudgetService(db.pool,identity,ownerAuthority),controls=new WorkControlService(db.pool,identity),input=createNativeWorkInput(f.ctx,new WorkAccess())
 const close=installResidentModelBudget(f.ctx,{owner,pool:db.pool,identity,runs:async()=>runs,controls,budgets,resolveRun:async id=>run&&id===worker.id?runs.get(owner,{runId:run.id}):null,nativeInput:input,report:()=>{}})
 t.after(()=>{close();input.close()})
 class Model extends LlmAdapter{
  override async resolveModel(provider:string,model:string){return {provider,id:model,name:model}}
  async *stream(_options:GenerateOptions):AsyncIterable<StreamChunk>{
   physicalRequests++
   yield {type:'block-start',index:0,blockType:'text'}
   yield {type:'text-delta',index:0,text:'合成核对完成'}
   yield {type:'block-end',index:0,block:{type:'text',text:'合成核对完成'}}
   yield {type:'usage',usage:{inputTokens:7,outputTokens:3,totalTokens:10}}
   yield {type:'finish',reason:{kind:'stop'}}
  }
 }
 f.ctx.llm.registerAdapter(['new-work-budget'],new Model())
 const ports:ConversationWorkToolsPorts={owner,conversation:async id=>({ownerId:owner,sessionId:id,status:'ready'}),readTaskPolicy:async()=>null,isRoleConversation:async()=>false,context:async()=>null,freeze:async()=>null,scopes:async()=>['general'],roles:async()=>[],status:async()=>({}),stop:async()=>({}),facts:async()=>({}),data:async()=>({}),now:identity.now,
  dispatch:async(value,_signal,revalidate)=>{
   await revalidate?.();await requests.reserve(owner,value)
   const task=await tasks.createForConversation(owner,{sessionId:value.sessionId,requestId:value.requestId,executor:'general'})
   // 正规创建/绑定/准备；不在批准后调用 configure，也不写运行时业务数据。
   await new ObjectConversationService(db.pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:1,sessionId:worker.id,expectedLinkVersion:0,action:'link'})
   run=await runs.prepareOwner(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:1,executor:task.executor,sessionId:worker.id,expectedLinkVersion:1},{agentPresetId:'default-agent'})
   assert.ok(run.lineage)
   assert.deepEqual((await budgets.read(owner,{budgetAccountId:run.lineage.budgetAccountId})).policy,effective,'prepare之前已经落定初始完整策略')
   await runs.claim(owner,{runId:run.id})
   const message=createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:run.inputText}]})
   await input.withNewInput(worker,message,{producer:'task-run',identity:run.id},()=>worker.followup(message))
   await until(()=>worker.status==='idle'&&worker.inbox.nextTurn.length===0)
   return {taskId:task.id,runId:run.id}
  },
 }
 registerConversationWorkTools(native.ctx,ports)
 const args={scope:'general',title:'合成预算验收',goal:'只核对本测试中的合成资料',executor:'general',...(workTokenLimit===undefined?{}:{workTokenLimit}),...(workBudgetPolicy===undefined?{}:{workBudgetPolicy})}
 const call=()=>native.ctx.tools.execute({agent:source,name:'teloa_work_dispatch',arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(15000)})
 const empty=async()=>{for(const table of ['teloa_tasks','teloa_task_runs','teloa_work_budget_accounts','teloa_conversation_work_requests'])assert.equal((await db.pool.query('select count(*)::int n from '+table+' where owner_id=$1',[owner])).rows[0].n,0,table)}
 const rejected=await call();assert.equal(rejected.isError,true);assert.equal(reasons.length,1,JSON.stringify(rejected));await empty()
 approve=async()=> 'cancelled';assert.equal((await call()).isError,true);assert.equal(reasons.length,2);await empty()
 const entered=deferred(),release=deferred();approve=async()=>{entered.resolve();await release.promise;return 'allowed-once'}
 const pending=call();await entered.promise;await empty();assert.equal(physicalRequests,0)
 assert.match(reasons.at(-1)!,effective.maxTokens===null?/token 上限：不限/:effective.maxTokens===6_000_000?/6,000,000/:/2,000,000/);assert.match(reasons.at(-1)!,/本人累计总额度仍然约束/)
 release.resolve();const approved=await pending;assert.equal(approved.isError,false,JSON.stringify(approved))
 assert.ok(run?.lineage)
 const state=await budgets.read(owner,{budgetAccountId:run.lineage.budgetAccountId})
 assert.equal(state.version,1,'初始额度没有额外配置版本或改变活动lease')
 assert.equal((await budgets.readOwner(owner)).policy.maxTokens,8_000_000)
 const reservations=(await db.pool.query('select reserved_tokens,state from teloa_work_budget_reservations where owner_id=$1',[owner])).rows
 if(workBudgetPolicy!==undefined||workTokenLimit!==undefined){assert.equal(physicalRequests,1);assert.equal(reservations.length,1);assert.ok(reservations[0].reserved_tokens>2_000_000&&reservations[0].reserved_tokens<6_000_000);assert.equal(state.usedTokens,10)}
 else{assert.equal(physicalRequests,0);assert.deepEqual(reservations,[]);const end=[...readSessionEvents(worker.session)].reverse().find(event=>event.type==='turn/end');assert.equal(end?.type==='turn/end'&&end.data.reason.kind==='error'?end.data.reason.error.code:null,'teloa/budget-exhausted/tokens/work')}
})
