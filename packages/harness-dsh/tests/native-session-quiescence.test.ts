import test, {type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import {Context} from '@deepseek-ai/cordis'
import {type Agent, type CreateAgentOptions} from '@deepseek-ai/dsh-agent'
import type {AgentLoop, Config} from '@deepseek-ai/dsh-agent-loop'
import {SessionStore, SessionId, SessionSeq, type SessionHeader, type SessionEvent} from '@deepseek-ai/dsh-session'
import type {SessionPersistence, SessionHandle} from '@deepseek-ai/dsh-session-persistence'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {LlmRuntime, LlmAdapter} from '@deepseek-ai/dsh-llm'
import '@deepseek-ai/dsh-session-title'
import {patchedNativePackage} from './fixtures/native-patched-package.ts'
import {deferred} from './fixtures/native-subagent-admission.ts'
import {prepareTeamPurgeNativeManifest,type TeamPurgeNativeRead} from '../src/team-purge-native-preparation.ts'

type Lease = Readonly<{assertCurrent(): undefined}>
type Quiescence = Readonly<{sessionIds: readonly SessionId[]; signal: AbortSignal; assertCurrent(): undefined}>
type QuiescentLoop = AgentLoop & {
 withSessionQuiescence<T>(ids: readonly SessionId[], lease: Lease, operation: (input: Quiescence) => T | PromiseLike<T>, signal?: AbortSignal): Promise<T>
}
type PurgeStore = SessionPersistence & {
 inspectPurgeSnapshot(id: SessionId, options?: {signal?: AbortSignal}): Promise<TeamPurgeNativeRead>
 purgeWithAdmission(id: SessionId, request: {requestId: string; snapshotHash: string; manifestHash:string}, policy: (input: {header: SessionHeader; events: readonly SessionEvent[]}) => Lease, options?: {signal?: AbortSignal}): Promise<{requestId: string}>
}
const options = {timeout: 15000}
const immediate = () => new Promise<void>(resolve => setImmediate(resolve))
const lease = (check = () => {}): Lease => Object.freeze({assertCurrent() {check(); return undefined}})
const route = {provider: 'quiescence-no-model', model: 'never'}
class NoModel extends LlmAdapter {
 calls = 0
 async resolveModel(provider: string, model: string) {return {provider, id: model, name: model, inputModalities: ['text'] as const}}
 async *stream(): AsyncIterable<never> {this.calls++; throw Error('关闭生命周期测试不得调用模型')}
}

/** 真正的固定 SDK Factory/Agent/Session/JSONL；仅测试的暂停点和错误由明确夹具注入。 */
async function fixture(t: TestContext, agents: Config['agents'] = []) {
 const base = await patchedNativePackage<typeof import('@deepseek-ai/dsh-session-persistence')>(t, {
  packageName: '@deepseek-ai/dsh-session-persistence', compatBasename: 'dsh-session-persistence-0.2.1-rc.2-open-admission',
 })
 const backend = await patchedNativePackage<typeof import('@deepseek-ai/dsh-session-persistence-jsonl')>(t, {
  packageName: '@deepseek-ai/dsh-session-persistence-jsonl', compatBasename: 'dsh-session-persistence-jsonl-0.2.1-rc.2-open-admission',
  overrides: {'@deepseek-ai/dsh-session-persistence': base.root},
 })
 const registry = await patchedNativePackage<typeof import('@deepseek-ai/dsh-agent')>(t, {
  packageName: '@deepseek-ai/dsh-agent', compatBasename: 'dsh-agent-0.2.1-rc.2-announcement-abort',
 })
 const pkg = await patchedNativePackage<typeof import('@deepseek-ai/dsh-agent-loop')>(t, {
  packageName: '@deepseek-ai/dsh-agent-loop', compatBasename: 'dsh-agent-loop-0.2.1-rc.2-work-admission',
  overrides: {'@deepseek-ai/dsh-session-persistence': base.root, '@deepseek-ai/dsh-agent': registry.root},
 })
 const root = await mkdtemp(join(tmpdir(), 'teloa-native-quiescence-')), ctx = new Context(), adapter = new NoModel()
 t.after(async () => {await ctx.fiber.dispose(); assert.equal(adapter.calls, 0); await rm(root, {recursive: true, force: true})})
 for (const plugin of [LlmRuntime, SessionStore, SessionProjectionRegistry, SystemPrompt, ToolRuntime, registry.namespace.AgentRegistry]) await ctx.plugin(plugin)
 await ctx.plugin(backend.namespace, {root, compression: 'none'})
 ctx.llm.registerAdapter([route.provider], adapter)
 const configured = deferred<Agent>()
 if (agents.length) ctx.on('agent/created', ({agent}) => {configured.resolve(agent); return undefined})
 const fiber = ctx.plugin(pkg.namespace.AgentLoop, {agents}); await fiber
 const loop = ctx.agentLoop as QuiescentLoop, store = ctx.sessionPersistence as PurgeStore
 const sessions = Reflect.get(ctx, 'sessions') as unknown as SessionStore
 const create = (id: string, extra: Partial<CreateAgentOptions> = {}) => ctx.agents.create({sessionId: SessionId(id), agentOptions: route,
  seed: [{type: 'session/title', seq: SessionSeq(0), time: 1, data: {title: 'current v4 test session', messageSeqs: [], source: {kind: 'user'}}}], ...extra})
 return {ctx, fiber, loop, store, sessions, root, pkg, configured, create}
}

test('批量关闭真正释放写入者，回调期间三种启动路径均被挡住，其他会话不受影响', options, async t => {
 const f = await fixture(t), a = await f.create('a'), b = await f.create('b'), other = await f.create('other')
 let saved: Quiescence | undefined
 const result = await f.loop.withSessionQuiescence([b.agent.id, a.agent.id], lease(), async input => {
  saved = input; assert.ok(Object.isFrozen(input) && Object.isFrozen(input.sessionIds)); assert.deepEqual(input.sessionIds, ['a', 'b'])
  for (const id of input.sessionIds) {
   assert.equal(f.ctx.agents.get(id), undefined); assert.equal(f.sessions.get(id), undefined)
   const writer = await f.store.open(id, 'write'); await writer.close()
   await assert.rejects(f.create(id), {code: 'busy'})
   await assert.rejects(f.ctx.agents.resume({resumeSessionId: id, agentOptions: route}), {code: 'busy'})
   await assert.rejects(f.loop.create(id, route), {code: 'busy'})
  }
  assert.equal(f.ctx.agents.get(other.agent.id), other.agent)
  input.assertCurrent(); return 'owned writers released'
 })
 assert.equal(result, 'owned writers released'); assert.throws(() => saved!.assertCurrent(), {code: 'inactive'})
 const resumed = await f.ctx.agents.resume({resumeSessionId: a.agent.id, agentOptions: route}); assert.notEqual(resumed.agent, a.agent)
 await a.dispose(); assert.equal(f.ctx.agents.get(a.agent.id), resumed.agent, '旧 disposer 不移除相同身份的新生命周期')
})

test('缺少完整生命周期所有权时整批拒绝，不把单独 Session 当作已经关闭的 Agent', options, async t => {
 const f = await fixture(t), owned = await f.create('owned'), unowned = f.sessions.create(SessionId('unowned'))
 let called = false
 await assert.rejects(f.loop.withSessionQuiescence([owned.agent.id, unowned.id], lease(), () => {called = true}), {code: 'not-owned'})
 assert.equal(called, false); assert.equal(f.ctx.agents.get(owned.agent.id), owned.agent); assert.equal(f.sessions.get(unowned.id), unowned)
})

for (const kind of ['create', 'resume'] as const) test(`${kind}尚在setup时整批拒绝，完成后可关闭，迟到启动不会穿过栅栏`, options, async t => {
 const f = await fixture(t), owned = await f.create('owned'), entered = deferred<void>(), gate = deferred<void>(), id = SessionId('starting')
 t.after(() => gate.resolve())
 if (kind === 'resume') {const cold = await f.create(id); await cold.dispose()}
 const setup = async () => {entered.resolve(); await gate.promise}
 const started = kind === 'create' ? f.create(id, {setup}) : f.ctx.agents.resume({resumeSessionId: id, agentOptions: route, setup})
 await entered.promise
 await assert.rejects(f.loop.withSessionQuiescence([owned.agent.id, id], lease(), () => assert.fail('启动中不得关闭其他对象')), {code: 'starting'})
 assert.equal(f.ctx.agents.get(owned.agent.id), owned.agent)
 gate.resolve(); const handle = await started
 await f.loop.withSessionQuiescence([id], lease(), () => {assert.equal(f.ctx.agents.get(id), undefined)})
 await handle.dispose(); assert.equal(f.ctx.agents.get(owned.agent.id), owned.agent)
})

test('配置启动和子代理也持有真实关闭句柄，明确关闭子代理不自动关闭父级', options, async t => {
 const id = SessionId('configured'), f = await fixture(t, [{id: 'configured-role', sessionId: id, ...route}])
 const parent = await f.configured.promise; await immediate()
 const child = await f.create('child', {parentAgent: parent, meta: {origin: 'subagent', parentSession: id, delegationDepth: 1}})
 await f.loop.withSessionQuiescence([child.agent.id], lease(), () => {assert.equal(f.ctx.agents.get(id), parent)})
 await f.loop.withSessionQuiescence([id], lease(), () => {assert.equal(f.ctx.agents.get(id), undefined)})
})

test('关闭等待真实maintenance结束；中途取消仍要等待原生清理，不能提前释放栅栏', options, async t => {
 const f = await fixture(t), {agent} = await f.create('maintaining'), entered = deferred<void>(), aborted = deferred<void>(), gate = deferred<void>(), caller = new AbortController()
 t.after(() => gate.resolve())
 const maintenance = agent.runMaintenance(async signal => {
  signal.addEventListener('abort', () => aborted.resolve(), {once: true}); entered.resolve(); await gate.promise
 })
 const maintenanceResult = maintenance.catch(error => error)
 await entered.promise
 let called = false, settled = false
 const closing = f.loop.withSessionQuiescence([agent.id], lease(), () => {called = true}, caller.signal).finally(() => {settled = true})
 const rejected = assert.rejects(closing, /cancel closing/)
 await aborted.promise; caller.abort(Error('cancel closing')); await immediate()
 assert.equal(settled, false); assert.equal(called, false)
 await assert.rejects(f.create(agent.id), {code: 'busy'})
 gate.resolve(); await rejected; await maintenanceResult
 assert.equal(f.ctx.agents.get(agent.id), undefined); const writer = await f.store.open(agent.id, 'write'); await writer.close()
})

test('非法、异步、已撤销许可及预先取消不关闭会话；关闭后撤权不运行外部回调', options, async t => {
 const f = await fixture(t), {agent} = await f.create('permission'), abort = new AbortController(); abort.abort(Error('already cancelled'))
 for (const ids of [[], [agent.id, agent.id], Array<SessionId>(1), [SessionId('')]]) {
  await assert.rejects(f.loop.withSessionQuiescence(ids, lease(), () => assert.fail()), {code: 'invalid-request'})
  assert.equal(f.ctx.agents.get(agent.id), agent)
 }
 for (const invalid of [undefined, {assertCurrent() {}}, Object.freeze({get assertCurrent() {throw Error('getter must never run')}}), Object.freeze({assertCurrent() {return Promise.reject(Error('async rejected'))}})]) {
  await assert.rejects(f.loop.withSessionQuiescence([agent.id], invalid as Lease, () => assert.fail()), {code: 'invalid-request'})
  assert.equal(f.ctx.agents.get(agent.id), agent)
 }
 await assert.rejects(f.loop.withSessionQuiescence([agent.id], lease(), () => assert.fail(), abort.signal), /already cancelled/)
 await assert.rejects(f.loop.withSessionQuiescence([agent.id], lease(() => {throw Error('revoked')}), () => assert.fail()), /revoked/)
 assert.equal(f.ctx.agents.get(agent.id), agent)
 let checks = 0
 await assert.rejects(f.loop.withSessionQuiescence([agent.id], lease(() => {if (++checks > 1) throw Error('revoked after shutdown')}), () => assert.fail()), /revoked after shutdown/)
 assert.equal(f.ctx.agents.get(agent.id), undefined)
 await immediate()
})

test('回调失败释放整批栅栏；失败的新建也不残留启动锁，均可通过当前原生日志恢复', options, async t => {
 const f = await fixture(t), {agent} = await f.create('callback-failure')
 await assert.rejects(f.loop.withSessionQuiescence([agent.id], lease(), () => {throw Error('durable coordinator refused')}), /coordinator refused/)
 const restored = await f.ctx.agents.resume({resumeSessionId: agent.id, agentOptions: route})
 assert.notEqual(restored.agent, agent)
 const id = SessionId('failed-start')
 await assert.rejects(f.create(id, {setup: () => {throw Error('setup refused')}}), /setup refused/)
 await f.loop.withSessionQuiescence([id], lease(), () => undefined)
 await f.create(id)
})

test('重叠请求不部分关闭，取消后的回调必须结束才解锁；不重叠会话可以并行处理', options, async t => {
 const f = await fixture(t), a = await f.create('a'), b = await f.create('b'), entered = deferred<Quiescence>(), gate = deferred<void>(), caller = new AbortController()
 t.after(() => gate.resolve())
 let settled = false
 const first = f.loop.withSessionQuiescence([a.agent.id], lease(), async input => {entered.resolve(input); await gate.promise; return 'durable result'}, caller.signal).finally(() => {settled = true})
 const input = await entered.promise
 await assert.rejects(f.loop.withSessionQuiescence([a.agent.id, b.agent.id], lease(), () => assert.fail()), {code: 'busy'})
 assert.equal(f.ctx.agents.get(b.agent.id), b.agent)
 await f.loop.withSessionQuiescence([b.agent.id], lease(), () => undefined)
 caller.abort(Error('callback cancelled')); await immediate(); assert.equal(settled, false); assert.throws(() => input.assertCurrent(), /callback cancelled/)
 await assert.rejects(f.create(a.agent.id), {code: 'busy'})
 gate.resolve(); assert.equal(await first, 'durable result', '不能丢弃已由调用方确认的持久结果')
})

test('工厂卸载等待已开始的回调结束，失效的许可不再允许产生新副作用', options, async t => {
 const f = await fixture(t), {agent} = await f.create('factory'), entered = deferred<Quiescence>(), gate = deferred<void>()
 t.after(() => gate.resolve())
 const operation = f.loop.withSessionQuiescence([agent.id], lease(), async input => {entered.resolve(input); await gate.promise})
 const input = await entered.promise; let disposed = false
 const disposing = f.fiber.dispose().then(() => {disposed = true}); await immediate()
 assert.equal(disposed, false); assert.throws(() => input.assertCurrent(), /inactive|not active/)
 gate.resolve(); await operation; await disposing
})

for (const kind of ['create', 'resume'] as const) test(`${kind}取消后的迟到writer仍占启动状态，实际close完成后才能进入回调`, options, async t => {
 const f = await fixture(t), id = SessionId('late-owner'), entered = deferred<void>(), gate = deferred<void>(), closed = deferred<void>(), caller = new AbortController()
 t.after(() => gate.resolve())
 if (kind === 'resume') {const cold = await f.create(id); await cold.dispose()}
 const delay = async (handle: SessionHandle) => {
  const close = handle.close.bind(handle)
  handle.close = async () => {await close(); closed.resolve()}
  entered.resolve(); await gate.promise; return handle
 }
 if (kind === 'create') {
  const original = f.store.create.bind(f.store)
  f.store.create = async (...args) => delay(await original(...args))
 } else {
  const original = f.store.open.bind(f.store)
  f.store.open = async (...args) => delay(await original(...args))
 }
 const started = kind === 'create' ? f.create(id, {signal: caller.signal}) : f.ctx.agents.resume({resumeSessionId: id, agentOptions: route, signal: caller.signal})
 const rejected = assert.rejects(started, /abandon load/)
 await entered.promise; caller.abort(Error('abandon load')); await rejected
 await assert.rejects(f.loop.withSessionQuiescence([id], lease(), () => assert.fail('迟到writer还没close')), {code: 'starting'})
 gate.resolve(); await closed.promise; await immediate()
 await f.loop.withSessionQuiescence([id], lease(), () => {assert.equal(f.ctx.agents.get(id), undefined)})
})

test('实际关闭失败不进入回调，后续请求不能把未确认的清理当作成功', options, async t => {
 const f = await fixture(t), original = f.store.create.bind(f.store)
 f.store.create = async (...args) => {
  const handle = await original(...args), close = handle.close.bind(handle)
  handle.close = async () => {await close(); throw Error('injected close acknowledgement failure')}
  return handle
 }
 const {agent} = await f.create('failed-close'); let called = false
 await assert.rejects(f.loop.withSessionQuiescence([agent.id], lease(), () => {called = true}), /close acknowledgement|disposal|quiescence/)
 assert.equal(called, false)
 await assert.rejects(f.loop.withSessionQuiescence([agent.id], lease(), () => {called = true}), {code: 'not-owned'})
 assert.equal(called, false)
})

test('迟到writer的关闭即使以undefined拒绝也保留未决状态，不冒充已释放', options, async t => {
 const f = await fixture(t), original = f.store.create.bind(f.store), entered = deferred<void>(), gate = deferred<void>(), failed = deferred<void>(), caller = new AbortController(), id = SessionId('late-close-failed')
 t.after(() => gate.resolve())
 f.store.create = async (...args) => {
  const handle = await original(...args), close = handle.close.bind(handle)
  handle.close = async () => {await close(); failed.resolve(); return Promise.reject(undefined)}
  entered.resolve(); await gate.promise; return handle
 }
 const created = f.create(id, {signal: caller.signal}), rejected = assert.rejects(created, /caller left/)
 await entered.promise; caller.abort(Error('caller left')); await rejected
 gate.resolve(); await failed.promise; await immediate()
 await assert.rejects(f.loop.withSessionQuiescence([id], lease(), () => assert.fail('关闭未确认')), {code: 'not-owned'})
})

test('关闭后在同一栅栏内核对真实当前日志并清除，原身份在退出和重新挂载后均不能复活', options, async t => {
 const f = await fixture(t), {agent} = await f.create('permanent')
 agent.session.append('session/title', {title: 'current v4 confidential conversation', messageSeqs: [], source: {kind: 'user'}})
 await f.sessions.flush(agent.session)
 const requestId = randomUUID()
 const receipt = await f.loop.withSessionQuiescence([agent.id], lease(), async input => {
  const {snapshotHash,manifestHash} = await f.store.inspectPurgeSnapshot(agent.id, {signal: input.signal})
  input.assertCurrent()
  return f.store.purgeWithAdmission(agent.id, {requestId, snapshotHash,manifestHash}, () => lease(input.assertCurrent), {signal: input.signal})
 })
 assert.equal(receipt.requestId, requestId); assert.equal(await f.store.stat(agent.id), undefined)
 assert.ok((await readdir(f.root, {recursive: true})).every(path => !path.endsWith('.jsonl')))
 await assert.rejects(f.ctx.agents.resume({resumeSessionId: agent.id, agentOptions: route}), /not found/)
 await assert.rejects(f.create(agent.id), /not found/)
 await f.fiber.dispose(); await f.ctx.plugin(f.pkg.namespace.AgentLoop, {agents: []})
 await assert.rejects(f.ctx.agents.resume({resumeSessionId: agent.id, agentOptions: route}), /not found/)
})

test('真实清单准备关闭独占父子与冷会话，保留共享父链并在读取期间限制重启', options, async t => {
 const f=await fixture(t),root=await f.create('prepare-root'),cold=await f.create('prepare-cold'),shared=await f.create('prepare-shared'),other=await f.create('prepare-other')
 const child=await f.create('prepare-child',{parentAgent:root.agent,meta:{origin:'subagent',parentSession:root.agent.id,delegationDepth:1}})
 const foreign=await f.create('prepare-foreign',{parentAgent:shared.agent,meta:{origin:'subagent',parentSession:shared.agent.id,delegationDepth:1}})
 for(const handle of [root,cold,shared,other,child,foreign])await f.sessions.flush(handle.agent.session)
 await cold.dispose()
 const context={ownerId:'native-preparation-owner',scope:'SOC',archiveRequestId:randomUUID()},read:string[]=[],batches:string[][]=[]
 const references=[root,cold,shared].map(handle=>({sessionId:handle.agent.id,scopes:['SOC'],unresolved:false,referenceHash:'a'.repeat(64)}))
 references.push({sessionId:foreign.agent.id,scopes:['general'],unresolved:false,referenceHash:'b'.repeat(64)})
 const result=await prepareTeamPurgeNativeManifest(context,{
  source:async()=>({...context,references}),list:signal=>f.store.list({signal}),attached:()=>f.sessions.list(),retained:async()=>[],
  quiesce:(ids,seal,operation,signal)=>{batches.push([...ids]);return f.loop.withSessionQuiescence(ids.map(SessionId),seal,operation,signal)},
  inspect:async(id,signal)=>{
   read.push(id);assert.equal(f.ctx.agents.get(SessionId(id)),undefined);assert.equal(f.sessions.get(SessionId(id)),undefined)
   await assert.rejects(f.ctx.agents.resume({resumeSessionId:SessionId(id),agentOptions:route}),{code:'busy'})
   return f.store.inspectPurgeSnapshot(SessionId(id),{signal})
  },
 },lease(),new AbortController().signal)
 assert.deepEqual(result.blockedBy,[]);assert.deepEqual(batches,[['prepare-child','prepare-cold','prepare-root']]);assert.deepEqual(read,batches[0])
 assert.deepEqual(result.sessions.map(row=>[row.sessionId,row.action]),[['prepare-child','purge'],['prepare-cold','purge'],['prepare-foreign','retain'],['prepare-root','purge'],['prepare-shared','retain']])
 for(const handle of [shared,foreign,other])assert.equal(f.ctx.agents.get(handle.agent.id),handle.agent)
 for(const handle of [root,cold,child])assert.equal(f.ctx.agents.get(handle.agent.id),undefined)
 assert.equal((await f.store.list()).length,6,'准备清单不会删除日志')
 assert.ok(!JSON.stringify(result).includes('current v4 test session'))
 const resumed=await f.ctx.agents.resume({resumeSessionId:root.agent.id,agentOptions:route});assert.notEqual(resumed.agent,root.agent,'准备完成后不会冒充已建立持久清除栅栏')
})

test('公开类型只允许同步当前许可和只读批次，不把关闭回调变成模型工具', options, async t => {
 const f = await fixture(t), path = join(f.pkg.root, 'quiescence-contract.ts')
 await writeFile(path, `import type {AgentLoop,AgentLoopSessionQuiescenceLease,AgentLoopSessionQuiescenceError} from './lib/types/index.js'
declare const loop:AgentLoop
declare const ids:Parameters<AgentLoop['withSessionQuiescence']>[0]
const lease:AgentLoopSessionQuiescenceLease=Object.freeze({assertCurrent(){return undefined}})
const result:Promise<number>=loop.withSessionQuiescence(ids,lease,async input=>{
 input.assertCurrent()
 // @ts-expect-error fixed batch
 input.sessionIds.push(ids[0]!)
 // @ts-expect-error immutable callback context
 input.signal=new AbortController().signal
 return 1
})
// @ts-expect-error async lease cannot authorize effects
loop.withSessionQuiescence(ids,Object.freeze({async assertCurrent(){}}),()=>1)
declare const error:AgentLoopSessionQuiescenceError
const code:'invalid-request'|'inactive'|'busy'|'starting'|'not-owned'=error.code
`)
 const program = ts.createProgram([path], {noEmit: true, strict: true, skipLibCheck: true, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022, typeRoots: [fileURLToPath(new URL('../../../node_modules/@types', import.meta.url))]})
 assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')), [])
 const manifest = JSON.parse(await readFile(new URL('../compat/dsh-agent-loop-0.2.1-rc.2-work-admission.json', import.meta.url), 'utf8'))
 assert.ok(manifest.api.includes('AgentLoop.withSessionQuiescence'))
})
