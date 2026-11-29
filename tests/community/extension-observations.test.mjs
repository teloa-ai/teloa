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
    [{ ...running, selected: false, restartRequired: true }, 'running'],
    [{ ...stopped, selected: true, restartRequired: true }, 'stopped'],
    [{ ...running, restartRequired: true }, 'unverified'],
    [{ ...stopped, restartRequired: true }, 'unverified'],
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
    const detail = await f.json('GET', a.base)
    assert.equal(detail.runtime, expected)
    assert.deepEqual(
      detail.enablement,
      expected === 'unverified' || !state.installed
        ? null
        : {
            selected: state.selected,
            restartRequired: state.restartRequired === true,
          },
    )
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
  const otherTeam = await f.json('GET', b.base)
  assert.equal(otherTeam.runtime, 'unverified')
  assert.equal(otherTeam.enablement, null)
  actual.close()
  assert.equal((await f.json('GET', a.base)).enablement, null)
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

test('disabling blocks new uses and stale requests before a still-running host restarts', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const owner = await f.json('GET', '/api/session')
  const a = await adoptTestExtension(f, '扩展管理', Buffer.from('same edition'))
  await a.upload()
  const { receipt } = await f.json('POST', a.path, a.command('run', 0))
  let status = running
  const accepted = Promise.withResolvers(),
    finish = Promise.withResolvers()
  const entered = Promise.withResolvers(),
    late = Promise.withResolvers()
  let read = async () => status
  const source = reader(a, () => read())
  let uses = 0,
    changes = 0
  await f.ctx.get('observeExtensionHost')(owner, receipt, source.port, {
    entry: { open: () => ({ count: ++uses }), call: () => ({ count: ++uses }) },
    async setEnabled(selected) {
      changes++
      accepted.resolve()
      await finish.promise
      status = { ...running, selected, restartRequired: true }
      source.changed()
    },
  })
  const detail = await f.json('GET', a.base)
  assert.equal(detail.entry.permissionId, receipt.requestId)
  const base = a.base + '/versions/' + detail.versionId + '/permissions/' + receipt.requestId
  const oldChoice = { selected: false, revision: detail.control.revision }
  assert.equal((await f.api('POST', base + '/use?asEmployee=1')).status, 403)
  assert.equal((await f.api('GET', base + '/use', undefined, '')).status, 401)
  assert.deepEqual(await f.json('GET', base + '/use'), { count: 1 })
  read = () => {
    entered.resolve()
    return late.promise
  }
  const old = f.api('POST', base + '/use')
  try {
    await entered.promise
    read = async () => status
    source.changed()
    assert.equal((await old).status, 409)
    const refreshed = await f.json('GET', a.base)
    assert.equal((await f.api('POST', base + '/selection', oldChoice)).status, 409)
    const choice = { selected: false, revision: refreshed.control.revision }
    const pending = f.api('POST', base + '/selection', choice)
    await accepted.promise
    assert.equal((await f.json('GET', a.base)).entry, null)
    assert.equal((await f.api('POST', base + '/use')).status, 409)
    finish.resolve()
    assert.equal((await pending).status, 200)
    assert.equal((await f.api('POST', base + '/selection', choice)).status, 409)
    const disabled = await f.json('GET', a.base)
    assert.equal(disabled.runtime, 'running')
    assert.deepEqual(disabled.enablement, { selected: false, restartRequired: true })
    assert.equal(disabled.entry, null)
    assert.equal((await f.api('GET', base + '/use')).status, 409)
    assert.equal(uses, 1)
    assert.equal(changes, 1)
  } finally {
    late.resolve(running)
    finish.resolve()
    source.close()
  }
})

test('an installation detail cannot combine a previous grant with a newly attached host', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const owner = await f.json('GET', '/api/session')
  const team = await adoptTestExtension(f, '轮换运行许可', Buffer.from('synthetic extension'))
  await team.upload()
  const original = await f.json('POST', team.path, team.command('prepare', 0))
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const files = f.ctx.files.content
  const verify = files.verify.bind(files)
  // The detail has read its permission row but has not yet joined it to a live observation.
  files.verify = async (file) => {
    files.verify = verify
    entered.resolve()
    await release.promise
    return verify(file)
  }
  const pending = f.json('GET', team.base)
  try {
    await entered.promise
    const current = await f.json('POST', team.path, team.command('run', 1))
    const source = reader(team, () => running)
    t.after(() => source.close())
    await f.ctx.get('observeExtensionHost')(owner, current.receipt, source.port, {
      entry: { open: () => ({ opened: true }) },
    })
    release.resolve()
    const mixed = await pending
    assert.equal(mixed.permission.requestId, original.receipt.requestId)
    assert.equal(mixed.runtime, 'unverified')
    assert.equal(mixed.entry, null)
    assert.equal(mixed.control, null)
    const refreshed = await f.json('GET', team.base)
    assert.equal(refreshed.runtime, 'running')
    assert.equal(refreshed.entry.permissionId, current.receipt.requestId)
  } finally {
    release.resolve()
  }
})
