import {AsyncLocalStorage} from 'node:async_hooks'
import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import {BasicCompactionEngine} from '@deepseek-ai/dsh-compaction-basic'
import * as NativeAutoReview from '@deepseek-ai/dsh-experimental-auto-review'
import {createUserMessage,isAgentLoopRequest,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import type {ContextFormed} from '@deepseek-ai/dsh-llm/message'
import {Session,SessionId,SessionLogOffset,interruptedTurnClosers,type SessionEvent,type SessionHeader,type SessionStore,type UserMessage} from '@deepseek-ai/dsh-session'
import type {ToolExecution,ToolExecutionInput,ToolExecutionResult,ToolRunContext} from '@deepseek-ai/dsh-tools'
import type {WorkAccessLease} from '@teloa/backend'
import type {JobId,JobRegistry,JobView} from '@deepseek-ai/dsh-jobs'
import {WorkError} from '@teloa/contract'
import {assertNativeInputAcceptanceCurrent,nativeInputIdentity,type NativeInputAcceptance,type NativeInputIdentity} from './native-input-access.ts'
import {admitNativeResourceCleanup,enterNativeResourceCleanup,isNativeResourceCleanupScope} from './native-resource-cleanup.ts'
import type {NativeCheckpointSnapshot,NativeInputCheckpoint,NativeInputCheckpointInput,NativeInputRoot,NativeProgressCheckpoint,NativeProgressCheckpointInput,NativeInputRestore} from './native-input-checkpoint.ts'
import {nativeInputRecoveryCandidate,nativePendingInputOccurrence} from './native-input-recovery-candidate.ts'
import {readSessionEvents} from './session-events.ts'
import {projectRuntimeInputHooks} from './project-runtime-context.ts'
import {parseHarnessDirective} from './harness-routing.ts'
import {assessArithmetic,type ArithmeticReceipt} from './native-arithmetic-verification.ts'

declare module '@deepseek-ai/dsh-llm' {interface MessageSourceMap {'plugin:teloa.arithmetic-verification':{kind:'plugin:teloa.arithmetic-verification'}&ContextFormed}}

type Step={number:number;signal:AbortSignal}
type InputCause={session:Session;event:Readonly<SessionEvent>;assertCurrent:()=>void;ordinary?:boolean}
type Turn={agent:Agent;session:Session;number:number;signal:AbortSignal;roots:Set<InputCause>;step:Step|undefined;calculations:ArithmeticReceipt[];arithmeticReview?:{requests:number}}
type Model={turn:Turn;step:Step|undefined;options:GenerateOptions;assertCurrent:()=>void;entered:boolean;active:boolean;requestSignal?:AbortSignal;reviewCallId?:string}
type ToolCause={turn:Turn;step:Step;exec:ToolRunContext;signal:AbortSignal;parent:ToolRunContext['parent'];token:ToolRunContext['token'];agent:Agent;callId:string;rootCallId:string;name:string;arguments:unknown;active:boolean}
type PendingInput={receipt:InputCause;roots:readonly InputCause[]}
type ContextPublication={session:Session;identity:NativeInputIdentity;roots:readonly InputCause[];accepted:boolean}
type Position=Readonly<{agent:Agent;turn:number;signal:AbortSignal}>
type LoopRequest=
 |Readonly<{kind:'restore-publish';agent:Agent;signal:AbortSignal}>
 |Position&Readonly<{kind:'turn-start'}>
 |Position&Readonly<{kind:'turn-end'}>
 |Position&Readonly<{kind:'claim';message:UserMessage}>
 |Position&Readonly<{kind:'step-start';step:number}>
 |Position&Readonly<{kind:'step-end';step:number}>
 |Position&Readonly<{kind:'request';step:number;options:GenerateOptions}>
 |Position&Readonly<{kind:'tool-prepare';step:number;input:ToolExecutionInput}>
 |Position&Readonly<{kind:'context';step:number;exec:ToolRunContext;result:ToolExecutionResult;context:UserMessage;publish:()=>void}>
type ToolRequest=
 |Readonly<{kind:'create';input:ToolExecutionInput;exec:ToolRunContext}>
 |Readonly<{kind:'body'|'body-end';exec:ToolRunContext}>
type RestoreRequest=Readonly<{sessionId:string;header:Readonly<SessionHeader>;events:readonly SessionEvent[];inheritedEventCount:number;signal:AbortSignal;liveAgent?:Agent}>
type PublishContinuation=(agent:Agent,message:UserMessage,lease:WorkAccessLease,publish:()=>void)=>void
export type NativeJobCompletion=Readonly<{agent:Agent;message:UserMessage;job:JobView}>
export type NativeAuxiliaryModelInput=Readonly<{
 source:Readonly<{ownerId:string;sessionId:string;messageId:string;eventId:string}>
 options:Readonly<GenerateOptions>
 /** 宿主组合真实来源/项目策略、本人能力与预算许可；不从 source 字符串授信。 */
 lease:WorkAccessLease
}>
const installed=new WeakSet<Context>()
const denied=()=>new WorkError('teloa/forbidden','工作许可或实际受理因果已失效。')
const reason='工作许可或实际受理因果已失效。'
function canonical(value:unknown):string{
 if(value===null||typeof value!=='object'){const text=JSON.stringify(value);if(text===undefined)throw denied();return text}
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']'
 return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(Reflect.get(value,key))).join(',')+'}'
}
function install(receiver:object,requireName:string,installName:string,policy:unknown):void{
 const prototype=Object.getPrototypeOf(receiver) as object
 for(const [name,parameters] of [[requireName,[]],[installName,[policy]]] as const){
  const method:unknown=Reflect.get(prototype,name)
  if(typeof method!=='function')throw denied()
  const returned:unknown=Reflect.apply(method,receiver,parameters)
  if(returned!==undefined){void Promise.resolve(returned).catch(()=>{});throw denied()}
 }
}

/**
 * 权限证明只来自最终受理回执和官方私有执行点；公共事件与归因标记不授予执行许可。
 * 官方 Loop/Tools 仍负责运行、调度、持久化、结果与取消；这里仅核对实际对象与许可。
 */
