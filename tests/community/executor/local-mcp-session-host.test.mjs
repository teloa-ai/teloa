import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import test from 'node:test'
import {
  canonicalJson,
  issueLocalMcpCatalog,
  packApplicationInput,
  publicIdentity,
  sha256,
  signLocalMcpSession,
  signMcpReadPermit,
  signSkillRecheck,
  verifyTeamProgramPermit,
} from '../../../packages/teloa/protocol/lib/node/index.js'
import { openHostMcpSession } from '../../../packages/teloa/node/lib/host-mcp-session.js'
import {
  inspectMcpOnSkillHost,
  runOnSkillHost,
} from '../../../packages/teloa/node/lib/host-skill-run.js'
import { readHostSkillReceipt } from '../../../packages/teloa/node/lib/host-skill-receipt.js'
import { listenForSkillRuns } from '../../../packages/teloa/tool-executor/lib/run-listener.js'
import { listenForSkillReceipts } from '../../../packages/teloa/tool-executor/lib/receipt-listener.js'
import { SkillReceiptStore } from '../../../packages/teloa/tool-executor/lib/skill-receipts.js'
import { DockerEngine } from '../../../packages/teloa/tool-executor/lib/docker.js'
import { until } from '../compose-project.mjs'
import { containerRuntime, stageApplicationPackages, sampleMcp } from './cli-fixture.mjs'

