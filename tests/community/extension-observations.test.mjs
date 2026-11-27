import assert from 'node:assert/strict'
import { test } from 'node:test'
import { protocolFixture } from './protocol-fixture.mjs'
import { adoptTestExtension } from './extensions/platform-fixture.mjs'

const stopped = { installed: true, selected: false, active: 0, rows: 1, runtime: 'stopped' }
const running = { ...stopped, selected: true, active: 1, runtime: 'running' }

function reader(team, readStatus) {
  const end = new AbortController()
  const changes = new EventTarget()
  return {
    port: {
      selection: team.selection,
      closed: end.signal,
      readStatus,
      onChange(listener, signal) {
        changes.addEventListener('change', listener, { signal })
      },
    },
    close: () => end.abort(),
    changed: () => changes.dispatchEvent(new Event('change')),
  }
}

test('only a live observation for the current edition and permission can report extension state', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const owner = await f.json('GET', '/api/session')
  const archive = Buffer.from('synthetic observation fixture')
  const a = await adoptTestExtension(f, '甲组', archive)
  const b = await adoptTestExtension(f, '乙组', archive)
  await Promise.all([a.upload(), b.upload()])
  const { receipt } = await f.json('POST', a.path, a.command('run', 0))
  const observe = f.ctx.get('observeExtensionHost')
  const runtime = async () => (await f.json('GET', a.base)).runtime
  const gate = Promise.withResolvers(),
    entered = Promise.withResolvers()
  const slow = reader(a, () => {
    entered.resolve()
    return gate.promise
  })
  await assert.rejects(observe(owner, receipt, reader(b, () => running).port))
  await assert.rejects(observe({ ...owner, userId: b.target.nodeId }, receipt, slow.port))
  const detach = await observe(owner, receipt, slow.port)
  const prior = runtime()
  await entered.promise
  let result = stopped
  const actual = reader(a, async () => result)
  await observe(owner, receipt, actual.port)
  assert.equal(await prior, 'unverified')
  gate.resolve(running)
  detach()
  slow.close()
  assert.equal(await runtime(), 'stopped')
  for (const [state, expected] of [
    [running, 'running'],
    [{ ...running, selected: false }, 'running'],
    [{ ...stopped, selected: true }, 'stopped'],
    [{ installed: false, selected: false, rows: 0, active: 0, runtime: 'absent' }, 'absent'],
    [{ ...running, rows: 2, runtime: 'partial' }, 'partial'],
    [{ ...stopped, runtime: 'transitioning' }, 'transitioning'],
    [{ ...stopped, runtime: 'failed' }, 'failed'],
    [{ ...running, active: 12 }, 'unverified'],
    [{ ...running, runtime: 'stopped' }, 'unverified'],
    [{ ...stopped, runtime: 'absent' }, 'unverified'],
    [{ ...running, installed: false }, 'unverified'],
    [{ ...running, runtime: 'partial' }, 'unverified'],
    [{ ...stopped, runtime: 'partial' }, 'unverified'],
  ]) {
    result = state
    assert.equal(await runtime(), expected)
  }
  const started = Promise.withResolvers(),
    reply = Promise.withResolvers()
  const late = reader(a, () => {
    started.resolve()
    return reply.promise
  })
  await observe(owner, receipt, late.port)
  const pending = runtime()
  await started.promise
  const { receipt: prepare } = await f.json('POST', a.path, a.command('prepare', 1))
  reply.resolve(running)
  assert.equal(await pending, 'unverified')
  await assert.rejects(observe(owner, receipt, actual.port))
  result = running
  await observe(owner, prepare, actual.port)
  assert.equal(await runtime(), 'unverified')
  result = stopped
  assert.equal(await runtime(), 'stopped')
  assert.equal((await f.json('GET', b.base)).runtime, 'unverified')
  actual.close()
  assert.equal(await runtime(), 'unverified')
})

test('a stalled host shares one bounded read across directory and details and recovers after an invalidation', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const owner = await f.json('GET', '/api/session')
  const a = await adoptTestExtension(f, '设备组', Buffer.from('synthetic host timeout'))
  await a.upload()
  const { receipt } = await f.json('POST', a.path, a.command('run', 0))
  const stalled = Promise.withResolvers()
  let reads = 0
  const source = reader(a, () => (++reads === 1 ? stalled.promise : Promise.resolve(stopped)))
  await f.ctx.get('observeExtensionHost')(owner, receipt, source.port)
  const directory = async () => (await f.json('GET', '/api/extensions')).items[0].runtime
  const details = async () => (await f.json('GET', a.base)).runtime
  try {
    assert.deepEqual(
      await Promise.all([directory(), details(), directory()]),
      Array(3).fill('unverified'),
    )
    assert.equal(await details(), 'unverified')
    assert.equal(reads, 1)
    source.changed()
    assert.equal(await details(), 'stopped')
    stalled.resolve(running)
    assert.equal(await directory(), 'stopped')
  } finally {
    source.close()
    stalled.resolve(stopped)
  }
})