export function createNativeWorkCausality(ctx:Context,publishContinuation:PublishContinuation,checkpoint?:NativeInputCheckpoint,progress?:NativeProgressCheckpoint,restore?:NativeInputRestore,restoreCapabilities?:(sessionId:string)=>Promise<WorkAccessLease>){
 if(installed.has(ctx))throw denied()
 const pending=new WeakMap<UserMessage,PendingInput>(),turns=new Map<Agent,Turn>()
 const received=new WeakSet<NativeInputAcceptance>(),acceptedIds=new WeakMap<Session,Set<string>>()
 // 保留同一份真实受理证明，claim 只消费待办，不抹掉后续只读核对所需的根归属。
 const acceptedInputs=new WeakMap<Session,Map<string,PendingInput>>()
 const prepareRemember=(message:UserMessage,input:PendingInput)=>{
  const {session,event}=input.receipt,previous=acceptedInputs.get(session)?.get(message.id)
  const events=readSessionEvents(session),after=nativePendingInputOccurrence(events.slice(0,event.seq+1),message.id)
  if(!after||after.event.seq!==event.seq||canonical(after.message)!==canonical(message))throw denied()
  let replaced:UserMessage|undefined
  if(previous){
   previous.receipt.assertCurrent()
   const before=nativePendingInputOccurrence(events.slice(0,event.seq),message.id)
   if(!before||before.event.seq!==previous.receipt.event.seq||pending.get(before.message)!==previous)throw denied()
   replaced=before.message
  }
  // 先完成重复/替换核验及项目 accepted 回调，再同步提交全部内存受理状态。
  return ()=>{
   const rows=acceptedInputs.get(session)??new Map<string,PendingInput>()
   if(replaced)pending.delete(replaced)
   pending.set(message,input);rows.set(message.id,input);acceptedInputs.set(session,rows)
  }
 }
 const models=new WeakMap<GenerateOptions,Model>(),planned=new WeakMap<ToolExecutionInput,{turn:Turn;step:Step}>()
 const auxiliaryModels=new WeakMap<object,{entered:boolean;active:boolean;assertCurrent:()=>void}>(),usedAuxiliary=new WeakSet<object>()
 const executions=new WeakMap<ToolRunContext,ToolCause>(),activeTool=new AsyncLocalStorage<ToolCause>()
 const jobs=new Map<JobId,{registry:JobRegistry;agent:Agent;session:Session;roots:readonly InputCause[];startedAt:number;consumed:boolean;inFlight:boolean;cancelled:boolean;published:boolean;notification:boolean|undefined;abort:AbortController}>()
 const recovering=new Map<string,{publish:(agent:Agent,signal?:AbortSignal)=>void}>(),recoveryAbort=new AbortController()
 let closed=false,loopReady=false
 // 仅覆盖下面的同步最终发布；不向公共事件、工具或调用者暴露继承证明。
 let contextPublication:ContextPublication|undefined
 const sessions=()=>Reflect.get(ctx,'sessions') as unknown as SessionStore
 const cancel=(agent:Agent)=>{try{agent.cancel({kind:'hook',reason},{keepInbox:true})}catch{}}
 const target=(turn:Turn)=>{if(closed||ctx.agents.get(turn.agent.id)!==turn.agent||turn.agent.session!==turn.session||sessions().get(turn.agent.id)!==turn.session)throw denied()}
 const messageRoot=(sessionId:string,message:UserMessage):NativeInputRoot=>{
  const rpcId=Reflect.get(message.source,'rpcId'),identity=nativeInputIdentity(message,typeof rpcId==='string'?rpcId:undefined)
  if(rpcId!==undefined&&(typeof rpcId!=='string'||!rpcId))throw denied()
  return Object.freeze({sessionId,messageId:identity.messageId,nativeRequestId:identity.nativeRequestId??null,payloadSha256:identity.payloadSha256})
 }
 const fixedRoots=(roots:readonly InputCause[])=>{if(closed||roots.length===0)throw denied();for(const receipt of roots)receipt.assertCurrent()}
 // 绑定发生在实际官方 start 的调用栈中；公开 registered/settled 事件只能展示，不能产生受理根。
 ctx.inject(['jobs'],child=>{
  const registry=child.jobs,start=registry.start
  registry.start=function(spec){
   const cause=activeTool.getStore()
   if(cause){if(!cause.active||spec.owner!==cause.agent.id)throw denied();assertTool(cause)}
   const id=Reflect.apply(start,this,[spec]) as JobId
   if(cause){
    assertTool(cause);const job=this.get(id,cause.agent.id)
    if(job.owner!==cause.agent.id||jobs.has(id))throw denied()
    jobs.set(id,{registry:this,agent:cause.agent,session:cause.turn.session,roots:[...cause.turn.roots],startedAt:job.startedAt,consumed:false,inFlight:false,cancelled:false,published:false,notification:undefined,abort:new AbortController()})
   }
   return id
  }
  const remove=registry.events.subscribe({owners:'all'},event=>{if(event.type==='removed'){jobs.get(event.job.id)?.abort.abort(denied());jobs.delete(event.job.id)}})
  child.effect(()=>()=>{remove();registry.start=start;for(const entry of jobs.values())entry.abort.abort(denied());jobs.clear()})
 })
 const jobCurrent=(entry:NonNullable<ReturnType<typeof jobs.get>>,job:JobView)=>{
  fixedRoots(entry.roots)
  if(entry.consumed||ctx.agents.get(entry.agent.id)!==entry.agent||entry.agent.session!==entry.session||sessions().get(entry.agent.id)!==entry.session||job.owner!==entry.agent.id||job.startedAt!==entry.startedAt||!['completed','failed','killed'].includes(job.status))throw denied()
  const actualJob=entry.registry.get(job.id,entry.agent.id)
  if(actualJob.owner!==job.owner||actualJob.status!==job.status||actualJob.startedAt!==job.startedAt||actualJob.finishedAt!==job.finishedAt||actualJob.kind!==job.kind||actualJob.label!==job.label)throw denied()
 }
 const rootIdentities=(roots:readonly InputCause[],terminal=false):readonly NativeInputRoot[]=>Object.freeze([...new Set(roots)].map(receipt=>{
  if(terminal){if(sessions().get(receipt.session.id)!==receipt.session||canonical(readSessionEvents(receipt.session).find(event=>event.seq===receipt.event.seq))!==canonical(receipt.event))throw denied()}
  else receipt.assertCurrent()
  const event=receipt.event
  if(event.type!=='agent/inbox/spliced'||event.data.inserted.length!==1)throw denied()
  return messageRoot(receipt.session.id,event.data.inserted[0]!)
 }))
 const persistedCauses=(agent:Agent,roots:readonly NativeInputRoot[],assertion:()=>void):readonly InputCause[]=>{
  if(!roots.length||new Set(roots.map(root=>root.messageId)).size!==roots.length)throw denied()
  const session=agent.session,events=readSessionEvents(session)
  return Object.freeze(roots.map(root=>{
   const accepted=events.filter(event=>event.type==='agent/inbox/spliced'&&event.data.target==='next-turn'&&event.data.inserted.length===1&&event.data.inserted[0]!.id===root.messageId)
   const event=accepted[0]
   if(root.sessionId!==session.id||accepted.length!==1||!event||event.type!=='agent/inbox/spliced'||!session.isOwnSeq(event.seq)||canonical(messageRoot(session.id,event.data.inserted[0]!))!==canonical(root))throw denied()
   const assertCurrent=()=>{assertion();if(closed||ctx.agents.get(agent.id)!==agent||agent.session!==session||canonical(readSessionEvents(session)[event.seq])!==canonical(event))throw denied()}
   assertCurrent();return Object.freeze({session,event,assertCurrent})
  }))
 }
 // 公开创建通知只核验已经由官方私有恢复发布点绑定的因果，不消费恢复证明。
 ctx.on('agent/created',({agent,signal})=>{
  signal?.throwIfAborted()
  const messages=[...agent.inbox.nextTurn,...agent.inbox.nextStep]
  if(messages.length){
   if(ctx.agents.get(agent.id)!==agent||sessions().get(agent.id)!==agent.session)throw denied()
   for(const message of messages){
    const input=pending.get(message)
    if(!input||input.receipt.session!==agent.session)throw denied()
    input.receipt.assertCurrent();fixedRoots(input.roots)
   }
   if(canonical([...agent.inbox.nextTurn,...agent.inbox.nextStep])!==canonical(messages)||ctx.agents.get(agent.id)!==agent||sessions().get(agent.id)!==agent.session)throw denied()
  }
  signal?.throwIfAborted()
  return undefined
 },{global:true,prepend:true})
 const current=(turn:Turn,step?:Step)=>{
  try{target(turn);fixedRoots([...turn.roots]);target(turn);if(turns.get(turn.agent)!==turn||step!==undefined&&turn.step!==step)throw denied();turn.signal.throwIfAborted();step?.signal.throwIfAborted()}
  catch{cancel(turn.agent);throw denied()}
 }
 const actual=(request:Position,stepNumber?:number)=>{
  const turn=turns.get(request.agent),step=turn?.step
  if(!turn||turn.number!==request.turn||turn.signal!==request.signal||stepNumber!==undefined&&(!step||step.number!==stepNumber))throw denied()
  current(turn,stepNumber===undefined?undefined:step);return {turn,step}
 }
 const assertModel=(model:Model)=>{
  try{
   if(!model.active||model.options.signal!==(model.requestSignal??model.turn.signal)||model.turn.step!==model.step)throw denied()
   model.requestSignal?.throwIfAborted()
   model.assertCurrent()
  }
  catch{cancel(model.turn.agent);throw denied()}
 }
 /** 只读官方摘要内部的活跃请求表；purpose、归因事件与调用者复制的 options 不产生证明。 */
 const summaryModel=(options:GenerateOptions):Model|undefined=>{
  const agent=options.sessionId?ctx.agents.get(options.sessionId):undefined,turn=agent?turns.get(agent):undefined
  if(!agent||!turn||!Object.isFrozen(options)||options.signal!==turn.signal)return undefined
  const descriptor=Object.getOwnPropertyDescriptor(BasicCompactionEngine,'summaryRequestOwner')
  if(!descriptor||descriptor.writable!==false||descriptor.configurable!==false||typeof descriptor.value!=='function')return undefined
  const lookup=()=>Reflect.apply(descriptor.value,BasicCompactionEngine,[options]) as unknown
  const proof=lookup()
  if(!proof||typeof proof!=='object'||!Object.isFrozen(proof)||Reflect.get(proof,'options')!==options||Reflect.get(proof,'agent')!==agent||Reflect.get(proof,'session')!==turn.session||Reflect.get(proof,'signal')!==turn.signal)return undefined
  const step=turn.step,roots=[...turn.roots]
  // 官方 pre-step 可能早于 claim；仅接受已取得最终回执、仍在本人原 Inbox 的输入。
  const queued=roots.length?[]:[...agent.inbox.nextTurn,...agent.inbox.nextStep].map(message=>({message,input:pending.get(message)}))
  for(const {input} of queued){
   if(!input||input.receipt.session!==turn.session)throw denied()
   roots.push(...input.roots)
  }
  const assertCurrent=()=>{
   target(turn)
   if(!loopReady||turns.get(agent)!==turn||turn.step!==step||lookup()!==proof)throw denied()
   turn.signal.throwIfAborted()
   for(const {message,input} of queued){
    if(pending.get(message)!==input||![...agent.inbox.nextTurn,...agent.inbox.nextStep].includes(message))throw denied()
   }
   fixedRoots(roots)
   target(turn)
   if(turns.get(agent)!==turn||turn.step!==step||lookup()!==proof)throw denied()
   turn.signal.throwIfAborted()
  }
  assertCurrent()
  const model:Model={turn,step,options,assertCurrent,entered:false,active:false}
  models.set(options,model)
  return model
 }
 /** 只承认固定审核插件正在处理的精确请求，沿当前 SDK 工具执行继承已受理工作。 */
 const reviewModel=(options:GenerateOptions):Model|undefined=>{
  const lookup:unknown=Reflect.get(NativeAutoReview,'autoReviewRequestOwner')
  if(typeof lookup!=='function'||!Object.isFrozen(options))return undefined
  const owner=()=>Reflect.apply(lookup,undefined,[options]) as unknown
  const proof=owner()
  if(!proof||typeof proof!=='object'||!Object.isFrozen(proof)||Reflect.get(proof,'options')!==options)return undefined
  const exec=Reflect.get(proof,'exec') as ToolRunContext|undefined,cause=exec?executions.get(exec):undefined
  if(!cause||Reflect.get(proof,'agent')!==cause.agent||Reflect.get(proof,'session')!==cause.turn.session||Reflect.get(proof,'signal')!==options.signal||options.sessionId!==cause.agent.id||!options.signal)return undefined
  const assertCurrent=()=>{
   options.signal!.throwIfAborted();assertTool(cause)
   if(owner()!==proof||ctx.permissionPresets.current(cause.turn.session)!=='auto')throw denied()
  }
  assertCurrent()
  const model:Model={turn:cause.turn,step:cause.step,options,assertCurrent,entered:false,active:false,requestSignal:options.signal,reviewCallId:JSON.stringify([cause.rootCallId,cause.callId])}
  models.set(options,model);return model
 }
 const assertTool=(cause:ToolCause)=>{
  try{
   const exec=cause.exec
   // 可重入读取和 signal 方法均先于最后许可检查；不从可变 input 重建身份。
   const identity={token:exec.token,agent:exec.agent,callId:exec.callId,rootCallId:exec.rootCallId,name:exec.name,parent:exec.parent,arguments:exec.arguments,signal:exec.signal}
   if(executions.get(exec)!==cause||identity.token!==cause.token||identity.agent!==cause.agent||identity.callId!==cause.callId||identity.rootCallId!==cause.rootCallId||identity.name!==cause.name||identity.parent!==cause.parent||identity.arguments!==cause.arguments)throw denied()
   cause.signal.throwIfAborted();identity.signal.throwIfAborted()
   current(cause.turn,cause.step)
   // 许可回调也可能重入。只读 SDK 原对象的 data descriptor，避免再次调用 getter。
   for(const [key,value] of Object.entries(identity)){
    const descriptor=Object.getOwnPropertyDescriptor(exec,key)
    if(descriptor===undefined?value!==undefined:!Object.hasOwn(descriptor,'value')||descriptor.value!==value)throw denied()
   }
  }catch{cancel(cause.agent);throw denied()}
 }
 const loopPolicy=(request:LoopRequest):void=>{
  const {agent}=request
  if(request.kind==='restore-publish'){
   try{
    if(closed||!loopReady||ctx.agents.get(agent.id)!==agent||sessions().get(agent.id)!==agent.session)throw denied()
    request.signal.throwIfAborted()
    const proof=recovering.get(agent.id)
    if(proof){proof.publish(agent,request.signal);recovering.delete(agent.id)}
    else if(agent.inbox.nextTurn.length||agent.inbox.nextStep.length)throw denied()
    request.signal.throwIfAborted();return
   }catch{cancel(agent);throw denied()}
  }
  if(request.kind==='turn-end'){turns.delete(agent);return}
  if(request.kind==='step-end'){
   const turn=turns.get(agent);if(turn?.number===request.turn&&turn.step?.number===request.step)turn.step=undefined
   return
  }
  try{
   if(closed||!loopReady||ctx.agents.get(agent.id)!==agent||sessions().get(agent.id)!==agent.session)throw denied()
   request.signal.throwIfAborted()
   if(request.kind==='turn-start'){
    if(turns.has(agent))throw denied()
    turns.set(agent,{agent,session:agent.session,number:request.turn,signal:request.signal,roots:new Set(),step:undefined,calculations:[]});projectRuntimeInputHooks(ctx)?.turnStart(agent);return
   }
   if(request.kind==='claim'){
    const turn=turns.get(agent),input=pending.get(request.message)
    if(!turn||turn.number!==request.turn||turn.signal!==request.signal||!input||input.receipt.session!==turn.session)throw denied()
    // claim 仍须核对精确最终回执；同 Session 派生输入只合并其原始授权根。
    input.receipt.assertCurrent();target(turn);pending.delete(request.message)
    for(const root of input.roots)turn.roots.add(root)
    projectRuntimeInputHooks(ctx)?.claim(agent,request.message)
    return
   }
   if(request.kind==='step-start'){
    const {turn}=actual(request)
    if(turn.step!==undefined)throw denied();turn.step={number:request.step,signal:request.signal};return
   }
   const {turn,step}=actual(request,request.step);if(!step)throw denied()
   if(request.kind==='request'){
    const options=request.options
    if(models.has(options)||options.sessionId!==agent.id||options.signal!==step.signal||!Object.isFrozen(options))throw denied()
    models.set(options,{turn,step,options,assertCurrent:()=>current(turn,step),entered:false,active:false});return
   }
   if(request.kind==='tool-prepare'){
    if(planned.has(request.input)||request.input.agent!==agent||request.input.parent!==undefined||request.input.signal!==step.signal)throw denied()
    planned.set(request.input,{turn,step});return
   }
   const cause=executions.get(request.exec)
   if(!cause||cause.turn!==turn||cause.step!==step)throw denied()
   assertTool(cause)
   const identity=nativeInputIdentity(request.context)
   if(!request.result.additionalContexts?.includes(request.context)||acceptedIds.get(turn.session)?.has(identity.messageId))throw denied()
   let publishing=true
   const captured=[...turn.roots]
   const lease=Object.freeze({
    assertCurrent(){if(!publishing)throw denied();assertTool(cause)},
    assertContinuationCurrent(){fixedRoots(captured)},
   })
   const previous=contextPublication,publication:ContextPublication={session:turn.session,identity,roots:captured,accepted:false}
   contextPublication=publication
   try{
    publishContinuation(agent,request.context,lease,request.publish)
    if(!publication.accepted)throw denied()
   }finally{publishing=false;contextPublication=previous}
  }catch{cancel(agent);throw denied()}
 }
 const toolPolicy=(request:ToolRequest):void=>{
  if(admitNativeResourceCleanup(ctx,request))return
  if(request.kind==='body-end'){
   const cause=executions.get(request.exec);if(cause)cause.active=false
   return
  }
  const {exec}=request,registered=executions.get(exec),agent=registered?.agent??exec.agent
  if(!agent)return
  try{
   if(request.kind==='create'){
    let origin=planned.get(request.input)
    if(origin)planned.delete(request.input)
    else{
     const parent=activeTool.getStore()
     if(!parent||!parent.active||request.input.agent!==parent.agent||request.input.parent!==parent.token||request.input.rootCallId!==parent.rootCallId)throw denied()
     assertTool(parent);origin={turn:parent.turn,step:parent.step}
    }
    if(executions.has(exec)||exec.agent!==request.input.agent||exec.callId!==request.input.callId||exec.name!==request.input.name||exec.parent!==request.input.parent||exec.rootCallId!==(request.input.rootCallId??request.input.callId)||canonical(exec.arguments)!==canonical(request.input.arguments))throw denied()
    const cause:ToolCause={...origin,exec,signal:request.input.signal,parent:exec.parent,token:exec.token,agent,callId:exec.callId,rootCallId:exec.rootCallId,name:exec.name,arguments:exec.arguments,active:false}
    executions.set(exec,cause);assertTool(cause);return
   }
   const cause=registered;if(!cause||cause.active)throw denied()
   assertTool(cause);cause.active=true
  }catch{cancel(agent);throw denied()}
 }
 install(ctx.llm,'requireStreamAdmission','installStreamAdmission',(options:Readonly<GenerateOptions>)=>{
  const auxiliary=auxiliaryModels.get(options)
  if(auxiliary){if(!auxiliary.active)throw denied();auxiliary.assertCurrent();return}
  const model=models.get(options);if(!model)throw denied();assertModel(model)
 })
 install(ctx.tools,'requireWorkAdmission','installWorkAdmission',toolPolicy)
 // 在官方 Service 就绪后安装唯一私有 Loop 回调；输入在此之前维持关闭。
 const loopInjection=ctx.inject(['agentLoop','sessionProjections'],child=>{
  try{
   const loop=Reflect.get(child,'agentLoop') as object,loopIdentity=Reflect.get(loop,'runtime') as unknown
   if(checkpoint)install(loop,'requireInputCheckpoint','installInputCheckpoint',async(request:Omit<NativeInputCheckpointInput,'assertCurrent'|'roots'>)=>{
    const turn=turns.get(request.agent),inputs=request.messages.map(message=>pending.get(message))
    const assertCurrent=()=>{
     try{
      if(!turn||turns.get(request.agent)!==turn||turn.number!==request.turn||turn.signal!==request.signal||inputs.length===0)throw denied()
      target(turn);request.signal.throwIfAborted()
      for(let index=0;index<inputs.length;index++){
       const input=inputs[index],message=request.messages[index]
       if(!input||!message||pending.get(message)!==input||input.receipt.session!==turn.session||canonical(request.snapshot.events[input.receipt.event.seq])!==canonical(input.receipt.event))throw denied()
       input.receipt.assertCurrent();fixedRoots(input.roots)
      }
      target(turn);request.signal.throwIfAborted()
     }catch{cancel(request.agent);throw denied()}
    }
    assertCurrent()
    const roots=rootIdentities(inputs.flatMap(input=>input?.roots??[]))
    await checkpoint(Object.freeze({...request,roots,assertCurrent}))
    assertCurrent()
    return Object.freeze({assertCurrent})
   })
   if(progress)install(loop,'requireProgressCheckpoint','installProgressCheckpoint',async(request:Omit<NativeProgressCheckpointInput,'assertCurrent'|'roots'>)=>{
    const turn=turns.get(request.agent),step=turn?.step
    const terminal=request.phase==='turn-end',end=request.snapshot.events.at(-1)
    const assertCurrent=()=>{
     try{
      if(!turn||turn.number!==request.turn||turn.signal!==request.signal||turns.get(request.agent)!==turn||turn.step!==step)throw denied()
      if(terminal){
       // 终态只持久化已发生的收尾；不重新授予领取、模型、工具或上下文发布许可。
       target(turn)
       if(end?.type!=='turn/end'||end.data.turn!==request.turn||canonical(readSessionEvents(turn.session).find(event=>event.seq===end.seq))!==canonical(end))throw denied()
      }else{current(turn,step);request.signal.throwIfAborted()}
     }catch{cancel(request.agent);throw denied()}
    }
    assertCurrent()
    const roots=rootIdentities([...turn!.roots],terminal)
    await progress(Object.freeze({...request,roots,assertCurrent}))
    assertCurrent();return Object.freeze({assertCurrent})
   })
   install(loop,'requireRestoreAdmission','installRestoreAdmission',async(request:RestoreRequest)=>{
    // 未发布的载体通过官方投影读取 Inbox；不生成无关客户端视图或新的受理证明。
    const cold=Session.create(SessionId(request.sessionId),request.events,request.header,SessionLogOffset(request.inheritedEventCount))
    const inbox=child.sessionProjections.stateOf(cold,'inbox')
    if(!inbox)throw denied()
    const assertOwner=()=>{
     const currentLoop=ctx.get('agentLoop') as object|undefined
     const currentIdentity=currentLoop===undefined?undefined:Reflect.get(currentLoop,'runtime') as unknown
     request.signal.throwIfAborted()
     if(closed||!loopReady||currentIdentity!==loopIdentity)throw denied()
     if(request.liveAgent&&(ctx.agents.get(request.sessionId as Agent['id'])!==request.liveAgent||sessions().get(request.sessionId as Agent['id'])!==request.liveAgent.session))throw denied()
    }
    assertOwner()
    // 空闲日志可读，但本证明不能授权任何新输入。派生 next-step 必须另有持久因果协议。
    if(!inbox['next-turn'].length&&!inbox['next-step'].length)return Object.freeze({assertCurrent:assertOwner})
    if(!restore||recovering.has(request.sessionId))throw denied()
    const snapshot=Object.freeze({header:request.header,events:request.events,inheritedEventCount:request.inheritedEventCount})
    const dataCandidate=nativeInputRecoveryCandidate({snapshot,inbox})
    if(!dataCandidate||dataCandidate.sessionId!==request.sessionId)throw denied()
    const {messages,roots,acceptedEvents:events}=dataCandidate,signal=AbortSignal.any([request.signal,recoveryAbort.signal])
    const candidate=Object.freeze({sessionId:request.sessionId,snapshot,messages,signal})
    // 能力拒绝只影响这一会话，先于商业历史票据核验；不能把高级到期误判为历史损坏。
    const capabilities=await restoreCapabilities?.(request.sessionId)
    assertOwner();capabilities?.assertCurrent()
    let onAbort:()=>void=()=>{}
    const aborted=new Promise<never>((_resolve,reject)=>{onAbort=()=>reject(denied());signal.addEventListener('abort',onAbort,{once:true})})
    let lease:Awaited<ReturnType<NativeInputRestore>>
    try{signal.throwIfAborted();lease=await Promise.race([Promise.resolve().then(()=>restore(candidate)),aborted])}
    finally{signal.removeEventListener('abort',onAbort)}
    assertOwner();signal.throwIfAborted()
    if(!lease||!Object.isFrozen(lease))throw denied()
    const assertion:unknown=Object.getOwnPropertyDescriptor(lease,'assertCurrent')?.value,granted:unknown=Object.getOwnPropertyDescriptor(lease,'roots')?.value
    if(typeof assertion!=='function'||!Array.isArray(granted)||!Object.isFrozen(granted)||granted.some(root=>!root||!Object.isFrozen(root))||granted.length!==roots.length||new Set(granted.map(canonical)).size!==roots.length||canonical(granted.map(canonical).sort())!==canonical(roots.map(canonical).sort()))throw denied()
    if(lease.inheritedRoots!==undefined&&(!Array.isArray(lease.inheritedRoots)||!Object.isFrozen(lease.inheritedRoots)||lease.inheritedRoots.some(root=>!Object.isFrozen(root))||messages.length!==1||messages[0]!.source.kind!=='plugin:teloa.session-continuation'))throw denied()
    let bound:Agent|undefined,published=false
    const assertCurrent=()=>{
     assertOwner();signal.throwIfAborted()
     if(capabilities)(published?(capabilities.assertContinuationCurrent??capabilities.assertCurrent):capabilities.assertCurrent)()
     const returned:unknown=Reflect.apply(assertion,lease,[])
     if(returned!==undefined){void Promise.resolve(returned).catch(()=>{});throw denied()}
     assertOwner();signal.throwIfAborted()
     if(bound&&(ctx.agents.get(bound.id)!==bound||sessions().get(bound.id)!==bound.session))throw denied()
    }
    assertCurrent()
    const proof={publish(agent:Agent,publishSignal?:AbortSignal){
     assertCurrent();publishSignal?.throwIfAborted()
     if(published||ctx.agents.get(agent.id)!==agent||sessions().get(agent.id)!==agent.session||agent.id!==request.sessionId||canonical(agent.session.header)!==canonical(request.header)||agent.session.inheritedEventCount!==request.inheritedEventCount)throw denied()
     if(request.liveAgent&&agent!==request.liveAgent)throw denied()
     const actual=readSessionEvents(agent.session),suffix=actual.slice(request.events.length),closers=request.liveAgent?[]:interruptedTurnClosers(request.events)
     if(canonical(actual.slice(0,request.events.length))!==canonical(request.events)||suffix.length<closers.length||suffix.length>closers.length+1)throw denied()
     if(request.liveAgent&&suffix.length)throw denied()
     if(canonical(suffix.slice(0,closers.length))!==canonical(closers))throw denied()
     if(suffix.length>closers.length&&(suffix.at(-1)?.type!=='session/end-seed'||canonical(suffix.at(-1)?.data)!=='{}'))throw denied()
     const actualMessages=agent.inbox.nextTurn
     if(agent.inbox.nextStep.length||canonical(actualMessages)!==canonical(messages))throw denied()
     assertCurrent();publishSignal?.throwIfAborted()
     const ids=new Set<string>(),commits:Array<()=>void>=[]
     for(let index=0;index<actualMessages.length;index++){
      const message=actualMessages[index]!,event=readSessionEvents(agent.session).find(event=>event.seq===events[index]!.seq)
      if(!event||canonical(event)!==canonical(events[index]))throw denied()
      const receipt:InputCause=Object.freeze({session:agent.session,event,assertCurrent})
      const input={receipt,roots:lease.inheritedRoots?persistedCauses(agent,lease.inheritedRoots,assertCurrent):[receipt]},previous=acceptedInputs.get(agent.session)?.get(message.id)
      // 同一实际writer的显式恢复只重绑原队列对象和精确原受理事件；旧许可失效不能要求再次投递。
      let commit:()=>void
      if(request.liveAgent&&previous){
       if(pending.get(message)!==previous||previous.receipt.session!==agent.session||canonical(previous.receipt.event)!==canonical(event))throw denied()
       commit=()=>{pending.set(message,input);acceptedInputs.get(agent.session)!.set(message.id,input)}
      }else{
       commit=prepareRemember(message,input)
       if(!request.liveAgent)projectRuntimeInputHooks(ctx)?.accepted(agent,message)
      }
      commits.push(commit);ids.add(message.id)
     }
     assertCurrent();publishSignal?.throwIfAborted()
     bound=agent;published=true
     for(const commit of commits)commit()
     acceptedIds.set(agent.session,ids)
    }}
    recovering.set(request.sessionId,proof)
    request.signal.addEventListener('abort',()=>{if(recovering.get(request.sessionId)===proof)recovering.delete(request.sessionId)},{once:true})
    // 官方 Loop 在真实恢复完成并释放临时 owner 后唤醒原 Inbox；不新增 steer 输入。
    return Object.freeze({assertCurrent,...!request.liveAgent&&lease.deferWake===true?{}:{wakePending:true}})
   })
   install(loop,'requireWorkAdmission','installWorkAdmission',loopPolicy);loopReady=true
  }
  catch{closed=true;for(const agent of turns.keys())cancel(agent);throw denied()}
  return ()=>{loopReady=false}
 })
 ctx.on('llm/stream',async function*(options,next):AsyncIterable<StreamChunk>{
  const auxiliary=auxiliaryModels.get(options)
  if(auxiliary){
   if(auxiliary.entered)throw denied()
   auxiliary.entered=true;auxiliary.active=true
   try{auxiliary.assertCurrent();for await(const chunk of next()){auxiliary.assertCurrent();if(chunk.type==='tool-call-delta'||chunk.type==='block-start'&&chunk.blockType==='tool-call'||chunk.type==='block-end'&&chunk.block.type==='tool-call')throw denied();yield chunk}}
   finally{auxiliary.active=false}
   return
  }
  const model=models.get(options)??summaryModel(options)??reviewModel(options)
  if(!model||model.entered)throw denied()
  model.entered=true;model.active=true
  try{assertModel(model);for await(const chunk of next()){assertModel(model);yield chunk}}
  finally{model.active=false}
 },{global:true,prepend:true})
 ctx.on('tools/execute',async(exec,next)=>{
  // 已有资源的回收没有新工作或父工具权限，不向其工具体传播热执行 scope。
  if(enterNativeResourceCleanup(ctx,exec))return activeTool.exit(next)
  const cause=executions.get(exec as ToolRunContext)
  if(!cause){if(!exec.agent)return next();throw denied()}
  assertTool(cause)
  await projectRuntimeInputHooks(ctx)?.assertTool(exec as ToolRunContext)
  assertTool(cause)
  return activeTool.run(cause,next)
 },{global:true,prepend:true})
 // 只登记实际执行对象的最终成功回执；日志里同名工具或旧轮次不能产生证明。
 ctx.on('tools/result',(exec,result)=>{
  const cause=executions.get(exec as ToolRunContext)
  if(!cause||result.isError||!/^(?:bash|python|run_code|calculate|calculator)$/.test(cause.name)||!cause.turn.roots.size||[...cause.turn.roots].some(root=>!root.ordinary))return
  assertTool(cause)
  cause.turn.calculations.push({name:cause.name,arguments:structuredClone(cause.arguments),text:result.content.filter(block=>block.type==='text').map(block=>block.text).join('\n').slice(0,64000)})
  if(cause.turn.calculations.length>64)cause.turn.calculations.shift()
 },{global:true})
 ctx.on('agent/pre-step',async(payload,next)=>{
  const turn=turns.get(payload.agent)
  if(turn?.arithmeticReview&&++turn.arithmeticReview.requests>4)throw new WorkError('teloa/conflict','本轮算术核验未在限定步骤内完成，结果仍待核对。')
  return next()
 },{global:true})
 ctx.on('agent/turn-stopping',({agent,turn:turnNumber,signal})=>{
  const turn=turns.get(agent)
  if(!turn||turn.number!==turnNumber||turn.signal!==signal||!turn.roots.size||[...turn.roots].some(root=>!root.ordinary||root.session!==turn.session))return
  current(turn)
  if(agent.inbox.nextStep.length||agent.inbox.nextTurn.length)return
  const events=readSessionEvents(turn.session),latest=[...events].reverse(),start=latest.find(event=>event.type==='turn/start'&&event.data.turn===turnNumber)
  if(!start)return
  const answer=latest.find(event=>event.type==='assistant/message'&&event.seq>start.seq)
  if(answer?.type!=='assistant/message'||answer.data.interrupted)return
  const input=[...turn.roots].flatMap(root=>root.event.type==='agent/inbox/spliced'?root.event.data.inserted.flatMap(message=>message.content.filter(block=>block.type==='text').map(block=>block.text)):[]).join('\n')
  const result=assessArithmetic(input,answer.data.message.content.filter(block=>block.type==='text').map(block=>block.text).join('\n'),turn.calculations)
  if(result==='none'||result==='verified'||result==='unverified')return
  if(turn.arithmeticReview)throw new WorkError('teloa/conflict','本轮算术结论尚未取得一致的实际核验，结果仍待核对；不能作为已完成成果。')
  turn.arithmeticReview={requests:0}
  const message=createUserMessage({source:{kind:'plugin:teloa.arithmetic-verification',form:'notice',summary:'算术结论需要实际核验'},content:[{type:'text',text:'This turn contains a derived arithmetic conclusion without matching successful calculation evidence, or an inconsistent equation. Verify the original inputs using an actually authorized calculation tool, then make the complete answer consistent with its actual result. For code-based verification, use one side-effect-free Python print of a pure arithmetic expression with scalar-only stdout; use separate invocations for separate results. Multi-statement programs, variables, labels and additional output cannot establish this bounded receipt check. This is one bounded verification opportunity, not a new task or permission grant. Preserve the current model and reasoning setting. Respect all owner restrictions, including NoCode and denied tools; do not seek wider access or unrelated sources. If verification is unavailable, clearly state that the calculation remains unverified or unknown instead of claiming completion.'}]})
  const captured=[...turn.roots],identity=nativeInputIdentity(message)
  const lease=Object.freeze({assertCurrent:()=>current(turn),assertContinuationCurrent:()=>fixedRoots(captured)})
  const previous=contextPublication,publication:ContextPublication={session:turn.session,identity,roots:captured,accepted:false}
  contextPublication=publication
  try{publishContinuation(agent,message,lease,()=>agent.steer(message));if(!publication.accepted)throw denied()}
  finally{contextPublication=previous}
 },{global:true})
 installed.add(ctx)
 const assertReady=():void=>{if(closed||!loopReady)throw denied()}
 return Object.freeze({
  publishActiveContinuation(agent:Agent,message:UserMessage,submit:()=>void):void{
   const turn=turns.get(agent);if(!turn||!turn.roots.size)throw denied();current(turn)
   const previous=contextPublication,publication:ContextPublication={session:turn.session,identity:nativeInputIdentity(message),roots:[...turn.roots],accepted:false}
   contextPublication=publication
   try{submit();if(!publication.accepted)throw denied()}finally{contextPublication=previous}
  },
  /** 只有宿主持久票据口可调用；精确原受理根绑定新真实Inbox回执，历史事件不重放。 */
  publishPersistedContinuation(agent:Agent,message:UserMessage,proof:{snapshot:NativeCheckpointSnapshot;roots:readonly NativeInputRoot[];lease:WorkAccessLease},submit:()=>void):void{
   proof.lease.assertCurrent()
   const actual=readSessionEvents(agent.session),saved=proof.snapshot
   if(saved.header.id!==agent.id||saved.inheritedEventCount!==0||canonical(actual.slice(0,saved.events.length))!==canonical(saved.events))throw denied()
   const suffix=actual.slice(saved.events.length),closers=interruptedTurnClosers(saved.events)
   const endSeed=suffix.at(-1),expected=endSeed?.type==='session/end-seed'&&canonical(endSeed.data)==='{}'?[...closers,endSeed]:closers
   if(suffix.length&&canonical(suffix)!==canonical(expected))throw denied()
   const roots=persistedCauses(agent,proof.roots,()=>proof.lease.assertCurrent()),previous=contextPublication
   const publication:ContextPublication={session:agent.session,identity:nativeInputIdentity(message),roots,accepted:false}
   contextPublication=publication
   try{submit();if(!publication.accepted)throw denied()}finally{contextPublication=previous}
  },
  assertReady,
  /** 仅投影当前真实受理根，不能凭类型、摘要、复制的 Agent 或冷日志重建继承证明。 */
  readReviewState(agent:Agent,requestId:string,admittedGroupAppendRequestIds:ReadonlySet<string>=new Set()):Readonly<{continuationMessageIds:readonly string[];pendingJobCompletion:boolean;pendingInput:boolean}>{
   const turn=turns.get(agent)
   if(!turn||!requestId)throw denied()
   target(turn);fixedRoots([...turn.roots])
   // 只由宿主传入本 Run 持久登记的群追加请求；真实受理根、现行许可仍逐项核对。
   const groupAppends=new Set(admittedGroupAppendRequestIds)
   if([...groupAppends].some(id=>typeof id!=='string'||!id.trim()||id.length>128))throw denied()
   const owns=(root:InputCause)=>{
    if(root.session!==turn.session||root.event.type!=='agent/inbox/spliced'||root.event.data.inserted.length!==1)return false
    const message=root.event.data.inserted[0]!
    const rpcId=Reflect.get(message.source,'rpcId')
    return message.source.kind==='user'&&(rpcId===requestId||typeof rpcId==='string'&&groupAppends.has(rpcId))
   }
   if(!turn.roots.size||[...turn.roots].some(root=>!owns(root)))throw denied()
   const fixed=(cause:InputCause)=>{
    cause.assertCurrent()
    if(cause.session!==turn.session||canonical(readSessionEvents(turn.session).find(event=>event.seq===cause.event.seq))!==canonical(cause.event))throw denied()
   }
   const ids:string[]=[]
   for(const [id,input] of acceptedInputs.get(turn.session)??[]){
    if(input.roots.length===0||input.roots.some(root=>!turn.roots.has(root)))continue
    fixed(input.receipt);for(const root of input.roots)fixed(root)
    const event=input.receipt.event
    if(event.type!=='agent/inbox/spliced'||event.data.inserted.length!==1||event.data.inserted[0]!.id!==id)throw denied()
    const source=event.data.inserted[0]!.source
    if(!input.roots.includes(input.receipt)||source.kind==='user'&&groupAppends.has(String(Reflect.get(source,'rpcId'))))ids.push(id)
   }
   let pendingJobCompletion=false
   for(const [id,entry] of jobs){
    if(entry.agent!==agent||entry.session!==turn.session||entry.consumed)continue
    fixedRoots(entry.roots)
    if(entry.roots.some(root=>!turn.roots.has(root)))throw denied()
    const job=entry.registry.get(id,agent.id)
    if(['completed','failed','killed'].includes(job.status))pendingJobCompletion=true
   }
   target(turn)
   return Object.freeze({continuationMessageIds:Object.freeze(ids),pendingJobCompletion,pendingInput:agent.inbox.nextTurn.length>0||agent.inbox.nextStep.length>0})
  },
  async whenReady():Promise<void>{
   // Cordis inject 即使依赖已存在也异步启动；缺依赖时 await 会直接结束，随后保持拒绝。
   try{await loopInjection.await()}catch{throw denied()}
   assertReady()
  },
  hasPendingJobCompletion(sessionId:string):boolean{
   for(const [id,entry] of jobs){
    if(entry.agent.id!==sessionId||entry.consumed)continue
    try{
     fixedRoots(entry.roots)
     if(ctx.agents.get(entry.agent.id)!==entry.agent)throw denied()
     const job=entry.registry.get(id,entry.agent.id)
     if(['completed','failed','killed'].includes(job.status))return true
    }catch{entry.consumed=true}
   }
   return false
  },
  jobCompletionDecision(job:JobView,notify:boolean):void{
   const entry=jobs.get(job.id);if(!entry)return
   const actualJob=entry.registry.get(job.id,entry.agent.id)
   if(job.owner!==entry.agent.id||job.startedAt!==entry.startedAt||actualJob.owner!==job.owner||actualJob.status!==job.status||actualJob.finishedAt!==job.finishedAt||!['completed','failed','killed'].includes(job.status))throw denied()
   // 官方已被 job_output 等实际收集或已被模型取消；不会再发布通知，因此没有待受理工作。
   entry.notification=notify;if(!notify)entry.consumed=true
  },
  hasCancelledJobCompletion(sessionId:string):boolean{
   return [...jobs].some(([id,entry])=>{if(entry.agent.id!==sessionId||!entry.cancelled)return false;try{return ['completed','failed','killed'].includes(entry.registry.get(id,entry.agent.id).status)}catch{return false}})
  },
  cancelJobCompletions(sessionId:string):void{for(const entry of jobs.values())if(entry.agent.id===sessionId&&!entry.published&&entry.notification!==false){entry.cancelled=true;entry.consumed=true;entry.abort.abort(denied())}},
  async withJobCompletion(candidate:NativeJobCompletion,additionalLease:(signal:AbortSignal)=>Promise<WorkAccessLease|null>,publish:()=>void,signal:AbortSignal):Promise<void>{
   const entry=jobs.get(candidate.job.id)
   if(!entry||entry.inFlight||entry.consumed||candidate.agent!==entry.agent||candidate.message.source.kind!=='tool-jobs')throw denied()
   entry.inFlight=true
   const currentSignal=AbortSignal.any([signal,entry.abort.signal,recoveryAbort.signal])
   let publication:ContextPublication|undefined
   try{
    const assertCurrent=()=>{currentSignal.throwIfAborted();jobCurrent(entry,candidate.job)}
    assertCurrent()
    const extra=await additionalLease(currentSignal);assertCurrent();extra?.assertCurrent()
    const identity=nativeInputIdentity(candidate.message)
    if(acceptedIds.get(entry.session)?.has(identity.messageId))throw denied()
    const lease=Object.freeze({assertCurrent(){assertCurrent();extra?.assertCurrent()},assertContinuationCurrent(){fixedRoots(entry.roots);(extra?.assertContinuationCurrent??extra?.assertCurrent)?.call(extra)}})
    const previous=contextPublication
    publication={session:entry.session,identity,roots:entry.roots,accepted:false};contextPublication=publication
    try{publishContinuation(entry.agent,candidate.message,lease,publish);if(!publication.accepted)throw denied()}
    finally{contextPublication=previous}
   }finally{
    // 实际已提交的通知不重发；明确拒绝也不能让停止/结项永久等待通知。
    entry.published=publication?.accepted===true;entry.consumed=true;entry.inFlight=false
   }
  },
  accept(receipt:NativeInputAcceptance,ordinary=false):void{
   assertNativeInputAcceptanceCurrent(receipt)
   const {session,event}=receipt,agent=ctx.agents.get(session.id)
   if(closed||!loopReady||received.has(receipt)||!agent||agent.session!==session||sessions().get(session.id)!==session||event.type!=='agent/inbox/spliced'||event.data.inserted.length!==1)throw denied()
   const message=event.data.inserted[0]!,publication=contextPublication
   if(publication){
    const identity=nativeInputIdentity(message)
    if(publication.accepted||publication.session!==session||publication.identity.messageId!==identity.messageId||publication.identity.payloadSha256!==identity.payloadSha256)throw denied()
   }
   // child 首次输入跨 Session，保留它自己的不可伪造回执；不按 source/lineage 授权。
   const cause:InputCause=Object.freeze({session,event,assertCurrent:()=>assertNativeInputAcceptanceCurrent(receipt),ordinary})
   const input={receipt:cause,roots:publication?.roots??[cause]}
   const commit=prepareRemember(message,input)
   projectRuntimeInputHooks(ctx)?.accepted(agent,message,publication!==undefined)
   commit();received.add(receipt)
   const ids=acceptedIds.get(session)??new Set<string>();ids.add(message.id);acceptedIds.set(session,ids)
   if(publication)publication.accepted=true
  },
  /** 捕获真实工具的原受理根；后台通知仍属于原工作，不能成为新的根。 */
  captureToolCompletion(sender:Agent){
   if(isNativeResourceCleanupScope())throw denied()
   const cause=activeTool.getStore();if(!cause)return
   if(!cause.active||cause.agent!==sender)throw denied();assertTool(cause)
   const roots=Object.freeze([...cause.turn.roots])
   let published=false
   return (agent:Agent,message:UserMessage,submit:()=>void):void=>{
    fixedRoots(roots)
    const identity=nativeInputIdentity(message)
    if(published||acceptedIds.get(agent.session)?.has(identity.messageId))throw denied()
    const lease=Object.freeze({assertCurrent:()=>fixedRoots(roots),assertContinuationCurrent:()=>fixedRoots(roots)})
    const previous=contextPublication,publication:ContextPublication={session:agent.session,identity,roots,accepted:false}
    contextPublication=publication
    try{publishContinuation(agent,message,lease,submit);if(!publication.accepted)throw denied()}
    finally{published=publication.accepted;contextPublication=previous}
   }
  },
  currentToolLease(sender:Agent):WorkAccessLease|undefined{
   if(isNativeResourceCleanupScope())throw denied()
   const cause=activeTool.getStore();if(!cause)return
   if(!cause.active||cause.agent!==sender)throw denied();assertTool(cause)
   const captured=[...cause.turn.roots]
   return Object.freeze({
    assertCurrent(){if(activeTool.getStore()!==cause||!cause.active)throw denied();assertTool(cause)},
    assertContinuationCurrent(){fixedRoots(captured)},
   })
  },
  /** 只读此真实工具的受理根；工具参数、通知文本与历史提及不能覆盖本人本次选择。 */
  harnessDirective(exec:ToolExecution){
   const cause=executions.get(exec as ToolRunContext);if(!cause||exec.agent!==cause.agent)throw denied()
   assertTool(cause)
   const roots=[...cause.turn.roots].filter(root=>root.session===cause.turn.session).sort((a,b)=>b.event.seq-a.event.seq)
   for(const root of roots){
    const event=root.event
    if(event.type!=='agent/inbox/spliced'||event.data.inserted.length!==1)continue
    const message=event.data.inserted[0]!
    if(message.source.kind==='user')return parseHarnessDirective(message.content.filter(block=>block.type==='text').map(block=>block.text).join('\n'))
   }
   return parseHarnessDirective('')
  },
  /** 只返回当前真实 request 对象的执行位置；归因字符串或复制 options 不能产生证明。 */
  modelPosition(options:GenerateOptions):Readonly<{sessionId:string;turn:number;step:number;reviewCallId?:string}>|null{
   const model=models.get(options);if(!model)return null
   if(!model.active)throw denied();assertModel(model)
   return Object.freeze({sessionId:model.turn.agent.id,turn:model.turn.number,step:model.step?.number??0,...(model.reviewCallId?{reviewCallId:model.reviewCallId}:{})})
  },
  /** 只取消仍活动的精确请求所属轮次；迟到的耗时检查不能中止下一轮人工输入。 */
  cancelModel(options:GenerateOptions,reason:string):boolean{
   const model=models.get(options)
   if(!model?.active||closed||ctx.agents.get(model.turn.agent.id)!==model.turn.agent||model.turn.agent.session!==model.turn.session||sessions().get(model.turn.agent.id)!==model.turn.session||turns.get(model.turn.agent)!==model.turn||model.turn.step!==model.step||model.turn.signal.aborted||model.requestSignal?.aborted||options.signal!==(model.requestSignal??model.turn.signal))return false
   if(typeof reason!=='string'||!reason.trim()||reason.length>256)throw denied()
   model.turn.agent.cancel({kind:'hook',reason},{keepInbox:true});return true
  },
  /** 仅给宿主预算中间层识别已经持独立预算的精确辅助 request；不会返回或创建证明。 */
  hasAuxiliaryModelAdmission(options:Readonly<GenerateOptions>):boolean{const proof=auxiliaryModels.get(options);if(!proof)return false;proof.assertCurrent();return true},
  /** 无工具辅助调用只接受宿主真实持久来源与一次性精确 request；不伪造 Loop 位置。 */
  async *withAuxiliaryModel(input:NativeAuxiliaryModelInput,dispatch:()=>AsyncIterable<StreamChunk>):AsyncIterable<StreamChunk>{
   const {source,options,lease}=input
   if(closed||!loopReady||typeof dispatch!=='function'||!source||Object.values(source).some(value=>typeof value!=='string'||!value||value.length>256)||options.sessionId!==source.sessionId||!Object.isFrozen(options)||!Array.isArray(options.messages)||!Object.isFrozen(options.messages)||options.messages.some(message=>!Object.isFrozen(message)||!Object.isFrozen(message.content))||options.tools!==undefined||options.toolHistory!==undefined||isAgentLoopRequest(options as GenerateOptions)||models.has(options as GenerateOptions)||usedAuxiliary.has(options))throw denied()
   const assertion=Object.getOwnPropertyDescriptor(lease,'assertCurrent')?.value as unknown
   if(!Object.isFrozen(lease)||typeof assertion!=='function')throw denied()
   const assertCurrent=()=>{
    if(closed||!loopReady)throw denied();options.signal?.throwIfAborted()
    const returned:unknown=Reflect.apply(assertion,lease,[])
    if(returned!==undefined){void Promise.resolve(returned).catch(()=>{});throw denied()}
   }
   assertCurrent()
   usedAuxiliary.add(options)
   // 冷读不会激活来源会话或重发输入；必须是原会话自有的真实人工 append 消息。
   const live=sessions().get(SessionId(source.sessionId))
   const snapshot=live?{events:readSessionEvents(live),inheritedEventCount:live.inheritedEventCount}:await ctx.sessionController.inspect(SessionId(source.sessionId),options.signal)
   assertCurrent()
   const matches=snapshot.events.filter(event=>event.type==='user/message'&&event.surfaceOp==='append'&&event.data.id===source.messageId&&event.data.source.kind==='user')
   if(matches.length!==1||matches[0]!.seq<snapshot.inheritedEventCount)throw denied()
   const message=matches[0]!
   if(message.type!=='user/message'||!snapshot.events.some(event=>event.type==='agent/inbox/spliced'&&event.seq>=snapshot.inheritedEventCount&&event.seq<message.seq&&event.data.inserted.length===1&&canonical(event.data.inserted[0])===canonical(message.data)))throw denied()
   const proof={entered:false,active:false,assertCurrent}
   auxiliaryModels.set(options,proof)
   try{assertCurrent();yield* dispatch();if(!proof.entered)throw denied();assertCurrent()}
   finally{proof.active=false;auxiliaryModels.delete(options)}
  },
  close():void{closed=true;recoveryAbort.abort(denied());recovering.clear();jobs.clear();for(const agent of turns.keys())cancel(agent);turns.clear()},
 })
}
