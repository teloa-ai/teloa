import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {LlmAdapter,createUserMessage,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionId} from '@deepseek-ai/dsh-session'
import {patchedSessionFixture} from './fixtures/native-final-session.ts'
import {until} from './fixtures/native-schedule-admission.ts'
import {setupRoleWork,identity,ownerAuthority} from '../../backend/tests/role-work-test-fixture.ts'
import {testRoleResponsibility} from '../../backend/tests/role-test-fixture.ts'
import {RoleService} from '../../backend/src/work/roles.ts'
import {initializePlans,PlanService} from '../../backend/src/work/plans.ts'
import {initializePlanOccurrences,PlanOccurrenceService} from '../../backend/src/work/plan-occurrences.ts'
import {PlanCatchupService} from '../../backend/src/work/plan-catchup.ts'
import {ObjectConversationService} from '../../backend/src/work/object-conversations.ts'
import {TaskRunService} from '../../backend/src/work/task-runs.ts'
import {WorkAccess} from '../../backend/src/work/work-access.ts'
import {WorkControlService,initializeWorkControl} from '../../backend/src/work/work-control.ts'
import {WorkBudgetService,initializeWorkBudgets} from '../../backend/src/work/work-budget.ts'
import {initializeWorkRetries} from '../../backend/src/work/work-retries.ts'
import {createNativeWorkInput} from '../src/native-work-input.ts'
import {installResidentModelBudget} from '../src/resident-model-budget.ts'
import {readSessionEvents} from '../src/session-events.ts'

