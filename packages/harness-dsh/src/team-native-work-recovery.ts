import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {Context} from '@deepseek-ai/cordis'
import {SessionId,type SessionEvent,type UserMessage} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {TeamNativeEvidence,TeamNativePendingWork,TeamNativeRecoveredWork,TeamNativeWorkService} from '@teloa/backend'
import type {IndustryUnloadRequest} from '@teloa/contract'
import {nativeInputIdentity} from './native-input-access.ts'
import type {NativeCheckpointSnapshot} from './native-input-checkpoint.ts'
import {replayNativeInbox,type NativePendingInputOccurrence} from './native-input-recovery-candidate.ts'
import {readSessionEvents} from './session-events.ts'

type Attempt={input:ReturnType<typeof inputIdentity>;acceptances:TeamNativeEvidence[];terminal?:Pick<TeamNativeRecoveredWork,'terminal'|'state'>}
type Turn={number:number;removed:number;attempt?:Attempt;message?:UserMessage;unverified:boolean}
const evidence=(event:SessionEvent):TeamNativeEvidence=>({seq:event.seq,sha256:createHash('sha256').update(JSON.stringify(event)).digest('hex')})
function inputIdentity(message:UserMessage){
 const requestId=Reflect.get(message.source,'rpcId'),identity=nativeInputIdentity(message,typeof requestId==='string'?requestId:undefined)
 return {...identity,nativeRequestId:identity.nativeRequestId??null}
}

