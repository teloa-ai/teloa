import {createHash} from 'node:crypto'
import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import type {UserMessage} from '@deepseek-ai/dsh-session'
import {TeamNativeWorkService,type TeamNativeActor,type TeamNativeEvidence,type TeamNativeRoot,type WorkAccessLease} from '@teloa/backend'
import {WorkError} from '@teloa/contract'
import {assertNativeInputAcceptanceCurrent,assertNativeInputDiscardCurrent,nativeInputIdentity,type NativeInputAcceptance,type NativeInputDiscard} from './native-input-access.ts'
import type {NativeInputCheckpointInput,NativeProgressCheckpointInput} from './native-input-checkpoint.ts'
type Db=Parameters<Parameters<TeamNativeWorkService['reserve']>[2]>[0]

export type TeamNativeAdmission=WorkAccessLease&{accepted:(receipt:NativeInputAcceptance)=>void;finish:()=>Promise<void>}
export type TeamNativeWorkHost={
 acquire:(agent:Agent,message:UserMessage,producer:string,signal?:AbortSignal)=>Promise<TeamNativeAdmission|null>
 checkpoint:(input:NativeInputCheckpointInput|NativeProgressCheckpointInput)=>Promise<void>
 restore:(roots:readonly TeamNativeRoot[])=>Promise<WorkAccessLease|null>
 discard:(receipt:NativeInputDiscard)=>void
 flush:()=>Promise<void>
 close:()=>void|Promise<void>
}
export type TeamNativeWorkHostPorts={
 owner:string;runtimeId:string;service:TeamNativeWorkService
 inspect:(db:Db,agent:Agent,message:UserMessage|undefined,producer:string)=>Promise<TeamNativeActor|null>
 outstanding:(agent:Agent)=>boolean|Promise<boolean>
 report?:()=>void
}
const denied=()=>new WorkError('teloa/conflict','原生工作归属或受理回执已变化，请核对原会话。')
const unavailable=()=>new WorkError('teloa/session-unavailable','原生队列变更尚未持久保存，暂不能结清工作。')
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const teamNativeWorkHost=(ctx:Context):TeamNativeWorkHost|undefined=>ctx.get('teloaTeamNativeWork' as never) as TeamNativeWorkHost|undefined

