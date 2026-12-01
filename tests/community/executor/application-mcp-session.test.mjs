import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { canonicalJson, sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import { openApplicationMcp } from '../../../packages/teloa/tool-executor/lib/index.js'
import { DockerEngine } from '../../../packages/teloa/tool-executor/lib/docker.js'
import { preparedApplicationArchives } from '../../../packages/teloa/tool-executor/lib/application-archives.js'
import { containerRuntime, sampleMcp, stageApplicationPackages } from './cli-fixture.mjs'
import { until } from '../compose-project.mjs'

function scopeFor(resource) {
  return {
    sessionId: randomUUID(),
    executionId: randomUUID(),
    employeeId: randomUUID(),
    accountId: randomUUID(),
    resourceId: randomUUID(),
    versionId: randomUUID(),
    definitionDigest: sha256(canonicalJson(resource)),
    binding: Object.fromEntries(
      ['platformId', 'workspaceId', 'userId', 'nodeId', 'environmentId', 'teamId'].map((name) => [
        name,
        randomUUID(),
      ]),
    ),
    expiresAt: Date.now() + 90_000,
  }
}
const contents = (reply) => JSON.parse(reply.content[0].text)

test(
  'declining one stock tool preserves other authorized reads in the same employee session',
  { timeout: 90000 },
  async (t) => {
    const { resource, lock, archives } = sampleMcp()
    const driver = containerRuntime(t)
    const scope = scopeFor(resource)
    const signal = AbortSignal.timeout(75000)
    const deliveries = []
    const runtime = {
      open: async (...args) => {
        const run = await driver.open(...args)
        return {
          ...run,
          send: (frame) => {
            if (frame.method === 'tools/call') deliveries.push(frame.params.name)
            return run.send(frame)
          },
        }
      },
    }
    let allowedSession = true
    let checks = 0,
      denyAt = 0
    const grantIds = { count: randomUUID(), summary: randomUUID() }
    const session = await openApplicationMcp(
      runtime,
      scope,
      resource,
      lock,
      {
        archive: async (url) => archives.get(url.href),
        assertCurrent: async () => {
          if (!allowedSession) throw Error('session revoked')
        },
        authorize: async (_, operation) => {
          assert.equal(operation.grantId, grantIds[operation.name])
          if (operation.name === 'summary' && ++checks === denyAt) throw Error('summary revoked')
        },
      },
      signal,
    )
    t.after(() => session.close())
    const byName = new Map((await session.inventory()).map((tool) => [tool.name, tool]))
    const read = (name) =>
      session.read(
        { grantId: grantIds[name], name, digest: byName.get(name).digest },
        { label: name },
        signal,
      )
    const first = contents(await read('count'))
    for (const phase of [1, 2, 3]) {
      checks = 0
      denyAt = phase
      const start = deliveries.length
      await assert.rejects(read('summary'))
      assert.deepEqual(deliveries.slice(start), phase === 3 ? ['summary'] : [])
      const next = contents(await read('count'))
      assert.equal(next.processId, first.processId)
      assert.equal(next.reads, first.reads + phase)
    }
    allowedSession = false
    const before = deliveries.length
    await assert.rejects(read('count'))
    await assert.rejects(read('summary'))
    assert.equal(deliveries.length, before)
  },
)

test(
  'an isolated stock MCP preserves state only within the authorized employee session and closes on withdrawal',
  { timeout: 120000 },
  async (t) => {
    const { resource, lock, archives } = sampleMcp()
    const driver = containerRuntime(t)
    const docker = new DockerEngine(
      process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
    )
    const first = scopeFor(resource),
      second = {
        ...first,
        sessionId: randomUUID(),
        executionId: randomUUID(),
        accountId: randomUUID(),
        employeeId: randomUUID(),
      }
    const grantA = randomUUID(),
      grantB = randomUUID()
    const grants = new Map([
      [first.sessionId, grantA],
      [second.sessionId, grantB],
    ])
    const signal = AbortSignal.timeout(80_000)
    const runs = []
    let sent = 0
    const runtime = {
      open: async (...args) => {
        const run = await driver.open(...args)
        runs.push(run)
        return {
          ...run,
          send: async (frame) => {
            if (frame.method === 'tools/call') sent++
            await run.send(frame)
          },
        }
      },
    }
    const state = await mkdtemp(join(tmpdir(), 'teloa-mcp-packages-'))
    t.after(() => rm(state, { recursive: true, force: true }))
    await stageApplicationPackages(state, archives)
    const ports = {
      archive: preparedApplicationArchives(state),
      assertCurrent: async (scope, check) => {
        check.throwIfAborted()
        assert.ok(grants.has(scope.sessionId))
      },
      authorize: async (scope, op, check) => {
        check.throwIfAborted()
        assert.equal(grants.get(scope.sessionId), op.grantId)
        assert.equal(op.name, 'count')
        assert.match(op.inputDigest, /^[a-f0-9]{64}$/)
      },
    }
    const a = await openApplicationMcp(runtime, first, resource, lock, ports, signal)
    t.after(() => a.close())
    const [one, two] = await a.inventory()
    assert.deepEqual([one.name, two.name], ['count', 'reset'])
    const ref = { grantId: grantA, name: one.name, digest: one.digest }
    const [r1, r2] = (
      await Promise.all([
        a.read(ref, { label: '一箱' }, signal),
        a.read(ref, { label: '二箱' }, signal),
      ])
    ).map(contents)
    assert.deepEqual(r1, {
      processId: r2.processId,
      reads: 1,
      count: 7,
      label: '一箱',
      uid: 1000,
      args: ['--stdio'],
    })
    assert.deepEqual(r2, { ...r1, reads: 2, label: '二箱' })
    await assert.rejects(a.read({ ...ref, name: 'reset', digest: two.digest }, {}, signal))
    await assert.rejects(a.read({ ...ref, digest: '0'.repeat(64) }, {}, signal))
    assert.equal(sent, 2)

    const b = await openApplicationMcp(runtime, second, resource, lock, ports, signal)
    t.after(() => b.close())
    const other = contents(
      await b.read(
        { ...ref, grantId: grantB },
        { label: '乙账号', changeDefinition: true },
        signal,
      ),
    )
    assert.equal(other.reads, 1)
    assert.notEqual(other.processId, r1.processId)
    await assert.rejects(b.read({ ...ref, grantId: grantB }, { label: '旧定义' }, signal))
    const revised = (await b.inventory()).find((item) => item.name === 'count')
    assert.notEqual(revised.digest, one.digest)
    assert.equal(sent, 3)

    grants.delete(first.sessionId)
    await assert.rejects(a.read(ref, { label: '已撤回' }, signal))
    await a.close()
    assert.equal(
      await docker.request(
        'GET',
        '/containers/' + runs[0].containerId + '/json',
        undefined,
        undefined,
        true,
      ),
      undefined,
    )
    assert.equal(sent, 3)
    assert.equal(
      contents(
        await b.read(
          { ...ref, digest: revised.digest, grantId: grantB },
          { label: '仍可用' },
          signal,
        ),
      ).reads,
      2,
    )
    await b.close()
    assert.equal(
      await docker.request(
        'GET',
        '/containers/' + runs[1].containerId + '/json',
        undefined,
        undefined,
        true,
      ),
      undefined,
    )
    assert.equal(runs.length, 2)
  },
)

test('an expired mandate, a changed edition or a missing isolation driver cannot start an MCP server on the host', async () => {
  const { resource, lock, archives } = sampleMcp()
  const scope = scopeFor(resource),
    signal = AbortSignal.timeout(5000)
  let opened = 0
  const unavailable = {
    open: async () => {
      opened++
      throw Error('Isolation unavailable')
    },
  }
  const ports = {
    assertCurrent: async () => {},
    authorize: async () => assert.fail('unexpected call'),
    archive: async (url) => archives.get(url.href),
  }
  await assert.rejects(
    openApplicationMcp(
      unavailable,
      { ...scope, expiresAt: Date.now() - 1 },
      resource,
      lock,
      ports,
      signal,
    ),
  )
  await assert.rejects(
    openApplicationMcp(
      unavailable,
      { ...scope, definitionDigest: '0'.repeat(64) },
      resource,
      lock,
      ports,
      signal,
    ),
  )
  assert.equal(opened, 0)
  await assert.rejects(
    openApplicationMcp(unavailable, scope, resource, lock, ports, signal),
    /Isolation unavailable/,
  )
  assert.equal(opened, 1)
})

test(
  'withdrawing a stock session during the final authorization prevents delivery and an idle session expires by itself',
  { timeout: 90000 },
  async (t) => {
    const { resource, lock, archives } = sampleMcp(),
      scope = scopeFor(resource)
    const granted = new AbortController(),
      entered = Promise.withResolvers(),
      release = Promise.withResolvers()
    const driver = containerRuntime(t),
      runs = []
    let checks = 0,
      sent = 0
    const runtime = {
      open: async (...args) => {
        const run = await driver.open(...args)
        runs.push(run)
        return {
          ...run,
          send: async (frame) => {
            if (frame.method === 'tools/call') sent++
            await run.send(frame)
          },
        }
      },
    }
    const ports = {
      archive: async (url) => archives.get(url.href),
      assertCurrent: async (_scope, signal) => signal.throwIfAborted(),
      authorize: async () => {
        if (++checks === 2) {
          entered.resolve()
          await release.promise
        }
      },
    }
    t.after(() => release.resolve())
    const issued = await openApplicationMcp(runtime, scope, resource, lock, ports, granted.signal)
    t.after(() => issued.close())
    const [op] = await issued.inventory()
    const call = issued.read(
      { name: op.name, digest: op.digest, grantId: randomUUID() },
      { label: '清点' },
      AbortSignal.timeout(30000),
    )
    const refused = assert.rejects(call)
    await entered.promise
    granted.abort()
    release.resolve()
    await refused
    await issued.close()
    assert.equal(sent, 0)
    const lifetimeMs = 15_000
    const startedAt = performance.now()
    const expiresAt = Date.now() + lifetimeMs
    const expiring = await openApplicationMcp(
      runtime,
      { ...scope, sessionId: randomUUID(), expiresAt },
      resource,
      lock,
      ports,
      AbortSignal.timeout(45_000),
    )
    t.after(() => expiring.close())
    assert.equal((await expiring.inventory()).length, 3)
    const docker = new DockerEngine(
      process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
    )
    await until(
      () =>
        docker.request(
          'GET',
          '/containers/' + runs[1].containerId + '/json',
          undefined,
          AbortSignal.timeout(3000),
          true,
        ),
      (container) => container === undefined,
      'the idle server container is removed at expiry',
      30_000,
    )
    // The executor schedules expiry by elapsed time. A guest wall-clock correction must not
    // make a session that ran for the full grant appear to have closed early.
    const elapsedMs = Math.round(performance.now() - startedAt)
    assert.ok(
      elapsedMs >= lifetimeMs,
      `Idle container disappeared after ${elapsedMs} ms, before its ${lifetimeMs} ms lifetime expired`,
    )
    await assert.rejects(expiring.inventory())
    assert.equal(sent, 0)
  },
)
