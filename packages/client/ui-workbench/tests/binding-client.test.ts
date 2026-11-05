import {homeCreationLocation,mayContinueHomeCreation} from '../src/client/home-creation-navigation.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Conversation, CapabilitySnapshot } from '@teloa/contract'
import { BindingClient, type ConversationCreation, type WorkPort } from '../src/client/binding-client.ts'
function row(sessionId:string):Conversation {return {id:'work-'+sessionId,ownerId:'owner',title:sessionId,scopeIds:['general'],version:1,status:'ready',sessionId,requestedSessionId:sessionId,createdAt:'2026-09-10T00:00:00Z'}}
function deferred<T>() {let resolve!:(value:T)=>void;let reject!:(error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}
function fixture() {
  const calls=new Map<string,ReturnType<typeof deferred<Conversation>>>(),blocks=new Map<string,string|undefined>()
  const port:WorkPort={isNativeChild:()=>false,list:async()=>[],read:async id=>row(id),ensure:async id=>{const d=deferred<Conversation>();calls.set(id,d);return d.promise},catalog:async id=>({schema:'teloa.capabilities/v1',conversation:row(id),observedAt:'2026-09-10T00:00:00Z',skills:[],knowledge:{status:'not-connected'},connections:{status:'not-connected'},writes:{status:'not-implemented'}}),block:(id,reason)=>{blocks.set(id,reason)},create:async input=>({...row('new'),requestId:input.requestId,...(input.workspaceId===undefined?{}:{requestedWorkspaceId:input.workspaceId})}),adopt:async id=>id,open:()=>{},current:()=>undefined}
  return {calls,blocks,port,client:new BindingClient(port)}
}
test('任务交付真正收口后只读刷新并开放原输入，读取失败仍保持编排锁',async t=>{
 const f=fixture(),conversation={...row('managed'),purpose:'task-run' as const}
 t.mock.timers.enable({apis:['setTimeout']})
 t.after(()=>f.client.select(undefined))
 f.port.selectBinding=async()=>conversation
 let reads=0,available=false
 f.port.readRunInteraction=async()=>{reads++;return available}
 await f.client.select('managed');await Promise.resolve()
 assert.match(f.blocks.get('managed')??'',/任务执行/)
 available=true;t.mock.timers.tick(2000);await Promise.resolve()
 assert.equal(f.blocks.get('managed'),undefined);assert.equal(reads,2)
 f.port.readRunInteraction=async()=>{throw Error('unknown')}
 await f.client.select('managed');await Promise.resolve()
 assert.match(f.blocks.get('managed')??'',/任务执行/)
})

test('离开原会话后忽略迟到续聊资格，不解除当前会话的任务锁',async t=>{
 const f=fixture(),old=deferred<boolean>()
 t.after(()=>f.client.select(undefined))
 f.port.selectBinding=async id=>({...row(id),purpose:'task-run'})
 f.port.readRunInteraction=id=>id==='old'?old.promise:Promise.resolve(false)
 await f.client.select('old');await f.client.select('new')
 old.resolve(true);await Promise.resolve()
 assert.equal(f.client.getSnapshot().sessionId,'new')
 assert.match(f.blocks.get('new')??'',/任务执行/)
})
test('分页首屏在后页未完成前发布，最终完整且不重复走旧全量 list',async()=>{
 const f=fixture(),later=deferred<{items:Conversation[]}>(),started=deferred<void>(),snapshots:string[][]=[]
 f.port.list=async()=>{throw Error('不应调用旧全量入口')}
 f.port.listPage=async input=>{if(!input.cursor)return {items:[row('first')],nextCursor:'next'};started.resolve();return later.promise}
 f.client.subscribe(()=>snapshots.push(f.client.getDirectorySnapshot().rows.map(r=>r.sessionId)))
 const pending=f.client.refreshDirectory();await started.promise
 assert.equal(f.client.getDirectorySnapshot().status,'ready');assert.equal(f.client.getDirectorySnapshot().loadingMore,true)
 assert.deepEqual(f.client.getDirectorySnapshot().rows.map(r=>r.sessionId),['first'])
 const generation=f.client.getDirectorySnapshot().generation
 later.resolve({items:[row('second')]})
 assert.deepEqual((await pending)?.map(r=>r.sessionId),['first','second'])
 assert.equal(f.client.getDirectorySnapshot().loadingMore,false);assert.equal(f.client.getDirectorySnapshot().generation,generation,'追加页沿用当前刷新代次');assert.ok(snapshots.some(ids=>ids.join(',')==='first'))
})

test('后台分页保留完整目录，完成后一次替换且不改动当前绑定快照',async()=>{
 const f=fixture(),rows=Array.from({length:33},(_,i)=>row(String(i))),later=deferred<{items:Conversation[]}>(),waiting=deferred<void>()
 f.port.list=async()=>rows;await f.client.refreshDirectory()
 const selected=f.client.getSnapshot(),baseline=f.client.getDirectorySnapshot(),sizes:number[]=[]
 f.client.subscribe(()=>sizes.push(f.client.getDirectorySnapshot().rows.length))
 f.port.listPage=async input=>{if(!input.cursor)return {items:rows.slice(0,16),nextCursor:'middle'};if(input.cursor==='middle')return {items:rows.slice(16,32),nextCursor:'later'};waiting.resolve();return later.promise}
 const refresh=f.client.refreshDirectory();await waiting.promise
 assert.equal(f.client.getDirectorySnapshot().rows,baseline.rows)
 assert.equal(f.client.getDirectorySnapshot().generation,baseline.generation,'读完前不重建员工身份核验')
 later.resolve({items:[...rows.slice(32),row('new')]});await refresh
 assert.deepEqual(sizes,[33,34],'已有列表不退回分页前缀')
 assert.equal(f.client.getSnapshot(),selected,'目录通知不使当前绑定重新渲染')
 assert.ok(f.client.getDirectorySnapshot().generation>baseline.generation)
})

test('新建结束复用订阅正在读取的目录，已含相同结果时不再发第二轮请求',async()=>{
 const f=fixture(),reading=deferred<Conversation[]>();let reads=0,created:Conversation|undefined
 f.port.list=async()=>{reads++;return reading.promise}
 f.port.create=async input=>{created={...row('new'),requestId:input.requestId};void f.client.refreshDirectory();return created}
 await f.client.create();assert.equal(reads,1,'新建回执不能取消订阅并重读')
 reading.resolve([created!]);await new Promise(resolve=>setImmediate(resolve))
 assert.equal(reads,1);assert.equal(f.client.getDirectorySnapshot().rows[0],created)
})

test('共享读取未包含新建结果时补读一次，不能把旧页当作新目录',async()=>{
 const f=fixture(),reading=deferred<Conversation[]>();let reads=0,created:Conversation|undefined
 f.port.list=async()=>++reads===1?reading.promise:[created!]
 void f.client.refreshDirectory()
 f.port.create=async input=>created={...row('new'),requestId:input.requestId}
 await f.client.create();reading.resolve([]);await new Promise(resolve=>setImmediate(resolve))
 assert.equal(reads,2);assert.equal(f.client.getDirectorySnapshot().rows[0],created)
})

test('后台分页后页失败保留完整基线，重试确认空目录后才移除',async()=>{
 const f=fixture(),rows=Array.from({length:33},(_,i)=>row(String(i)))
 f.port.list=async()=>rows;await f.client.refreshDirectory();const baseline=f.client.getDirectorySnapshot()
 f.port.listPage=async input=>{if(input.cursor)throw Error('暂时断开');return {items:rows.slice(0,16),nextCursor:'later'}}
 assert.equal(await f.client.refreshDirectory(),undefined)
 assert.equal(f.client.getDirectorySnapshot().rows,baseline.rows);assert.equal(f.client.getDirectorySnapshot().generation,baseline.generation)
 assert.equal(f.client.getDirectorySnapshot().status,'failed')
 f.port.listPage=async()=>({items:[]});await f.client.refreshDirectory()
 assert.deepEqual(f.client.getDirectorySnapshot().rows,[]);assert.equal(f.client.getDirectorySnapshot().status,'ready')
})

test('后台分页主体变化立即隔离旧列表，不能跨主体保留显示基线',async()=>{
 const f=fixture(),later=deferred<{items:Conversation[]}>(),waiting=deferred<void>()
 f.port.list=async()=>[row('old')];await f.client.refreshDirectory()
 f.port.listPage=async input=>{if(input.cursor){waiting.resolve();return later.promise}return {items:[{...row('new'),ownerId:'other'}],nextCursor:'later'}}
 const pending=f.client.refreshDirectory();await waiting.promise
 assert.equal(f.client.getDirectorySnapshot().ownerId,'other');assert.deepEqual(f.client.getDirectorySnapshot().rows.map(row=>row.sessionId),['new'])
 later.resolve({items:[]});await pending
})
test('较新刷新取消旧分页，旧页迟到不混进新目录',async()=>{
 const f=fixture(),old=deferred<{items:Conversation[]}>(),waiting=deferred<void>();let first=true,oldSignal:AbortSignal|undefined
 f.port.listPage=async(input,signal)=>{
  if(input.cursor){oldSignal=signal;waiting.resolve();return old.promise}
  if(first){first=false;return {items:[row('old-first')],nextCursor:'old-next'}}
  return {items:[row('new')]}
 }
 const before=f.client.refreshDirectory();await waiting.promise
 await f.client.refreshDirectory();assert.equal(oldSignal?.aborted,true)
 old.resolve({items:[row('old-late')]});await before
 assert.deepEqual(f.client.getDirectorySnapshot().rows.map(r=>r.sessionId),['new'])
})
test('分页取消保留已读取项并结束loadingMore，不冒充空目录',async()=>{
 const f=fixture(),later=deferred<{items:Conversation[]}>(),waiting=deferred<void>(),controller=new AbortController()
 f.port.listPage=async input=>{if(input.cursor){waiting.resolve();return later.promise}return {items:[row('kept')],nextCursor:'next'}}
 const pending=f.client.refreshDirectory(controller.signal);await waiting.promise;controller.abort();later.resolve({items:[row('not-added')]});await pending
 assert.deepEqual(f.client.getDirectorySnapshot().rows.map(r=>r.sessionId),['kept']);assert.equal(f.client.getDirectorySnapshot().loadingMore,false)
})
test('重复游标/重复会话/owner切换均拒绝拼页，已发布页不被污染',async()=>{
 for(const kind of ['cursor','duplicate','owner']){
  const f=fixture()
  f.port.listPage=async input=>!input.cursor?{items:[row('first')],nextCursor:'next'}:kind==='cursor'?{items:[],nextCursor:'next'}:kind==='duplicate'?{items:[row('first')]}:{items:[{...row('foreign'),ownerId:'other'}]}
  await f.client.refreshDirectory()
  assert.equal(f.client.getDirectorySnapshot().status,'failed',kind);assert.deepEqual(f.client.getDirectorySnapshot().rows.map(r=>r.sessionId),['first'],kind)
 }
})
test('专用运行重新选中只读原预约，不走普通 ensure 且保留任务输入保护',async()=>{
 const f=fixture(),conversation={...row('managed-run'),purpose:'task-run' as const},calls:string[]=[]
 Object.assign(f.port,{selectBinding:async()=>{calls.push('read-run');return conversation}})
 f.port.ensure=async()=>{calls.push('ensure');throw Error('专用运行不能普通 ensure')}
 await f.client.select('managed-run')
 assert.equal(f.client.getSnapshot().status,'ready');assert.equal(f.client.getSnapshot().conversation,conversation)
 assert.deepEqual(calls,['read-run']);assert.match(f.blocks.get('managed-run')!,/任务执行编排/)
})
test('原任务打开专用运行只核对原生目录，不领养或创建普通会话',async()=>{
 const f=fixture(),conversation={...row('managed-run'),purpose:'task-run' as const},calls:string[]=[]
 f.port.read=async()=>conversation;Object.assign(f.port,{readRunSession:async(id:string)=>{calls.push('read-native');return id}})
 f.port.adopt=async()=>{calls.push('adopt');throw Error('不能创建普通会话')};f.port.open=()=>{calls.push('open')}
 await f.client.openSession('managed-run')
 assert.deepEqual(calls,['read-native','open']);assert.match(f.blocks.get('managed-run')!,/任务执行编排/)
})
test('助手创建消费服务端唯一身份，不校验其他浏览器请求键；原生领养与上下文成功后才打开',async()=>{
 const f=fixture(),opened:string[]=[],calls:string[]=[],canonical={...row('canonical'),purpose:'assistant' as const,requestId:'12345678-1234-4234-8234-123456789012',title:'Teloa 小松鼠助手'}
 f.port.assistant=async()=>canonical;f.port.adopt=async id=>{calls.push('adopt');return id};f.port.open=id=>opened.push(id)
 assert.equal((await f.client.createAssistant({beforeOpen:async value=>{assert.equal(value,canonical);calls.push('context')}})).sessionId,'canonical')
 assert.deepEqual(calls,['adopt','context']);assert.deepEqual(opened,['canonical'])
})
test('助手未知回包和取消/较新导航不抢回视图，不把普通会话或错误领养当默认身份',async()=>{
 for(const change of ['cancel','navigation','ordinary','adopt','unknown']){
  const f=fixture(),gate=deferred<void>(),opened:string[]=[];let active=true,current='old'
  f.port.current=()=>current;f.port.open=id=>opened.push(id)
  f.port.assistant=async()=>{await gate.promise;if(change==='unknown')throw Error('unknown');return {...row('canonical'),...(change==='ordinary'?{}:{purpose:'assistant' as const})}}
  f.port.adopt=async id=>change==='adopt'?'wrong':id
  const pending=f.client.createAssistant({mayOpen:()=>active})
  if(change==='cancel')active=false;if(change==='navigation')current='new'
  gate.resolve()
  if(['ordinary','adopt','unknown'].includes(change))await assert.rejects(pending);else await pending
  assert.deepEqual(opened,[],change)
 }
})
test('主聊接替迟到导航且创建回包失败时，解除原导航临时阻断并保留A原输入',async()=>{
 const f=fixture(),adoption=deferred<string>(),entered=deferred<void>(),opened:string[]=[]
 f.port.current=()=> 'A';f.port.ensure=async id=>row(id);f.port.open=id=>opened.push(id)
 await f.client.select('A')
 f.port.adopt=async id=>{if(id==='B'){entered.resolve();return adoption.promise}return id}
 const previous=f.client.openConversation(row('B'));await entered.promise
 assert.match(f.blocks.get('A')!,/正在打开/)
 f.port.assistant=async()=>{throw Error('unknown assistant response')}
 await assert.rejects(f.client.createAssistant(),/unknown assistant response/)
 adoption.resolve('B');assert.equal(await previous,'cancelled')
 assert.equal(f.blocks.get('A'),undefined);assert.equal(f.client.getSnapshot().sessionId,'A');assert.deepEqual(opened,[])
})
test('目录恢复助手pending走助手服务而不是普通创建，仍核对原session和请求身份',async()=>{
 const pending={...row('original'),status:'pending' as const,purpose:'assistant' as const,title:'Teloa 小松鼠助手',requestId:'12345678-1234-4234-8234-123456789012'}
 for(const wrong of [false,true]){
  const f=fixture(),opened:string[]=[]
  f.port.create=async()=>{throw Error('ordinary create forbidden')}
  f.port.assistant=async()=>({...pending,status:'ready',...(wrong?{sessionId:'other'}:{})})
  f.port.open=id=>opened.push(id)
  if(wrong)await assert.rejects(f.client.openConversation(pending));else assert.equal(await f.client.openConversation(pending),'opened')
  assert.deepEqual(opened,wrong?[]:['original'])
 }
})
test('已选主聊不能冒充本次未取消的打开回执，取消时原身份仍可读',async()=>{
 const f=fixture(),gate=deferred<void>(),opened:string[]=[],canonical={...row('original'),purpose:'assistant' as const}
 f.port.current=()=> 'original';f.port.open=id=>opened.push(id);f.port.ensure=async()=>canonical;await f.client.select('original')
 let allowed=true;f.port.assistant=async()=>{await gate.promise;return canonical}
 const pending=f.client.createAssistantResult({mayOpen:()=>allowed});allowed=false;gate.resolve()
 const result=await pending;assert.equal(result.conversation.sessionId,'original');assert.equal(result.result,'cancelled');assert.deepEqual(opened,[])
})
test('打开回执来自真实原生打开，选中投影迟到仍返回 opened',async()=>{
  const f=fixture(),opened:string[]=[]
  f.port.ensure=async id=>row(id);f.port.current=()=> 'B';f.port.open=id=>opened.push(id)
  await f.client.select('B')
  const snapshot=f.client.getSnapshot()
  const result=await f.client.openConversation(row('A'))
  assert.deepEqual(opened,['A'])
  assert.deepEqual(f.client.getSnapshot(),snapshot,'打开回执不伪造迟到的选中投影')
  assert.equal(result,'opened')
})
test('打开回执区分 abort、较新选择和较新打开，取消不派发原生打开',async()=>{
  for(const change of ['already-aborted','abort','selection','opening'] as const){
    const f=fixture(),adoption=deferred<string>(),entered=deferred<void>(),opened:string[]=[],controller=new AbortController()
    f.port.ensure=async id=>row(id);f.port.current=()=> 'A';f.port.open=id=>opened.push(id)
    await f.client.select('A')
    f.port.adopt=id=>{if(id==='old'){entered.resolve();return adoption.promise}return Promise.resolve(id)}
    if(change==='already-aborted')controller.abort()
    const pending=f.client.openConversation(row('old'),controller.signal)
    if(change!=='already-aborted'){
      await entered.promise
      if(change==='abort')controller.abort()
      if(change==='selection')await f.client.select('B')
      if(change==='opening')assert.equal(await f.client.openConversation(row('new')),'opened')
      adoption.resolve('old')
    }
    assert.equal(await pending,'cancelled',change)
    assert.deepEqual(opened,change==='opening'?['new']:[],change)
  }
})
test('打开回执不把读取、领养身份或原生打开异常当成成功或取消',async()=>{
  for(const stage of ['ensure','adopt','identity','open'] as const){
    const f=fixture(),opened:string[]=[]
    f.port.ensure=async id=>{if(stage==='ensure')throw Error('读取失败');return row(id)}
    f.port.adopt=async id=>{if(stage==='adopt')throw Error('领养失败');return stage==='identity'?'wrong':id}
    f.port.open=id=>{if(stage==='open')throw Error('打开失败');opened.push(id)}
    await assert.rejects(f.client.openConversation(row('A')),stage==='identity'?/领养身份不一致/:/失败/)
    assert.deepEqual(opened,[],stage)
  }
})
test('openSession在read/adopt前固定导航代次；迟到不得publish/block或抢开',async()=>{
 for(const stage of ['read','adopt']){
  const f=fixture(),gate=deferred<void>(),opened:string[]=[]
  let current='A',permitted=true
  f.port.current=()=>current;f.port.open=id=>opened.push(id);f.port.ensure=async id=>row(id)
  await f.client.select('A')
  f.port.read=async id=>{if(stage==='read')await gate.promise;return row(id)}
  f.port.adopt=async id=>{if(stage==='adopt')await gate.promise;return id}
  const opening=f.client.openSession('C',undefined,()=>permitted)
  await new Promise(resolve=>setImmediate(resolve))
  current='B';await f.client.select('B');permitted=false
  const blocks=[...f.blocks.entries()];gate.resolve();await opening
  assert.deepEqual(opened,[]);assert.equal(f.client.getSnapshot().sessionId,'B');assert.deepEqual([...f.blocks.entries()],blocks)
 }
})
test('openSession入口序列保留后发导航，signal和最终mayOpen拒绝不会打开',async()=>{
 for(const change of ['newer','signal','guard']){
  const f=fixture(),gate=deferred<void>(),opened:string[]=[],signal=new AbortController()
  let permitted=true,current:string|undefined
  f.port.read=async id=>{if(id==='slow')await gate.promise;return row(id)}
  f.port.ensure=async id=>row(id);f.port.current=()=>current;f.port.open=id=>{current=id;opened.push(id)}
  const old=f.client.openSession('slow',signal.signal,()=>permitted)
  if(change==='newer')await f.client.openSession('new')
  if(change==='signal')signal.abort()
  if(change==='guard')permitted=false
  gate.resolve();await old
  assert.deepEqual(opened,change==='newer'?['new']:[])
  assert.equal(f.client.getSnapshot().sessionId,change==='newer'?'new':undefined)
 }
})
test('openSession在adopt中取消保持原绑定和输入，未经select的导航变化也不能回写',async()=>{
 for(const change of ['signal','current']){
  const f=fixture(),gate=deferred<string>(),opened:string[]=[],abort=new AbortController()
  let current='A'
  f.port.current=()=>current;f.port.ensure=async id=>row(id);f.port.open=id=>{current=id;opened.push(id)}
  await f.client.select('A');f.port.adopt=()=>gate.promise
  const pending=f.client.openSession('C',abort.signal)
  await new Promise(resolve=>setImmediate(resolve))
  if(change==='signal')abort.abort();else current='B'
  gate.resolve('C');await pending
  assert.deepEqual(opened,[]);assert.equal(f.client.getSnapshot().sessionId,'A')
  if(change==='signal')assert.equal(f.blocks.get('A'),undefined)
  assert.equal(f.blocks.has('C'),false)
 }
})
for(const outcome of ['aborted','guard','read-failed','read-aborted'] as const){
 test('后续openSession '+outcome+' 撤下旧导航阻断且保留原任务限制',async()=>{
  for(const purpose of ['normal','task-run'] as const){
   const f=fixture(),adoption=deferred<string>(),reading=deferred<Conversation>(),abort=new AbortController(),opened:string[]=[],ensured:string[]=[]
   const original:Conversation=purpose==='normal'?row('A'):{...row('A'),purpose:'task-run',run:{taskId:'22345678-1234-4234-8234-123456789012',taskVersion:1,roleId:'32345678-1234-4234-8234-123456789012',roleVersion:1,agentPresetId:'standard'}}
   f.port.current=()=> 'A';f.port.open=id=>opened.push(id)
   f.port.ensure=async id=>{ensured.push(id);return original}
   await f.client.select('A');await f.client.select('A')
   const snapshot=f.client.getSnapshot(),block=f.blocks.get('A')
   if(purpose==='task-run')assert.match(block??'',/任务执行/)
   f.port.adopt=()=>adoption.promise
   const old=f.client.openSession('C')
   await new Promise(resolve=>setImmediate(resolve));assert.match(f.blocks.get('A')??'',/打开/)
   f.port.read=async()=>{if(outcome==='read-failed')throw Error('读取目标失败');return reading.promise}
   if(outcome==='aborted')abort.abort()
   const next=f.client.openSession('D',abort.signal,()=>outcome!=='guard')
   if(outcome==='read-aborted'){
    abort.abort()
    assert.equal(f.blocks.get('A'),block,'旧adopt和新read都未结束时也应撤下旧导航阻断')
    reading.resolve(row('D'))
   }
   if(outcome==='read-failed')await assert.rejects(next,/读取目标失败/);else await next
   assert.equal(f.blocks.get('A'),block)
   adoption.resolve('C');await old
   assert.equal(f.blocks.get('A'),block);assert.equal(f.client.getSnapshot(),snapshot)
   assert.deepEqual(opened,[]);assert.deepEqual(ensured,['A'],'清理不重新select原会话')
  }
 })
}
test('A 迟到不得覆盖 B，选择目标时立即阻断输入',async()=>{
  const f=fixture(),a=f.client.select('A'),b=f.client.select('B')
  assert.match(f.blocks.get('B')??'',/绑定/)
  f.calls.get('B')!.resolve(row('B'));await b
  f.calls.get('A')!.resolve(row('A'));await a
  assert.equal(f.client.getSnapshot().sessionId,'B');assert.equal(f.client.getSnapshot().conversation?.sessionId,'B')
  assert.equal(f.blocks.get('B'),undefined)
})
test('失败显示原因并保持阻断，重试成功才解除',async()=>{
  const f=fixture(),first=f.client.select('A');f.calls.get('A')!.reject(Error('绑定读取失败'));await first
  assert.equal(f.client.getSnapshot().status,'failed');assert.match(f.blocks.get('A')??'',/绑定读取失败/)
  const retry=f.client.retry();f.calls.get('A')!.resolve(row('A'));await retry
  assert.equal(f.client.getSnapshot().status,'ready');assert.equal(f.blocks.get('A'),undefined)
})
test('返回不匹配的会话身份必须失败',async()=>{
  const f=fixture(),first=f.client.select('A');f.calls.get('A')!.resolve(row('B'));await first
  assert.equal(f.client.getSnapshot().status,'failed');assert.equal(f.client.getSnapshot().conversation,undefined)
})
test('能力查询迟到不能把 A 的目录带进 B',async()=>{
  const f=fixture(),a=f.client.select('A');f.calls.get('A')!.resolve(row('A'));await a
  const delayed=deferred<CapabilitySnapshot>();f.port.catalog=()=>delayed.promise
  const catalog=f.client.readCatalog(),b=f.client.select('B');f.calls.get('B')!.resolve(row('B'));await b
  delayed.resolve({schema:'teloa.capabilities/v1',conversation:row('A'),observedAt:'2026-09-10T00:00:00Z',skills:[],knowledge:{status:'not-connected'},connections:{status:'not-connected'},writes:{status:'not-implemented'}});await catalog
  assert.equal(f.client.getSnapshot().capabilities,undefined);assert.equal(f.client.getSnapshot().sessionId,'B')
})
test('创建失败重试保留幂等键，期间切换后不抢回当前会话',async()=>{
  const f=fixture(),keys:string[]=[];let attempts=0;let current:string|undefined;const opened:string[]=[]
  f.port.create=async input=>{keys.push(input.requestId);if(attempts++===0)throw Error('断线');current='B';return {...row('new'),requestId:input.requestId}}
  f.port.current=()=>current;f.port.open=id=>opened.push(id)
  await assert.rejects(f.client.create(),/断线/)
  const result=await f.client.create()
  assert.equal(result.sessionId,'new');assert.equal(keys[0],keys[1]);assert.deepEqual(opened,[])
})
test('打开目录中的旧工作期间阻断原输入，旧请求迟到不抢回选中项',async()=>{
  const f=fixture(),a=f.client.select('A');f.calls.get('A')!.resolve(row('A'));await a
  f.port.current=()=> 'A'
  f.port.ensure=async id=>row(id)
  const delayed=deferred<string>(),opened:string[]=[]
  f.port.adopt=id=>id==='B'?delayed.promise:Promise.resolve(id);f.port.open=id=>opened.push(id)
  const b=f.client.openConversation(row('B'))
  assert.match(f.blocks.get('A')??'',/打开/)
  await f.client.openConversation(row('C'))
  delayed.resolve('B');await b
  assert.deepEqual(opened,['C'])
})
test('新建请求不能抢先覆盖后来发起但尚未完成的目录切换',async()=>{
  const f=fixture(),a=f.client.select('A');f.calls.get('A')!.resolve(row('A'));await a
  let current='A';const opened:string[]=[],creation=deferred<Conversation>(),adoption=deferred<string>();let requestId=''
  f.port.current=()=>current;f.port.ensure=async id=>row(id);f.port.create=input=>{requestId=input.requestId;return creation.promise}
  f.port.adopt=id=>id==='B'?adoption.promise:Promise.resolve(id)
  f.port.open=id=>{current=id;opened.push(id)}
  const creating=f.client.create(),opening=f.client.openConversation(row('B'))
  creation.resolve({...row('new'),requestId});await creating
  assert.deepEqual(opened,[])
  adoption.resolve('B');await opening;assert.deepEqual(opened,['B'])
})
test('目录切换被新建请求替代而新建失败后，原会话仍能恢复输入',async()=>{
  const f=fixture(),a=f.client.select('A');f.calls.get('A')!.resolve(row('A'));await a
  f.port.current=()=> 'A';f.port.ensure=async id=>row(id)
  const adoption=deferred<string>();f.port.adopt=()=>adoption.promise;f.port.create=async()=>{throw Error('创建失败')}
  const opening=f.client.openConversation(row('B'))
  await assert.rejects(f.client.create(),/创建失败/)
  adoption.resolve('B');await opening
  assert.equal(f.blocks.get('A'),undefined);assert.equal(f.client.getSnapshot().status,'ready')
})
test('关闭副本管理框取消迟到的打开，不切换会话且恢复原输入',async()=>{
  const f=fixture(),selected=f.client.select('A');f.calls.get('A')!.resolve(row('A'));await selected
  f.port.current=()=> 'A';f.port.ensure=async id=>row(id)
  const adoption=deferred<string>(),opened:string[]=[],controller=new AbortController()
  f.port.adopt=()=>adoption.promise;f.port.open=id=>opened.push(id)
  const opening=f.client.openConversation(row('copy'),controller.signal)
  controller.abort()
  assert.equal(f.blocks.get('A'),undefined,'旧请求仍未完成时应立即恢复输入')
  adoption.resolve('copy');await opening
  assert.deepEqual(opened,[]);assert.equal(f.blocks.get('A'),undefined)
  assert.equal(f.client.getSnapshot().sessionId,'A')
})
test('取消旧打开不能解除后来打开操作的输入阻断',async()=>{
  const f=fixture(),selected=f.client.select('A');f.calls.get('A')!.resolve(row('A'));await selected
  f.port.current=()=> 'A';f.port.ensure=async id=>row(id)
  const copies=deferred<string>(),next=deferred<string>(),controller=new AbortController(),opened:string[]=[]
  f.port.adopt=id=>id==='copy'?copies.promise:next.promise;f.port.open=id=>opened.push(id)
  const old=f.client.openConversation(row('copy'),controller.signal)
  const latest=f.client.openConversation(row('B'))
  controller.abort();copies.resolve('copy');await old
  assert.match(f.blocks.get('A')??'',/打开/)
  next.resolve('B');await latest
  assert.deepEqual(opened,['B'])
})
test('选定工作区创建失败后固定请求身份，同目标重试成功才清除恢复信息',async()=>{
  const f=fixture(),calls:{requestId:string;title?:string;workspaceId?:string}[]=[],adoptions:{sessionId:string;workspaceId:string|undefined}[]=[];let attempts=0
  f.port.create=async input=>{calls.push(input);if(attempts++===0)throw Error('连接中断');return {...row('new'),requestId:calls[0]!.requestId,requestedWorkspaceId:'workspace-a'}}
  f.port.adopt=async(sessionId,workspaceId)=>{adoptions.push({sessionId,workspaceId});return sessionId}
  await assert.rejects(f.client.create({workspaceId:'workspace-a'}),/连接中断/)
  const pending=f.client.getPendingCreation()
  assert.equal(pending?.workspaceId,'workspace-a')
  assert.equal(pending?.requestId,calls[0]!.requestId)
  const result=await f.client.create({workspaceId:'workspace-a'})
  assert.equal(result.requestedWorkspaceId,'workspace-a')
  assert.deepEqual(calls,[
    {requestId:pending!.requestId,workspaceId:'workspace-a'},
    {requestId:pending!.requestId,workspaceId:'workspace-a'},
  ])
  assert.deepEqual(adoptions,[{sessionId:'new',workspaceId:'workspace-a'}])
  assert.equal(f.client.getPendingCreation(),undefined)
})
test('未完成创建不得把同一幂等键改投其他工作区',async()=>{
  const f=fixture(),calls:unknown[]=[]
  f.port.create=async input=>{calls.push(input);throw Error('连接中断')}
  await assert.rejects(f.client.create({workspaceId:'workspace-a'}),/连接中断/)
  await assert.rejects(f.client.create({workspaceId:'workspace-b'}),/原工作区/)
  await assert.rejects(f.client.create(),/原工作区/)
  assert.equal(calls.length,1)
  assert.equal(f.client.getPendingCreation()?.workspaceId,'workspace-a')
})
test('未完成创建不得把同一幂等键改投其他岗位（群内直接回应一期 T14 修复轮 1）',async()=>{
  const roleA='11111111-1111-4111-8111-111111111111',roleB='22222222-2222-4222-8222-222222222222'
  // 岗位 A 待恢复：既不能改投岗位 B，也不能当成不带岗位的普通新建——服务端按 requestedRoleId 比对，
  // undefined 也是一种值，漏比就会在恢复重试时撞 teloa/conflict。
  const one=fixture(),oneCalls:unknown[]=[]
  one.port.create=async input=>{oneCalls.push(input);throw Error('连接中断')}
  await assert.rejects(one.client.create({roleId:roleA}),/连接中断/)
  await assert.rejects(one.client.create({roleId:roleB}),/原员工/)
  await assert.rejects(one.client.create(),/原员工/)
  assert.equal(oneCalls.length,1)
  assert.equal(one.client.getPendingCreation()?.roleId,roleA)
  // 普通会话待恢复：再去「找岗位 B 说话」同样被拒，方向对称。
  const two=fixture(),twoCalls:unknown[]=[]
  two.port.create=async input=>{twoCalls.push(input);throw Error('连接中断')}
  await assert.rejects(two.client.create(),/连接中断/)
  await assert.rejects(two.client.create({roleId:roleB}),/原员工/)
  assert.equal(twoCalls.length,1)
  assert.equal(two.client.getPendingCreation()?.roleId,undefined)
  // 同一岗位原样重试仍然放行，且复用同一个 requestId。
  const three=fixture(),threeCalls:{requestId:string;roleId?:string}[]=[]
  three.port.create=async input=>{threeCalls.push(input);if(threeCalls.length===1)throw Error('连接中断');return {...row('new'),requestId:input.requestId}}
  await assert.rejects(three.client.create({roleId:roleA}),/连接中断/)
  await three.client.create({roleId:roleA})
  assert.equal(threeCalls.length,2)
  assert.equal(threeCalls[0]!.requestId,threeCalls[1]!.requestId)
  assert.equal(threeCalls[1]!.roleId,roleA)
})
test('打开待恢复预约时沿用记录固定的工作区',async()=>{
  const f=fixture(),calls:{requestId:string;title?:string;workspaceId?:string}[]=[],adoptions:{sessionId:string;workspaceId:string|undefined}[]=[]
  const pending:Conversation={...row('reserved'),status:'pending',requestId:'12345678-1234-4234-8234-123456789012',requestedWorkspaceId:'workspace-a'}
  f.port.create=async input=>{calls.push(input);return {...pending,status:'ready'}}
  f.port.adopt=async(sessionId,workspaceId)=>{adoptions.push({sessionId,workspaceId});return sessionId}
  await f.client.openConversation(pending)
  assert.deepEqual(calls,[{requestId:pending.requestId,title:pending.title,workspaceId:'workspace-a'}])
  assert.deepEqual(adoptions,[{sessionId:'reserved',workspaceId:'workspace-a'}])
})
test('创建返回的固定工作区不一致时停止原生领养并保留原请求',async()=>{
  const f=fixture();let adopted=false
  f.port.create=async input=>({...row('new'),requestId:input.requestId,requestedWorkspaceId:'workspace-b'})
  f.port.adopt=async id=>{adopted=true;return id}
  await assert.rejects(f.client.create({workspaceId:'workspace-a'}),/工作区身份不一致/)
  assert.equal(adopted,false)
  assert.equal(f.client.getPendingCreation()?.workspaceId,'workspace-a')
})
test('从目录恢复同一创建请求成功后解除客户端目标锁',async()=>{
  const f=fixture();let first=true
  f.port.create=async input=>{if(first){first=false;throw Error('连接中断')}return {...row('reserved'),status:'ready',requestId:input.requestId,...(input.workspaceId===undefined?{}:{requestedWorkspaceId:input.workspaceId})}}
  await assert.rejects(f.client.create({workspaceId:'workspace-a'}),/连接中断/)
  const creation=f.client.getPendingCreation()!
  await f.client.openConversation({...row('reserved'),status:'pending',requestId:creation.requestId,requestedWorkspaceId:'workspace-a'})
  assert.equal(f.client.getPendingCreation(),undefined)
})
test('服务端已就绪但首次原生领养失败，从 ready 目录恢复后解除同一目标锁',async()=>{
  const f=fixture();let adoption=0
  f.port.create=async input=>({...row('reserved'),requestId:input.requestId,requestedWorkspaceId:'workspace-a'})
  f.port.adopt=async id=>{if(adoption++===0)throw Error('原生领养失败');return id}
  await assert.rejects(f.client.create({workspaceId:'workspace-a'}),/原生领养失败/)
  const creation=f.client.getPendingCreation()!
  const ready={...row('reserved'),requestId:creation.requestId,requestedWorkspaceId:'workspace-a'}
  f.port.ensure=async()=>ready
  await f.client.openConversation(ready)
  assert.equal(f.client.getPendingCreation(),undefined)
})
test('ready 目录中的同一请求若工作区身份变化，不得领养或解除目标锁',async()=>{
  const f=fixture();let adoption=0
  f.port.create=async input=>({...row('reserved'),requestId:input.requestId,requestedWorkspaceId:'workspace-a'})
  f.port.adopt=async id=>{if(adoption++===0)throw Error('原生领养失败');return id}
  await assert.rejects(f.client.create({workspaceId:'workspace-a'}),/原生领养失败/)
  const creation=f.client.getPendingCreation()!
  const changed={...row('reserved'),requestId:creation.requestId,requestedWorkspaceId:'workspace-b'}
  f.port.ensure=async()=>changed
  await assert.rejects(f.client.openConversation(changed),/工作区身份不一致/)
  assert.equal(adoption,1)
  assert.equal(f.client.getPendingCreation()?.workspaceId,'workspace-a')
})
test("明确另建工作使用新请求，原失败尝试仍留在目录中",async()=>{
  const f=fixture(),created:ConversationCreation[]=[],saved:Conversation[]=[]
  f.port.list=async()=>saved
  f.port.create=async input=>{created.push({...input});const value={...row("work-"+created.length),status:"pending" as const,requestId:input.requestId,...(input.workspaceId?{requestedWorkspaceId:input.workspaceId}:{})};saved.push(value);throw Error("目录不可用")}
  await assert.rejects(f.client.create({workspaceId:"workspace-a"}),/目录不可用/)
  const original=f.client.getPendingCreation()!
  assert.throws(()=>f.client.releaseCreationForNewWork("过期请求"),/已变化/)
  assert.equal(f.client.getPendingCreation()?.requestId,original.requestId)
  f.client.releaseCreationForNewWork(original.requestId)
  assert.equal(f.client.getPendingCreation(),undefined)
  await assert.rejects(f.client.create({workspaceId:"workspace-b"}),/目录不可用/)
  assert.notEqual(created[0]!.requestId,created[1]!.requestId)
  assert.equal(created[0]!.workspaceId,"workspace-a");assert.equal(created[1]!.workspaceId,"workspace-b")
  await f.client.refreshDirectory()
  assert.deepEqual(f.client.getDirectorySnapshot().rows.map(value=>value.requestId),created.map(value=>value.requestId))
})
test("正在进行的创建不能被另建入口释放",async()=>{
  const f=fixture(),pending=deferred<Conversation>()
  f.port.create=()=>pending.promise
  const creating=f.client.create({workspaceId:"workspace-a"}),request=f.client.getPendingCreation()!
  assert.throws(()=>f.client.releaseCreationForNewWork(request.requestId),/正在创建/)
  assert.equal(f.client.getPendingCreation()?.requestId,request.requestId)
  pending.reject(Error("连接中断"));await assert.rejects(creating,/连接中断/)
})

test('任务运行会话按精确绑定打开，不要求进入普通工作目录',async()=>{
  const f=fixture(),opened:string[]=[]
  const run:Conversation={...row('task-run-request'),requestId:'12345678-1234-4234-8234-123456789012',purpose:'task-run',run:{taskId:'22345678-1234-4234-8234-123456789012',taskVersion:1,roleId:'32345678-1234-4234-8234-123456789012',roleVersion:1,agentPresetId:'standard'}}
  let reads=0,ensures=0,current:string|undefined
  f.port.list=async()=>[]
  f.port.read=async sessionId=>{reads++;assert.equal(sessionId,run.sessionId);return run}
  f.port.ensure=async()=>{ensures++;throw Error('运行会话不能走普通绑定入口')}
  f.port.current=()=>current
  f.port.adopt=async()=>{throw Error('专用运行不得领养')}
  f.port.readRunSession=async sessionId=>sessionId
  f.port.open=sessionId=>{current=sessionId;opened.push(sessionId)}
  await f.client.openSession(run.sessionId)
  // 原生会话切换通知会紧随 open 到达；专用运行会话必须沿用刚完成的精确读取，
  // 不能退回普通 ensure 路径而把已经打开的结果标成绑定失败。
  await f.client.select(run.sessionId)
  assert.equal(reads,1)
  assert.equal(ensures,0)
  assert.deepEqual(opened,[run.sessionId])
  assert.equal(f.client.getSnapshot().status,'ready')
  assert.equal(f.client.getSnapshot().conversation?.sessionId,run.sessionId)
  assert.match(f.blocks.get(run.sessionId)??'',/任务执行编排/)
})

test('恢复原生执行助手只读其原生会话，不领养为普通工作或继承父会话能力',async()=>{
  const f=fixture(),parent=f.client.select('parent')
  f.calls.get('parent')!.resolve(row('parent'));await parent
  await f.client.readCatalog()
  let ensures=0,catalogs=0
  f.port.isNativeChild=id=>id==='child'
  f.port.ensure=async()=>{ensures++;throw Error('子 Agent 会话不能作为普通工作会话接入。')}
  f.port.catalog=async()=>{catalogs++;throw Error('执行助手不能读取父工作目录')}
  await f.client.select('child')
  await f.client.retry()
  await f.client.readCatalog()
  assert.equal(ensures,0)
  assert.equal(catalogs,0)
  assert.equal(f.client.getSnapshot().sessionId,'child')
  assert.equal(f.client.getSnapshot().status,'idle')
  assert.equal(f.client.getSnapshot().conversation,undefined)
  assert.equal(f.client.getSnapshot().capabilities,undefined)
  assert.equal(f.client.getSnapshot().error,undefined)
  assert.equal(f.blocks.get('child'),undefined)
})

test('原生子会话分类迟到后清除旧绑定失败，旧请求不能重新阻断输入',async()=>{
  const f=fixture()
  let nativeChild=false
  f.port.isNativeChild=()=>nativeChild
  const initial=f.client.select('child'),initialRequest=f.calls.get('child')!
  nativeChild=true
  const identified=f.client.select('child')
  assert.equal(f.client.getSnapshot().status,'idle')
  initialRequest.reject(Error('子 Agent 会话不能作为普通工作会话接入。'))
  await initial;await identified
  assert.equal(f.client.getSnapshot().status,'idle')
  assert.equal(f.blocks.get('child'),undefined)
})

test('未被原生服务识别的绑定拒绝仍然失败关闭，不能按错误文案豁免',async()=>{
  const f=fixture()
  f.port.ensure=async()=>{throw Error('子 Agent 会话不能作为普通工作会话接入。')}
  await f.client.select('unknown')
  assert.equal(f.client.getSnapshot().status,'failed')
  assert.ok(f.blocks.get('unknown'))
})

test('从原生子会话打开工作后取消，立即撤下导航临时阻断而不创建子会话绑定',async()=>{
  const f=fixture(),adoption=deferred<string>(),controller=new AbortController()
  f.port.isNativeChild=id=>id==='child'
  f.port.current=()=> 'child'
  f.port.ensure=async id=>{assert.notEqual(id,'child');return row(id)}
  f.port.adopt=()=>adoption.promise
  await f.client.select('child')
  const opening=f.client.openConversation(row('work'),controller.signal)
  assert.ok(f.blocks.get('child'))
  controller.abort()
  assert.equal(f.blocks.get('child'),undefined)
  adoption.resolve('work');await opening
  assert.equal(f.client.getSnapshot().status,'idle')
})

test('业务绑定在原生领养后、打开前落定；丢回包时原创建身份可以续办',async()=>{
 const f=fixture(),requests:string[]=[],events:string[]=[];let attempt=0
 f.port.create=async input=>{requests.push(input.requestId);events.push('create');return {...row('new'),requestId:input.requestId}}
 f.port.adopt=async id=>{events.push('adopt');return id};f.port.open=id=>{events.push('open:'+id)}
 const beforeOpen=async(conversation:Conversation)=>{events.push('context:'+conversation.sessionId);if(attempt++===0)throw Error('context response lost')}
 await assert.rejects(f.client.create({beforeOpen}),/context response lost/)
 assert.deepEqual(events,['create','adopt','context:new']);assert.ok(f.client.getPendingCreation())
 await f.client.create({beforeOpen})
 assert.equal(requests[0],requests[1]);assert.equal(events.at(-1),'open:new');assert.equal(f.client.getPendingCreation(),undefined)
})

test('业务保存回执迟到且页面已变时，完成保存但不打开主会话',async()=>{
 const f=fixture(),saved=deferred<void>(),opened:string[]=[];let mayOpen=true
 f.port.open=id=>opened.push(id)
 const operation=f.client.create({beforeOpen:()=>saved.promise,mayOpen:()=>mayOpen})
 await new Promise(resolve=>setImmediate(resolve));mayOpen=false;saved.resolve();await operation
 assert.deepEqual(opened,[]);assert.equal(f.client.getPendingCreation(),undefined)
})

test('创建只在真实原生open派发后通知固定session，取消或外部导航绝不通知',async()=>{
 for(const outcome of ['opened','cancelled','navigation'] as const){
  const f=fixture(),gate=deferred<void>(),events:string[]=[];let current='original',allowed=true
  f.port.current=()=>current;f.port.open=id=>{current=id;events.push('open:'+id)}
  const pending=f.client.create({beforeOpen:()=>gate.promise,mayOpen:()=>allowed,onOpened:sessionId=>{assert.equal(current,sessionId);events.push('notified:'+sessionId)}})
  await new Promise(resolve=>setImmediate(resolve))
  if(outcome==='cancelled')allowed=false
  if(outcome==='navigation')current='other'
  gate.resolve();const result=await pending
  assert.equal(result.sessionId,'new')
  assert.deepEqual(events,outcome==='opened'?['open:new','notified:new']:[],outcome)
 }
})


test('原生页切群、目录或同级其他对象后，创建迟到不重开原生页',async()=>{
 for(const change of [{view:'messages',messageMode:'groups',groupTarget:{groupId:'g'}},{view:'messages',messageMode:'directory'},{view:'tasks',taskId:'different'},{view:'team',roleId:'different'}]){
  const f=fixture(),gate=deferred<void>(),opened:string[]=[]
  let location:any={view:change.view,messageMode:'native',taskId:'initial',roleId:'initial'}
  const start=homeCreationLocation(location);f.port.open=id=>opened.push(id)
  const operation=f.client.create({beforeOpen:()=>gate.promise,mayOpen:()=>homeCreationLocation(location)===start})
  await new Promise(resolve=>setImmediate(resolve));location={...location,...change};gate.resolve();await operation
  assert.deepEqual(opened,[])
  assert.equal(mayContinueHomeCreation(start,location,'new','new'),false)
 }
 assert.equal(mayContinueHomeCreation('original',{view:'messages',messageMode:'native'},'new','new'),true)
})

test('外部预约固定requestId/title跨客户端恢复，标题或请求身份变化不能复用pending',async()=>{
 const f=fixture(),requestId='11111111-1111-4111-8111-111111111111',seen:ConversationCreation[]=[],opened:string[]=[]
 f.port.create=async input=>{seen.push(input);return {...row('builder'),title:input.title??'default',requestId:input.requestId}}
 f.port.open=id=>opened.push(id)
 await assert.rejects(f.client.create({requestId,title:'新业务',beforeOpen:async()=>{throw Error('bind lost')}}),/bind lost/)
 assert.deepEqual(f.client.getPendingCreation(),{requestId,title:'新业务'})
 await assert.rejects(f.client.create({requestId,title:'改名'}))
 await assert.rejects(f.client.create({requestId:'22222222-2222-4222-8222-222222222222',title:'新业务'}))
 assert.equal(seen.length,1);assert.deepEqual(opened,[])
 const restored=new BindingClient(f.port)
 await restored.create({requestId,title:'新业务'})
 assert.deepEqual(seen,[{requestId,title:'新业务'},{requestId,title:'新业务'}])
 assert.deepEqual(opened,['builder'])
})
test('显式创建标题回包不一致时不领养、不绑定、不打开',async()=>{
 const f=fixture();let adopted=0,bound=0,opened=0
 f.port.create=async input=>({...row('builder'),title:'另一标题',requestId:input.requestId})
 f.port.adopt=async id=>{adopted++;return id};f.port.open=()=>{opened++}
 await assert.rejects(f.client.create({title:'新业务',beforeOpen:async()=>{bound++}}))
 assert.equal(adopted,0);assert.equal(bound,0);assert.equal(opened,0)
})

test('openSessionResult报告本次真实dispatch，自身布局commit中止signal仍是opened，旧接口保留void',async()=>{
 const f=fixture(),abort=new AbortController(),opened:string[]=[]
 f.port.ensure=async id=>row(id);f.port.current=()=> 'A';f.port.open=id=>{opened.push(id);abort.abort()}
 await f.client.select('A')
 assert.equal(await f.client.openSessionResult('A',abort.signal,()=>true),'opened')
 assert.equal(abort.signal.aborted,true);assert.deepEqual(opened,['A'])
 const compatible:Promise<void>=f.client.openSession('A')
 assert.equal(await compatible,undefined);assert.deepEqual(opened,['A','A'])
})
test('openSessionResult在同ID已选时仍区分read/adopt期间外部取消，不以当前ID伪造commit',async()=>{
 for(const stage of ['read','adopt'] as const){
  const f=fixture(),abort=new AbortController(),gate=deferred<void>(),opened:string[]=[]
  f.port.current=()=> 'A';f.port.ensure=async id=>row(id);f.port.open=id=>opened.push(id)
  await f.client.select('A');const before=f.client.getSnapshot()
  f.port.read=async id=>{if(stage==='read')await gate.promise;return row(id)}
  f.port.adopt=async id=>{if(stage==='adopt')await gate.promise;return id}
  const pending=f.client.openSessionResult('A',abort.signal,()=>true)
  await new Promise(resolve=>setImmediate(resolve));abort.abort();gate.resolve()
  assert.equal(await pending,'cancelled',stage)
  assert.deepEqual(opened,[],stage);assert.deepEqual(f.client.getSnapshot(),before,stage)
 }
})


test('目录显式refresh代次贯穿追加页，新刷新换代，取消信号立即生效且旧页不能回写',async()=>{
 const f=fixture(),later=deferred<{items:Conversation[]}>(),waiting=deferred<void>(),abort=new AbortController();let phase=0
 f.port.listPage=async input=>{if(phase)return {items:[]};if(input.cursor){waiting.resolve();return later.promise}return {items:[row('first')],nextCursor:'later'}}
 const initial=f.client.getDirectorySnapshot().generation,pending=f.client.refreshDirectory(abort.signal);await waiting.promise
 const first=f.client.getDirectorySnapshot();assert.ok(first.generation>initial);assert.equal(first.ownerId,'owner');assert.equal(first.signal?.aborted,false)
 const generation=first.generation;abort.abort();assert.equal(first.signal?.aborted,true);later.resolve({items:[row('ignored')]});await pending;assert.equal(f.client.getDirectorySnapshot().generation,generation);assert.deepEqual(f.client.getDirectorySnapshot().rows.map(row=>row.sessionId),['first'])
 phase=1;await f.client.refreshDirectory();const next=f.client.getDirectorySnapshot();assert.ok(next.generation>generation);assert.equal(next.ownerId,undefined);assert.deepEqual(next.rows,[])
})


test('目录请求完成后上游取消仍撤销该代身份读取资格，不必等待另一轮刷新',async()=>{
 const f=fixture(),abort=new AbortController();f.port.list=async()=>[row('kept')]
 await f.client.refreshDirectory(abort.signal);const snapshot=f.client.getDirectorySnapshot();assert.equal(snapshot.signal?.aborted,false)
 abort.abort();assert.equal(snapshot.signal?.aborted,true);assert.deepEqual(snapshot.rows.map(row=>row.sessionId),['kept'],'取消只隔离迟到身份，不删除已读目录')
})
