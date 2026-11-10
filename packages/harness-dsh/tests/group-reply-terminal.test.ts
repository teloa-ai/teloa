import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import type {Context} from '@deepseek-ai/cordis'
import type {SessionEvent} from '@deepseek-ai/dsh-session'
import {groupReplyContentHash,type GroupReplyExecution,type GroupReplyTerminal} from '@teloa/backend'
import {groupReplyTerminalProof,reconcileStoppedGroupReplies} from '../src/group-reply-terminal.ts'
import {nativeHotCausalityFixture,hotGate,textAnswer} from './fixtures/native-hot-causality.ts'
import {readSessionEvents} from '../src/session-events.ts'

test('真实SDK队列：未运行和公开伪造取消不结清，最终移除后保留原消息证明',{timeout:20000},async t=>{
 const f=await nativeHotCausalityFixture(t),request=randomUUID(),message=await f.send(request,f.agent,false)
 const fixed={id:randomUUID(),sessionId:f.agent.id,state:'withdrawn',nativeRequestId:request,nativeMessageId:message.id,nativeInputSha256:groupReplyContentHash(message.content)} as unknown as GroupReplyExecution
 assert.equal(groupReplyTerminalProof(fixed,readSessionEvents(f.agent.session)),null)
 const fakeRequest=randomUUID(),fakeMessage=await f.send(fakeRequest,f.other,false),fakeFixed={nativeRequestId:fakeRequest,nativeMessageId:fakeMessage.id,nativeInputSha256:groupReplyContentHash(fakeMessage.content)}
 f.ctx.emit('session/event',f.other.session,{type:'agent/inbox/spliced',seq:f.other.session.seq,time:Date.now(),data:{target:'next-turn',start:0,removedCount:1,inserted:[],outcome:'canceled'}} as never)
 assert.equal(groupReplyTerminalProof(fakeFixed,readSessionEvents(f.other.session)),null)
 await f.agent.inbox.remove(message.id)
 const proof=groupReplyTerminalProof(fixed,readSessionEvents(f.agent.session));assert.ok(proof,JSON.stringify(readSessionEvents(f.agent.session)))
 assert.equal(proof.kind,'queue-discard');assert.equal(proof.nativeMessageId,message.id);assert.equal(f.adapter.requests.length,0)
 assert.equal(groupReplyTerminalProof({...fixed,nativeInputSha256:'0'.repeat(64)},readSessionEvents(f.agent.session)),null)
 assert.equal(groupReplyTerminalProof({...fixed,nativeRequestId:randomUUID()},readSessionEvents(f.agent.session)),null)
})

test('真实Loop取消：开始与停止请求都不能结清，实际turn/end才可确认；disposed仍保留未知',{timeout:20000},async t=>{
 const f=await nativeHotCausalityFixture(t),gate=hotGate();t.after(gate.release);f.adapter.prepareGate=gate
 const request=randomUUID(),message=await f.send(request);await gate.entered
 const fixed={id:randomUUID(),sessionId:f.agent.id,state:'withdrawn',nativeRequestId:request,nativeMessageId:message.id,nativeInputSha256:groupReplyContentHash(message.content)} as unknown as GroupReplyExecution
 assert.equal(groupReplyTerminalProof(fixed,readSessionEvents(f.agent.session)),null)
 f.agent.cancel({kind:'user'});gate.release();await f.agent.whenIdle()
 const events=readSessionEvents(f.agent.session),proof=groupReplyTerminalProof(fixed,events);assert.ok(proof,JSON.stringify(readSessionEvents(f.agent.session)));assert.equal(proof.kind,'turn-end')
 const disposed=structuredClone(events) as SessionEvent[],end=disposed[proof.seq]!
 assert.equal(end.type,'turn/end');Reflect.set(end,'data',{...end.data,reason:{kind:'aborted',reason:{kind:'disposed'}}})
 assert.equal(groupReplyTerminalProof(fixed,disposed),null,'明确构造disposed日志，只验证不把进程退出作为取消完成')
 assert.throws(()=>groupReplyTerminalProof(fixed,events.slice(1)),{code:'teloa/storage-corrupt'})
})

test('恢复泵仅持久读取原日志：写入失败可重试，冷读取不重建Agent或重发，未知日志不结清',{timeout:20000},async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'teloa-group-stop-')));t.after(()=>rm(root,{recursive:true,force:true}))
 const f=await nativeHotCausalityFixture(t,{persistenceRoot:root}),request=randomUUID();f.adapter.scripts.push(textAnswer)
 const message=await f.send(request);await f.agent.whenIdle()
 const fixed={id:randomUUID(),sessionId:f.agent.id,state:'configuration_failed',nativeRequestId:request,nativeMessageId:message.id,nativeInputSha256:groupReplyContentHash(message.content)} as unknown as GroupReplyExecution
 const proofs:GroupReplyTerminal[]=[],calls:string[]=[],service={pendingTerminations:async()=>[fixed],recordTerminal:async(owner:string,id:string,proof:GroupReplyTerminal)=>{assert.equal(owner,'owner');assert.equal(id,fixed.id);proofs.push(proof)}}
 await reconcileStoppedGroupReplies(f.ctx,'owner',service,new AbortController().signal)
 assert.equal(proofs.length,1);assert.equal(proofs[0]?.kind,'turn-end')
 const handle=await f.ctx.sessionPersistence.open(f.agent.id,'read')
 const durable=await handle.read();await handle.close()
 const cold={agents:{get:()=>undefined},sessionPersistence:{open:async(id:string,mode:string)=>{assert.equal(mode,'read');calls.push(id);return {read:async()=>durable,close:async()=>{}}}},logger:{warn(){}}} as unknown as Context
 await reconcileStoppedGroupReplies(cold,'owner',service,new AbortController().signal)
 assert.deepEqual(proofs[1],proofs[0]);assert.deepEqual(calls,[f.agent.id]);assert.equal(f.adapter.requests.length,1)
 const unknown={...cold,sessionPersistence:{open:async()=>({read:async()=>({events:[]}),close:async()=>{}})}} as unknown as Context
 await reconcileStoppedGroupReplies(unknown,'owner',service,new AbortController().signal);assert.equal(proofs.length,2)
 let failed=true
 const retry={...service,recordTerminal:async(owner:string,id:string,proof:GroupReplyTerminal)=>{if(failed){failed=false;throw Error('数据库暂不可用')}await service.recordTerminal(owner,id,proof)}}
 await reconcileStoppedGroupReplies(cold,'owner',retry,new AbortController().signal);assert.equal(proofs.length,2)
 await reconcileStoppedGroupReplies(cold,'owner',retry,new AbortController().signal);assert.equal(proofs.length,3)
})