/** 冷读只认已明确撤回的队列输入，或单一输入对应的真实终态。工具和派生工作仍需自己的终态证明。 */
export function recoverTeamNativeWork(snapshot:NativeCheckpointSnapshot,inputs:readonly TeamNativePendingWork[]):Map<string,TeamNativeRecoveredWork>{
 const proofs=new Map<string,TeamNativeRecoveredWork>(),{header,events,inheritedEventCount}=snapshot
 if(header.version!==4||!Number.isSafeInteger(inheritedEventCount)||inheritedEventCount<0||inheritedEventCount>events.length||
  inputs.some(input=>input.sessionId!==header.id)||events.some((event,index)=>event.seq!==index))return proofs
 const wanted=new Set(inputs.map(input=>input.messageId)),attempts=new Map<string,Attempt[]>(),pending=new Map<NativePendingInputOccurrence,Attempt>()
 let turn:Turn|undefined
 const replay=replayNativeInbox(events,(event,removed,inserted)=>{
  if(event.seq<inheritedEventCount)return
  if(event.type==='turn/start'){
   if(turn)throw Error('overlapping persisted turns')
   turn={number:event.data.turn,removed:0,unverified:false};return
  }
  if(event.type==='turn/end'){
   const reason=event.data.reason,completed=reason.kind==='completed'||reason.kind==='error'||reason.kind==='blocked'||reason.kind==='max-tokens',
    explicitlyStopped=reason.kind==='aborted'&&reason.reason.kind==='user'
   if(turn?.number===event.data.turn&&turn.removed===1&&turn.attempt&&!turn.unverified&&(completed||explicitlyStopped)&&
    (turn.message?isDeepStrictEqual(inputIdentity(turn.message),turn.attempt.input):explicitlyStopped))turn.attempt.terminal={state:'ended',terminal:evidence(event)}
   turn=undefined;return
  }
  if(event.type==='agent/inbox/spliced'){
   const prior=removed.length===1?pending.get(removed[0]!):undefined,addition=inserted.length===1?inserted[0]:undefined
   // 原文相同的一换一编辑保留原登记；原文改变或明确移除才关闭旧输入。
   const unchanged=event.data.outcome==='canceled'&&prior&&addition&&addition.message.id===prior.input.messageId&&
    isDeepStrictEqual(inputIdentity(addition.message),prior.input)
   if(event.data.outcome!=='canceled'&&turn&&removed.length){
    turn.removed+=removed.length
    if(removed.length===1&&inserted.length===0&&prior)turn.attempt=prior
   }
   for(const occurrence of removed){
    const attempt=pending.get(occurrence);pending.delete(occurrence)
    if(attempt&&event.data.outcome==='canceled'&&!unchanged)attempt.terminal={state:'cancelled',terminal:evidence(event)}
   }
   if(!addition||!wanted.has(addition.message.id))return
   if(unchanged){prior.acceptances.push(evidence(event));pending.set(addition,prior);return}
   const attempt={input:inputIdentity(addition.message),acceptances:[evidence(event)]},history=attempts.get(addition.message.id)??[]
   pending.set(addition,attempt);history.push(attempt);attempts.set(addition.message.id,history)
   return
  }
  if(!turn)return
  if(event.type==='user/message'){
   if(turn.message)turn.unverified=true
   else turn.message=event.data
  }
  if(event.type==='assistant/message'&&event.data.message.content.some(block=>block.type==='tool-call')||
   /^(?:tool|job|team|subagent|goal)\//.test(event.type))turn.unverified=true
 })
 if(!replay)return proofs
 for(const input of inputs){
  if(replay.invalid.has(input.messageId))continue
  const matches=attempts.get(input.messageId)?.filter(item=>item.input.nativeRequestId===input.nativeRequestId&&
   item.input.payloadSha256===input.payloadSha256&&(!input.accepted||item.acceptances.some(proof=>isDeepStrictEqual(input.accepted,proof))))
  if(matches?.length!==1||!matches[0]?.terminal)continue
  proofs.set(input.id,{...matches[0].terminal,accepted:input.accepted??matches[0].acceptances[0]!})
 }
 return proofs
}

type ColdStore=Context['sessionPersistence']&{inspectPurgeSnapshot?:(id:SessionId,options:{signal:AbortSignal})=>Promise<NativeCheckpointSnapshot&{sessionId:string}>}
async function persistedSnapshot(ctx:Context,sessionId:string,signal:AbortSignal):Promise<NativeCheckpointSnapshot|undefined>{
 const id=SessionId(sessionId),live=ctx.sessions.get(id)
 if(live){
  if(ctx.agents.get(id)?.status==='running')return
  const seq=live.seq,events=readSessionEvents(live)
  if(!await ctx.sessions.flush(live)||ctx.sessions.get(id)!==live||live.seq!==seq)return
  signal.throwIfAborted()
  return {header:live.header,events,inheritedEventCount:Number(live.inheritedEventCount)}
 }
 // 使用已有的独占当前日志检查。只读固定字节，不调用删除、恢复 Agent 或日志修补。
 const snapshot=await (ctx.sessionPersistence as ColdStore).inspectPurgeSnapshot?.(id,{signal})
 if(snapshot?.sessionId===sessionId)return snapshot
}

async function recoverNativeArchiveInputs(ctx:Context,read:()=>Promise<TeamNativePendingWork[]>,reconcile:(input:TeamNativePendingWork,proof:TeamNativeRecoveredWork)=>Promise<boolean>,signal:AbortSignal):Promise<number>{
  signal.throwIfAborted()
  const pending=new Map<string,TeamNativePendingWork[]>()
  for(const input of await read()){
   const sessionInputs=pending.get(input.sessionId)??[]
   sessionInputs.push(input);pending.set(input.sessionId,sessionInputs)
  }
  const readSignal=AbortSignal.any([signal,AbortSignal.timeout(5000)])
  let recovered=0
  for(const [sessionId,inputs] of pending){
   signal.throwIfAborted();if(readSignal.aborted)break
   let snapshot:NativeCheckpointSnapshot|undefined
   try{snapshot=await persistedSnapshot(ctx,sessionId,readSignal)}catch{signal.throwIfAborted();continue}
   if(!snapshot)continue
   const proofs=recoverTeamNativeWork(snapshot,inputs)
   for(const input of inputs){
    signal.throwIfAborted();const proof=proofs.get(input.id)
    if(proof&&await reconcile(input,proof))recovered++
   }
  }
  return recovered
}
export function createTeamNativeUnloadRecovery(ctx:Context,owner:string,ledger:Pick<TeamNativeWorkService,'pendingForUnload'|'reconcileForUnload'>){
 return (request:IndustryUnloadRequest,signal:AbortSignal)=>recoverNativeArchiveInputs(ctx,()=>ledger.pendingForUnload(owner,request),(input,proof)=>ledger.reconcileForUnload(owner,request,input,proof),signal)
}
export function createRoleNativeRetirementRecovery(ctx:Context,owner:string,ledger:Pick<TeamNativeWorkService,'pendingForRoleRetirement'|'reconcileForRoleRetirement'>){
 return (roleId:string,signal:AbortSignal)=>recoverNativeArchiveInputs(ctx,()=>ledger.pendingForRoleRetirement(owner,roleId),(input,proof)=>ledger.reconcileForRoleRetirement(owner,roleId,input,proof),signal)
}
