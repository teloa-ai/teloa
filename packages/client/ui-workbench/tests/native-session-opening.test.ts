import test from 'node:test'
import assert from 'node:assert/strict'
import type {ISessions} from '@deepseek-ai/dsh-api-session-controller/client'
import {readNativeSessionForOpening} from '../src/client/native-session-opening.ts'

test('已有工作会话按原身份打开，不调用只复用空白会话的 create',async()=>{
 let created=0,refreshed=0
 const sessions={refresh:async()=>{refreshed++},list:{getSnapshot:()=>({phase:'ready',byId:{original:{sessionId:'original'}}})},binding:()=>undefined,subagentAddress:()=>undefined,create:async()=>{created++;return 'another'}} as unknown as ISessions
 assert.equal(await readNativeSessionForOpening(sessions,'original'),'original')
 assert.equal(created,0);assert.equal(refreshed,0,'已就绪且包含目标的目录不必全量重读')
 await assert.rejects(readNativeSessionForOpening(sessions,'missing'),/目录/)
 assert.equal(refreshed,1,'目标缺失仍主动核对')
})

test('已有子会话仍不能从普通工作入口打开',async()=>{
 const sessions={refresh:async()=>{},list:{getSnapshot:()=>({phase:'ready',byId:{child:{sessionId:'child',subagent:{parentSessionId:'parent',mode:'continuable'}}}})},binding:()=>undefined,subagentAddress:()=>({parentSessionId:'parent',childSessionId:'child',mode:'continuable'})} as unknown as ISessions
 await assert.rejects(readNativeSessionForOpening(sessions,'child'),/目录/)
})

test('并发打开缺失目标共享目录读取，回包后逐个核对身份',async()=>{
 let refreshed=0,release!:()=>void,snapshot:any={phase:'ready',byId:{}}
 const sessions={refresh:()=>{refreshed++;return new Promise<void>(resolve=>{release=resolve})},list:{getSnapshot:()=>snapshot},binding:()=>undefined,subagentAddress:()=>undefined} as unknown as ISessions
 const first=readNativeSessionForOpening(sessions,'first'),second=readNativeSessionForOpening(sessions,'second')
 assert.equal(refreshed,1)
 snapshot={phase:'ready',byId:{first:{id:'first'},second:{id:'second'}}};release()
 assert.deepEqual(await Promise.all([first,second]),['first','second'])
 snapshot={phase:'loading',byId:snapshot.byId}
 const reconnect=readNativeSessionForOpening(sessions,'first');assert.equal(refreshed,2);release()
 await assert.rejects(reconnect,/目录/,'未就绪的旧目录不能用于打开')
 const retry=readNativeSessionForOpening(sessions,'first');assert.equal(refreshed,3);snapshot={...snapshot,phase:'ready'};release();await retry
})

test('共享读取失败不缓存错误，下一次打开可重新核对',async()=>{
 let reads=0,fail!:(error:Error)=>void,snapshot:any={phase:'ready',byId:{}}
 const sessions={refresh:()=>{reads++;return reads===1?new Promise<void>((_,reject)=>{fail=reject}):Promise.resolve().then(()=>{snapshot={phase:'ready',byId:{original:{id:'original'}}}})},list:{getSnapshot:()=>snapshot},binding:()=>undefined,subagentAddress:()=>undefined} as unknown as ISessions
 const first=readNativeSessionForOpening(sessions,'original'),second=readNativeSessionForOpening(sessions,'original')
 fail(Error('断线'));assert.deepEqual((await Promise.allSettled([first,second])).map(result=>result.status),['rejected','rejected']);assert.equal(reads,1)
 assert.equal(await readNativeSessionForOpening(sessions,'original'),'original');assert.equal(reads,2)
})
