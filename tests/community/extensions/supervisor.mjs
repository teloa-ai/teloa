import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { openExtensionSandbox } from '../../../packages/teloa/tool-executor/lib/index.js'

export async function exerciseSupervisor(t, { imageId, archive, digest, docker }) {
  const installationId = randomUUID()
  const socketPath = process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock'
  const cli = (...args) => docker('--host', 'unix://' + socketPath, ...args)
  const filter = ['--filter', 'label=ai.teloa.extension.installation=' + installationId]
  const volumeNames = async () =>
    (await cli('volume', 'ls', '-q', ...filter)).split('\n').filter(Boolean)
  const containerIds = async () =>
    (await cli('container', 'ls', '-aq', '--no-trunc', ...filter)).split('\n').filter(Boolean)
  t.after(async () => {
    for (const id of await containerIds()) await cli('rm', '-f', id)
    for (const name of await volumeNames()) await cli('volume', 'rm', name)
  })
  function team() {
    const selection = {
      teamId: randomUUID(),
      environmentId: randomUUID(),
      resourceId: randomUUID(),
      name: '@fixture/ledger',
      version: '1.0.0',
      digest,
    }
    const abort = new AbortController()
    const calls = []
    const grant = { run: true, manage: true }
    const permit = {
      revoked: abort.signal,
      async assertCurrent(target, action) {
        assert.deepEqual(target, selection)
        assert.ok(Object.isFrozen(target))
        calls.push(action)
        if (!grant[action]) throw Error('withdrawn')
      },
    }
    const open = (overrides = {}) =>
      openExtensionSandbox(
        { imageId, socketPath, installationId },
        { archive, selection, restore: false, hotReload: true, ...overrides },
        permit,
      )
    return { selection, grant, open, abort, calls }
  }
  const a = team(),
    b = team()
  await assert.rejects(a.open({ archive: Buffer.from('another package') }), {
    code: 'executor/invalid-input',
  })
  assert.deepEqual(a.calls, [])
  a.grant.manage = false
  await assert.rejects(a.open())
  assert.deepEqual(await volumeNames(), [])
  a.grant.manage = true
  const [one, two] = await Promise.all([a.open(), b.open()])
  const handles = [one, two]
  try {
    assert.equal(one.initial.runtime, 'absent')
    await assert.rejects(a.open())
    assert.deepEqual((await containerIds()).sort(), [one.containerId, two.containerId].sort())
    assert.equal((await volumeNames()).length, 4)
    const [info, other] = JSON.parse(await cli('inspect', one.containerId, two.containerId))
    for (const item of [info, other]) {
      assert.equal(item.Image, imageId)
      assert.equal(item.Config.User, '1000:1000')
      assert.equal(item.HostConfig.NetworkMode, 'none')
      assert.equal(item.HostConfig.ReadonlyRootfs, true)
      assert.equal(item.HostConfig.Privileged, false)
      assert.deepEqual(item.HostConfig.CapDrop, ['ALL'])
      assert.ok(item.HostConfig.SecurityOpt.includes('no-new-privileges:true'))
      assert.equal(item.HostConfig.PidsLimit, 96)
      assert.equal(item.HostConfig.Memory, 512 * 1024 * 1024)
      assert.equal(item.HostConfig.MemorySwap, item.HostConfig.Memory)
      assert.equal(item.HostConfig.NanoCpus, 1e9)
      assert.deepEqual(item.Mounts.map((m) => [m.Type, m.Destination, m.RW]).sort(), [
        ['volume', '/run/teloa/extension', false],
        ['volume', '/var/lib/teloa/extension', true],
      ])
      assert.ok(
        !item.Config.Env.some((value) =>
          /(?:TOKEN|PASSWORD|API_KEY|CREDENTIAL|DATABASE_URL|DOCKER_HOST)=/i.test(value),
        ),
      )
      assert.equal(item.HostConfig.LogConfig.Type, 'none')
    }
    const stateOf = (item) =>
      item.Mounts.find((m) => m.Destination === '/var/lib/teloa/extension').Name
    assert.notEqual(stateOf(info), stateOf(other))
    for (const host of [one, two])
      assert.equal((await host.request('install')).status.runtime, 'stopped')
    assert.ok(!a.calls.includes('run'))
    assert.equal((await one.request('enable')).status.runtime, 'running')
    assert.ok(a.calls.includes('run'))
    assert.equal(
      await cli('exec', one.containerId, 'cat', '/var/lib/teloa/extension/fixture-log'),
      'started',
    )
    assert.equal((await two.request('status')).status.runtime, 'stopped')
    // The controller removes a live container even if the browser never asks for status again.
    a.abort.abort()
    for (let i = 0; i < 80 && (await containerIds()).includes(one.containerId); i++)
      await delay(100)
    assert.deepEqual(await containerIds(), [two.containerId])
    await Promise.all([one.close(), one.close()])
    assert.equal((await volumeNames()).length, 3)
    await assert.rejects(one.request('status'))
    const binding = team()
    Object.assign(binding.selection, a.selection)
    binding.grant.run = false
    await assert.rejects(binding.open({ restore: true }))
    const reopened = await binding.open()
    handles.push(reopened)
    assert.equal(reopened.initial.runtime, 'stopped')
    assert.equal(reopened.initial.installed, true)
    assert.equal(
      await cli('exec', reopened.containerId, 'cat', '/var/lib/teloa/extension/fixture-log').then(
        (s) => s.split('\n').filter((e) => e === 'started').length,
      ),
      1,
    )
    await assert.rejects(reopened.request('enable'))
    await reopened.close()
    assert.equal((await two.request('enable')).status.runtime, 'running')
    assert.ok(!b.abort.signal.aborted)
    // Periodic re-check enforces a withdrawn grant when no explicit cancellation notification arrives.
    b.grant.run = false
    for (let i = 0; i < 180 && (await containerIds()).includes(two.containerId); i++)
      await delay(100)
    assert.deepEqual(await containerIds(), [])
    await two.close()
    assert.deepEqual((await volumeNames()).sort(), [stateOf(info), stateOf(other)].sort())
  } finally {
    await Promise.allSettled(handles.map((handle) => handle.close()))
  }
}