/** 真实最终 append 回执和官方持久检查点是唯一收尾依据；公开事件和 Agent 空闲状态不产生完成事实。 */
export function createTeamNativeWorkHost(ctx:Context,ports:TeamNativeWorkHostPorts):TeamNativeWorkHost{
 let closed=false
 const writes=new Map<Promise<void>,string>(),writeErrors=new Map<string,unknown>()
 const permits=new Map<string,{settled:boolean}>(),turns=new WeakMap<Agent,{turn:number;required:boolean;roots:Map<string,import('@teloa/backend').TeamNativeRoot>}>()
 const key=(session:string,message:string,hash:string)=>JSON.stringify([session,message,hash])
 const target=(agent:Agent)=>{if(closed||ctx.agents.get(agent.id)!==agent)throw denied()}
 const flush=async(sessionId?:string)=>{await Promise.all([...writes].filter(([,id])=>sessionId===undefined||id===sessionId).map(([writing])=>writing));const failed=sessionId===undefined?writeErrors.values().next().value:writeErrors.get(sessionId);if(failed)throw failed}
 return {
  discard(receipt){
   assertNativeInputDiscardCurrent(receipt);if(closed)throw denied()
   const roots=receipt.removed.map(message=>{const rpcId=Reflect.get(message.source,'rpcId'),identity=nativeInputIdentity(message,typeof rpcId==='string'?rpcId:undefined);return {sessionId:receipt.session.id,...identity,nativeRequestId:identity.nativeRequestId??null}})
   for(const root of roots){const id=key(root.sessionId,root.messageId,root.payloadSha256),permit=permits.get(id);if(permit){permit.settled=true;permits.delete(id)}}
   const writing=(async()=>{
    if(!await ctx.sessions.flush(receipt.session))throw unavailable()
    await ports.service.cancelled(ports.owner,roots,{seq:receipt.event.seq,sha256:digest(receipt.event)})
   })()
   writes.set(writing,receipt.session.id);void writing.then(()=>{writes.delete(writing)},error=>{writes.delete(writing);writeErrors.set(receipt.session.id,error);ports.report?.()})
  },
  flush,
  async restore(roots){
   if(closed)throw denied()
   await Promise.all([...new Set(roots.map(root=>root.sessionId))].map(id=>flush(id)));const registered=await ports.service.continuing(ports.owner,roots)
   if(closed)throw denied();if(!registered.length)return null
   const restored=registered.map(root=>{const id=key(root.sessionId,root.messageId,root.payloadSha256),permit=permits.get(id)??{settled:false};if(permit.settled)throw denied();permits.set(id,permit);return permit})
   return Object.freeze({assertCurrent(){if(closed||restored.some(permit=>permit.settled))throw denied()}})
  },
  async acquire(agent,message,producer,signal){
   target(agent);signal?.throwIfAborted()
   const identity=nativeInputIdentity(message,typeof Reflect.get(message.source,'rpcId')==='string'?Reflect.get(message.source,'rpcId'):undefined)
   const replacement=producer==='queue'?(['next-turn','next-step'] as const).flatMap(target=>(target==='next-turn'?agent.inbox.nextTurn:agent.inbox.nextStep).map((message,index)=>({target,message,index}))).find(row=>row.message.id===identity.messageId):undefined
   if(producer==='queue'&&!replacement)throw denied()
   const previous=replacement?nativeInputIdentity(replacement.message,identity.nativeRequestId):undefined
   const current=()=>{target(agent);signal?.throwIfAborted();if(replacement&&(replacement.target==='next-turn'?agent.inbox.nextTurn:agent.inbox.nextStep)[replacement.index]!==replacement.message)throw denied()}
   await flush(agent.id);current()
   const reservation=await ports.service.reserve(ports.owner,{sessionId:agent.id,...identity,nativeRequestId:identity.nativeRequestId??null,runtimeId:ports.runtimeId,...previous?{replacesSha256:previous.payloadSha256}:{}},db=>ports.inspect(db,agent,message,producer),current)
   if(!reservation)return null
   const previousKey=previous?key(agent.id,previous.messageId,previous.payloadSha256):undefined,previousPermit=previousKey?permits.get(previousKey):undefined
   const permit=reservation.reused&&previousPermit?previousPermit:{settled:false},permitKey=key(agent.id,identity.messageId,identity.payloadSha256);permits.set(permitKey,permit)
   let published=false,fault=false,finished=false,proof:TeamNativeEvidence|null=null
   return Object.freeze({
    assertCurrent(){current();if(permit.settled||finished&&!published)throw denied()},
    assertContinuationCurrent(){target(agent);if(!published||fault||permit.settled)throw denied()},
    accepted(receipt:NativeInputAcceptance){
     // 标记先于任何可抛出的消费者检查；实际已 append 的输入不能因后续失败被释放。
     published=true
     try{
      assertNativeInputAcceptanceCurrent(receipt)
      const event=receipt.event
      if(receipt.session!==agent.session||event.type!=='agent/inbox/spliced'||event.data.inserted.length!==1)throw denied()
      const actual=nativeInputIdentity(event.data.inserted[0]!,identity.nativeRequestId)
      if(actual.messageId!==identity.messageId||actual.payloadSha256!==identity.payloadSha256)throw denied()
      if(replacement&&(event.data.target!==replacement.target||event.data.start!==replacement.index||event.data.removedCount!==1||event.data.outcome!=='canceled'))throw denied()
      proof={seq:event.seq,sha256:digest(event)}
     }catch(error){fault=true;throw error}
    },
    async finish(){
     if(finished)return;finished=true
     if(fault||published&&!proof)throw denied()
     if(published&&previousPermit&&previousPermit!==permit)previousPermit.settled=true
     if(published&&previous&&!await ctx.sessions.flush(agent.session))throw unavailable()
     await ports.service.published(reservation,proof)
     if(!published&&!reservation.reused){permit.settled=true;permits.delete(permitKey);if(previousKey&&previousPermit&&!previousPermit.settled)permits.set(previousKey,previousPermit)}
     if(published&&previousKey&&previousKey!==permitKey)permits.delete(previousKey)
    },
   })
  },
  async checkpoint(input){
   target(input.agent);input.assertCurrent()
   // 执行中仍由原因果/授权逐步核验；生命周期只在领取和终态落库，避免每步重复写同一状态。
   if('phase'in input&&input.phase!=='turn-end')return
   // 派生子会话不能用自己的结束事件结清父会话的受理根。
   let turn=turns.get(input.agent)
   if(!turn||turn.turn!==input.turn){turn={turn:input.turn,required:false,roots:new Map()};turns.set(input.agent,turn)}
   for(const root of input.roots)if(root.sessionId===input.agent.id)turn.roots.set(key(root.sessionId,root.messageId,root.payloadSha256),root)
   if('messages'in input){
    if(input.roots.some(root=>root.sessionId===input.agent.id)){
     const db=await ports.service.pool.connect()
     try{await db.query('begin');turn.required=await ports.inspect(db,input.agent,undefined,'checkpoint')!==null;input.assertCurrent();await db.query('commit')}
     catch(error){await db.query('rollback');throw error}finally{db.release()}
    }
    // 手动冷续作保留旧执行根，但本次独立受理仍有自己的登记，随本轮一起收尾。
    for(const message of input.messages){const identity=nativeInputIdentity(message);turn.roots.set(key(input.agent.id,message.id,identity.payloadSha256),{sessionId:input.agent.id,...identity,nativeRequestId:typeof Reflect.get(message.source,'rpcId')==='string'?Reflect.get(message.source,'rpcId'):null})}
   }
   const roots=[...turn.roots.values()];if(!roots.length)return
   const end=input.snapshot.events.at(-1)
   let terminal='phase'in input&&input.phase==='turn-end'&&end?.type==='turn/end'&&end.data.turn===input.turn
    &&!(end.data.reason.kind==='aborted'&&end.data.reason.reason.kind==='disposed')&&!await ports.outstanding(input.agent)
   // 冷目录核对期间可能收到新结果；封闭已核根后再写终态，迟到续作不能穿过数据库 await。
   if(terminal){
    if(input.agent.inbox.nextTurn.length||input.agent.inbox.nextStep.length)terminal=false
    else for(const root of roots){const permit=permits.get(key(root.sessionId,root.messageId,root.payloadSha256));if(permit)permit.settled=true}
   }
   if('phase'in input&&!terminal)return
   await ports.service.checkpoint(ports.owner,roots,{required:turn.required&&!('phase'in input),...(terminal?{terminal:{seq:end!.seq,sha256:digest(end)}}:{})},()=>{target(input.agent);input.assertCurrent()})
   if(terminal){for(const root of roots){const id=key(root.sessionId,root.messageId,root.payloadSha256),permit=permits.get(id);if(permit){permit.settled=true;permits.delete(id)}}turns.delete(input.agent)}
  },
  async close(){closed=true;permits.clear();await Promise.allSettled([...writes.keys()])},
 }
}