test(
  'the team host keeps one sample process per signed employee and account lease and reconciles each individual read',
  { timeout: 100_000 },
  async (t) => {
    const storage = await mkdtemp('/tmp/teloa-stock-host-'),
      ipc = await mkdtemp('/tmp/teloa-stock-ipc-')
    const platform = generateKeyPairSync('ed25519').privateKey
    const binding = Object.fromEntries(
      ['platformId', 'workspaceId', 'userId', 'teamId', 'environmentId', 'nodeId'].map((k) => [
        k,
        randomUUID(),
      ]),
    )
    const ledger = new SkillReceiptStore(storage)
    const pin = {
      binding,
      platformKey: publicIdentity(platform),
      executorKey: publicIdentity(ledger.key),
      revision: 3,
    }
    ledger.close()
    const pairing = { binding, platformKey: pin.platformKey },
      signal = AbortSignal.timeout(90_000)
    const { resource, lock, archives } = sampleMcp(),
      bytes = packApplicationInput(resource, lock)
    const resourceId = randomUUID(),
      versionId = randomUUID(),
      definitionDigest = sha256(canonicalJson(resource)),
      now = Date.now()
    const installationRevision = 4,
      expiresAt = now + 88_000,
      issuedAt = now
    const inspectPermit = issueLocalMcpCatalog(platform, {
      id: randomUUID(),
      pin,
      resourceId,
      versionId,
      definitionDigest,
      installationRevision,
      issuedAt,
      expiresAt,
      input: { bytes: bytes.length, digest: sha256(bytes) },
    })
    const scope = {
      sessionId: randomUUID(),
      pin,
      resourceId,
      versionId,
      definitionDigest,
      installationRevision,
      issuedAt,
      expiresAt,
      executionId: randomUUID(),
      taskId: randomUUID(),
      employeeId: randomUUID(),
      accountId: randomUUID(),
    }
    const sessions = new Map(),
      operations = new Map(),
      revoked = new Set()
    const containers = [],
      calls = [],
      driver = containerRuntime(t)
    const counted = {
      open: async (...args) => {
        const run = await driver.open(...args)
        containers.push(run.containerId)
        return {
          ...run,
          send: async (msg) => {
            if (msg.method === 'tools/call') calls.push(msg.params.name)
            return run.send(msg)
          },
        }
      },
    }
    function grantSession(claim) {
      const lease = signLocalMcpSession(platform, claim)
      sessions.set(claim.sessionId, sha256(canonicalJson(claim)))
      return lease
    }
    function readPermit(s, tool, input, changes = {}) {
      const { executionId, taskId, employeeId, accountId, sessionId } = s
      const permit = signMcpReadPermit(platform, {
        kind: 'application-mcp-read',
        binding,
        executorKey: pin.executorKey,
        executionId,
        taskId,
        employeeId,
        accountId,
        sessionId,
        resourceId,
        versionId,
        definitionDigest,
        installationRevision,
        issuedAt,
        expiresAt,
        invocationId: randomUUID(),
        receiptId: randomUUID(),
        operation: tool.name,
        toolDigest: tool.digest,
        grantId: randomUUID(),
        inputDigest: sha256(canonicalJson(input)),
        artifact: { id: randomUUID(), bytes: bytes.length, digest: sha256(bytes) },
        ...changes,
      })
      operations.set(permit.claim.invocationId, sha256(canonicalJson(permit.claim)))
      return permit
    }
    async function recheck(c) {
      const digest =
        c.invocationId === inspectPermit.claim.id
          ? sha256(canonicalJson(inspectPermit.claim))
          : (sessions.get(c.invocationId) ?? operations.get(c.invocationId))
      if (c.permitDigest !== digest || revoked.has(c.invocationId))
        throw Error('sample grant withdrawn')
      return signSkillRecheck(platform, c)
    }
    const run = (p, input) =>
      runOnSkillHost(
        ipc,
        p,
        verifyTeamProgramPermit(pin.platformKey, p),
        input,
        async () => bytes,
        recheck,
        signal,
      )
    const inspect = (p) =>
      readHostSkillReceipt(ipc, p, verifyTeamProgramPermit(pin.platformKey, p), recheck, signal)
    const output = (r) => JSON.parse(JSON.parse(r.result).content[0].text)
    let writer, reader
    const leases = []
    try {
      await stageApplicationPackages(storage, archives)
      writer = await listenForSkillRuns(storage, ipc, pin, counted)
      reader = await listenForSkillReceipts(storage, ipc, pin)
      const catalog = await inspectMcpOnSkillHost(
        ipc,
        pairing,
        inspectPermit,
        async () => bytes,
        recheck,
        signal,
      )
      const count = catalog.tools.find((t) => t.name === 'count'),
        summary = catalog.tools.find((t) => t.name === 'summary')
      const input = { label: 'sample shelf' },
        p = readPermit(scope, count, input)
      await assert.rejects(run(p, input))
      assert.equal((await inspect(p)).body.state, 'absent')
      const ticket = grantSession(scope)
      await assert.rejects(
        openHostMcpSession(
          ipc,
          pairing,
          { ...ticket, claim: { ...scope, employeeId: randomUUID() } },
          recheck,
          signal,
        ),
      )
      const first = await openHostMcpSession(ipc, pairing, ticket, recheck, signal)
      leases.push(first)
      await assert.rejects(openHostMcpSession(ipc, pairing, ticket, recheck, signal))
      const receipt = await run(p, input)
      assert.equal(receipt.body.state, 'confirmed')
      const a = output(receipt)
      assert.equal(a.reads, 1)
      assert.equal(a.count, 7)
      assert.deepEqual(await inspect(p), receipt)
      assert.deepEqual(await run(p, input), receipt)
      await assert.rejects(run(p, { label: 'different shelf' }))
      for (const change of [
        { accountId: randomUUID() },
        { employeeId: randomUUID() },
        { taskId: randomUUID() },
        { installationRevision: 5 },
      ]) {
        const wrong = readPermit(scope, summary, {}, change)
        await assert.rejects(run(wrong, {}))
        assert.equal((await inspect(wrong)).body.state, 'absent')
      }
      const stale = readPermit(scope, summary, {}, { toolDigest: '0'.repeat(64) })
      await assert.rejects(run(stale, {}))
      assert.equal((await inspect(stale)).body.state, 'absent')
      const p2 = readPermit(scope, summary, {})
      const b = output(await run(p2, {}))
      assert.equal(b.processId, a.processId)
      assert.equal(b.reads, 1)
      assert.equal(output(await run(readPermit(scope, count, input), input)).reads, 2)
      const other = { ...scope, sessionId: randomUUID(), accountId: randomUUID() }
      leases.push(await openHostMcpSession(ipc, pairing, grantSession(other), recheck, signal))
      const otherCall = readPermit(other, count, input),
        c = output(await run(otherCall, input))
      assert.equal(c.reads, 1)
      assert.notEqual(c.processId, a.processId)
      assert.deepEqual(calls, ['count', 'summary', 'count', 'count'])
      revoked.add(scope.sessionId)
      const denied = readPermit(scope, count, input)
      await assert.rejects(run(denied, input))
      assert.equal((await inspect(denied)).body.state, 'absent')
      const engine = new DockerEngine(
        process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
      )
      const removed = (id) =>
        until(
          () =>
            engine.request(
              'GET',
              '/containers/' + id + '/json',
              undefined,
              AbortSignal.timeout(3000),
              true,
            ),
          (value) => value === undefined,
          'sample process removal',
        )
      await removed(containers[1])
      assert.equal(output(await run(readPermit(other, summary, {}), {})).reads, 1)
      leases.at(-1).close()
      await leases.at(-1).closed
      await removed(containers[2])
      const reopened = await openHostMcpSession(ipc, pairing, grantSession(other), recheck, signal)
      leases.push(reopened)
      const ended = readPermit(other, count, input)
      await assert.rejects(run(ended, input))
      assert.equal((await inspect(ended)).body.state, 'absent')
      assert.equal(
        containers.length,
        3,
        'a lost application process cannot silently restart under the old session',
      )
      assert.deepEqual(await inspect(p), receipt)
      assert.deepEqual(calls, ['count', 'summary', 'count', 'count', 'summary'])
    } finally {
      for (const lease of leases) lease.close()
      await writer?.close()
      await reader?.close()
      await Promise.all([
        rm(storage, { recursive: true, force: true }),
        rm(ipc, { recursive: true, force: true }),
      ])
    }
  },
)