let env:Awaited<ReturnType<typeof setupRoleWork>>
before(async()=>{env=await setupRoleWork();await initializePlans(env.pool);await initializePlanOccurrences(env.pool);await initializeWorkControl(env.pool);await initializeWorkBudgets(env.pool);await initializeWorkRetries(env.pool)},{timeout:180000})
after(async()=>env?.close())
async function idle(agent:{whenIdle:()=>Promise<void>}){
 let timer:ReturnType<typeof setTimeout>|undefined
 try{await Promise.race([agent.whenIdle(),new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>reject(Error('模型超过批次耗时后未在限定时间内结束')),5000)})])}finally{if(timer)clearTimeout(timer)}
}
async function catchupTask(){
 const owner=randomUUID();let now='2026-10-09T00:00:00.000Z';const clock={id:randomUUID,now:()=>now}
 const role=await new RoleService(env.pool,clock).create(owner,{requestId:randomUUID(),fields:{name:'耗时验收',kind:'employee',scopes:['general'],duty:'资料核对',dataScope:'本人资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'worker'}}})
 await env.pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[owner,role.id])
 const plans=new PlanService(env.pool,clock),created=await plans.create(owner,{requestId:randomUUID(),fields:{title:'补跑耗时',goal:'核对资料',scope:'general',dataScope:'已授权资料',delivery:'核对结果',roleId:role.id,expectedRoleVersion:role.version,trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'},notificationPolicy:'attention'},source:{kind:'manual'}})
 const plan=await plans.change(owner,{requestId:randomUUID(),planId:created.id,expectedVersion:1,action:'enable'}),occurrences=new PlanOccurrenceService(env.pool,clock)
 now='2026-10-12T00:00:00.000Z';await occurrences.recover(owner,{planId:plan.id,now})
 const catchup=new PlanCatchupService(env.pool,clock,occurrences,ownerAuthority),preview=await catchup.preview(owner,{planId:plan.id,kind:'schedule',fromAt:'2026-10-09T00:00:00.000Z',throughAt:now,limit:1,limits:{maxTokens:1000000,maxGoalRounds:3,maxElapsedMs:1200,maxConcurrent:1}})
 const receipt=await catchup.confirm(owner,{requestId:randomUUID(),request:preview.request,previewHash:preview.previewHash,selectedKeys:preview.items.map(i=>i.key)})
 const claim=(await occurrences.list(owner,{planId:plan.id})).find(c=>c.id===receipt.items[0]!.claimId)!
 const task=(await occurrences.dispatchTask(owner,{claimId:claim.id,taskRequestId:claim.taskRequestId,now})).task
 return {owner,role,task}
}

for(const routing of [false,true])for(const cooperative of [false,true])test(`${routing?'派生路由':'Task Run'} 静默模型在批次耗尽后中止，${cooperative?'配合取消':'迟到回包'}均保留未知用量`,{timeout:30000},async t=>{
 const f=await patchedSessionFixture(t),{owner,role,task}=await catchupTask()
 const {agent}=await f.ctx.agents.create({sessionId:SessionId(randomUUID()),agentOptions:{provider:'elapsed-budget',model:'test',maxTokens:64}})
 const conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId:agent.id,status:'ready'})
 await new ObjectConversationService(env.pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId:agent.id,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(env.pool,identity,inspect),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId:agent.id,expectedLinkVersion:1})
 await runs.claim(owner,{runId:run.id});assert.ok(run.lineage)
 const controls=new WorkControlService(env.pool,identity),budgets=new WorkBudgetService(env.pool,identity,ownerAuthority),input=createNativeWorkInput(f.ctx,new WorkAccess()),reports:string[]=[]
 let manual=false,request:GenerateOptions|undefined,release!:()=>void,adapterCalls=0
 const close=installResidentModelBudget(f.ctx,{owner,pool:env.pool,identity,runs:async()=>runs,controls,budgets,resolveRun:async id=>!manual&&!routing&&id===agent.id?runs.get(owner,{runId:run.id}):null,resolveRouting:async id=>!manual&&routing&&id===agent.id?{budgetAccountId:run.lineage!.budgetAccountId,roundControlId:run.lineage!.roundControlId,controlGeneration:1,operationId:run.id,lease:{assertCurrent(){}}}:null,nativeInput:input,report:code=>reports.push(code)})
 t.after(()=>{close();input.close();release?.()})
 f.ctx.on('llm/stream',async function*(options,next){if(!manual)request=options;yield* next()},{global:true})
 let providerSignal:AbortSignal|undefined
 class Silent extends LlmAdapter{
  override async resolveModel(provider:string,model:string){return {provider,id:model,name:model}}
  async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
   adapterCalls++;providerSignal=options.signal
   // 部分用量不是完整请求结算；超时后仍保留原预留，不能把这一片段当总用量。
   yield {type:'usage',usage:{inputTokens:1,outputTokens:1,totalTokens:2}}
   await new Promise<void>(resolve=>{release=resolve;if(cooperative&&!manual){if(options.signal?.aborted)resolve();else options.signal?.addEventListener('abort',()=>resolve(),{once:true})}})
   yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:manual?'人工新一轮':'超时后不应发布'};yield {type:'block-end',index:0,block:{type:'text',text:manual?'人工新一轮':'超时后不应发布'}}
   yield {type:'usage',usage:{inputTokens:2,outputTokens:2,totalTokens:4}};yield {type:'finish',reason:{kind:'stop'}}
  }
 }
 f.ctx.llm.registerAdapter(['elapsed-budget'],new Silent())
 const message=createUserMessage({source:{kind:'user',rpcId:run.nativeRequestId},content:[{type:'text',text:run.inputText}]})
 await input.withNewInput(agent,message,{producer:'task-run',identity:run.id},()=>agent.followup(message))
 await until(()=>adapterCalls===1);await idle(agent);assert.equal(agent.inbox.nextTurn.length,0)
 assert.equal(providerSignal?.aborted,true,'取消到达实际提供方信号');assert.ok(request&&Object.isFrozen(request))
 const held=(await env.pool.query('select * from teloa_work_budget_reservations where owner_id=$1 and reserved_tokens>0',[owner])).rows
 assert.equal(held.length,1);assert.equal(held[0].state,'unknown');assert.equal(held[0].actual_tokens,null);assert.equal(held[0].round_control_id,run.lineage.roundControlId)
 assert.equal((await budgets.readOwner(owner)).usedTokens,held[0].reserved_tokens)
 if(!routing)assert.deepEqual(reports,['resident-model/unknown'])
 release();await new Promise(resolve=>setTimeout(resolve,20))
 assert.ok(!JSON.stringify(readSessionEvents(agent.session)).includes('超时后不应发布'))
 const terminal=[...readSessionEvents(agent.session)].reverse().find(e=>e.type==='turn/end');assert.ok(terminal?.type==='turn/end'&&terminal.data.reason.kind!=='completed')
 if(terminal.data.reason.kind==='aborted')assert.deepEqual(terminal.data.reason.reason,{kind:'hook',reason:'本次补跑已达到累计模型耗时上限。'})
 else assert.ok(terminal.data.reason.kind==='error'&&terminal.data.reason.error.code==='teloa/budget-exhausted/elapsed/work')
 // 迟到的旧请求与克隆不具有新 turn 的取消权；手动对话继续沿原入口运行。
 manual=true
 const next=createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:'人工新一轮'}]})
 await input.withNewInput(agent,next,{producer:'prompt',identity:randomUUID()},()=>agent.followup(next));await until(()=>adapterCalls===2)
 assert.equal(input.cancelModel(request!,'迟到预算检查'),false);assert.equal(input.cancelModel({...request!},'复制请求'),false)
 assert.equal(providerSignal?.aborted,false);release();await idle(agent);assert.equal(agent.inbox.nextTurn.length,0)
 assert.equal((await env.pool.query('select count(*)::int n from teloa_work_budget_reservations where owner_id=$1',[owner])).rows[0].n,1)
})
