import {createHash} from 'node:crypto'
import type {Context} from '@deepseek-ai/cordis'
import {SessionId,type SessionEvent,type UserMessage} from '@deepseek-ai/dsh-session'
import {WorkError} from '@teloa/contract'
import {groupReplyContentHash,type GroupReplyExecution,type GroupReplyExecutionService,type GroupReplyTerminal} from '@teloa/backend'
import {observeTaskRun} from './task-run-observation.ts'
import {routingTurnMixed} from './group-routing-result.ts'

/** 仅核对停止/失败的原输入；空闲、取消请求、超时和进程消失都不是结束证明。 */
export function groupReplyTerminalProof(fixed:Pick<GroupReplyExecution,'nativeMessageId'|'nativeInputSha256'|'nativeRequestId'>,events:readonly SessionEvent[]):GroupReplyTerminal|null{
 if(!fixed.nativeMessageId||!fixed.nativeInputSha256)return null
 const matches=(message:UserMessage)=>message.id===fixed.nativeMessageId&&message.source.kind==='user'&&'rpcId'in message.source&&message.source.rpcId===fixed.nativeRequestId&&groupReplyContentHash(message.content)===fixed.nativeInputSha256
 const inbox:{'next-turn':UserMessage[];'next-step':UserMessage[]}={'next-turn':[],'next-step':[]}
 let accepted=0,discard:SessionEvent|undefined,used=false,openTurn:number|undefined,claim:{seq:number;turn:number}|undefined,claimedEnd:Extract<SessionEvent,{type:'turn/end'}>|undefined
 for(let index=0;index<events.length;index++){
  const event=events[index]!
  if(event.seq!==index)throw new WorkError('teloa/storage-corrupt','群回复持久日志序列不完整。')
  if(event.type==='turn/start')openTurn=event.data.turn
  if(event.type==='turn/end'){
   if(claim&&claim.turn===openTurn&&claim.turn===event.data.turn)claimedEnd=event
   openTurn=undefined
  }
  if(event.type==='agent/inbox/spliced'){
   const queue=inbox[event.data.target],{start,inserted,removedCount=0}=event.data
   if(start<0||start>queue.length||removedCount<0||start+removedCount>queue.length)throw new WorkError('teloa/storage-corrupt','群回复队列日志不完整。')
   const removed=queue.splice(start,removedCount,...inserted)
   accepted+=inserted.filter(matches).length
   if(event.data.outcome==='canceled'&&removed.some(matches))discard=event
   else if(removed.some(matches)&&openTurn!==undefined)claim={seq:event.seq,turn:openTurn}
  }
  if(event.type==='user/message'&&event.data.id===fixed.nativeMessageId){if(!matches(event.data))return null;used=true}
 }
 if(accepted!==1||inbox['next-turn'].length||inbox['next-step'].length)return null
 const proof=(kind:GroupReplyTerminal['kind'],event:SessionEvent):GroupReplyTerminal=>({kind,nativeMessageId:fixed.nativeMessageId!,contentSha256:fixed.nativeInputSha256!,seq:event.seq,sha256:createHash('sha256').update(JSON.stringify(event)).digest('hex')})
 if(discard&&!used)return proof('queue-discard',discard)
 // SDK 在模型准备前领取Inbox，可能先取消而尚未append user/message；原领取和同轮真实结束仍可核对。
 if(!used&&claim&&claimedEnd&&openTurn===undefined){
  if(claimedEnd.data.reason.kind==='aborted'&&claimedEnd.data.reason.reason.kind==='disposed')return null
  if(events.slice(claim.seq,claimedEnd.seq).some(event=>event.type==='user/message'))return null
  return proof('turn-end',claimedEnd)
 }
 const observed=observeTaskRun(events,fixed.nativeRequestId)
 if(observed.state!=='ended'||routingTurnMixed(events,observed.messageSeq,observed.endSeq,fixed.nativeRequestId))return null
 const source=events[observed.messageSeq],end=events[observed.endSeq]
 if(source?.type!=='user/message'||!matches(source.data)||end?.type!=='turn/end'||end.data.reason.kind==='aborted'&&end.data.reason.reason.kind==='disposed')return null
 return proof('turn-end',end)
}

/** 周期恢复泵只读取原会话的持久日志，不 resolveAgent、不 prompt，也不把停止撤回成可执行。 */
export async function reconcileStoppedGroupReplies(ctx:Context,owner:string,service:Pick<GroupReplyExecutionService,'pendingTerminations'|'recordTerminal'>,signal:AbortSignal):Promise<void>{
 for(const fixed of await service.pendingTerminations(owner)){
  signal.throwIfAborted()
  try{
   const live=ctx.agents.get(SessionId(fixed.sessionId))
   if(live&&!await ctx.sessions.flush(live.session))continue
   // 不用公开 session/event 投影作终态事实；直接读真实 writer 持久化的原日志。
   const handle=await ctx.sessionPersistence.open(SessionId(fixed.sessionId),'read')
   let events:readonly SessionEvent[]
   try{events=(await handle.read()).events}finally{await handle.close()}
   const proof=groupReplyTerminalProof(fixed,events)
   if(proof)await service.recordTerminal(owner,fixed.id,proof)
  }catch(error){if(signal.aborted)throw error;ctx.logger.warn('Teloa 群回复停止结果待核对：%s',error instanceof WorkError?error.code:'teloa/dependency-unavailable')}
 }
}
