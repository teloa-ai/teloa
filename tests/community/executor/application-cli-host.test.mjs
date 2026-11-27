import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import test from 'node:test'
import {
  canonicalJson,
  packApplicationInput,
  publicIdentity,
  sha256,
  signCliRunPermit,
  signSkillRecheck,
  verifyTeamProgramPermit,
} from '../../../packages/teloa/protocol/lib/node/index.js'
import { readHostSkillReceipt } from '../../../packages/teloa/node/lib/host-skill-receipt.js'
import { runOnSkillHost } from '../../../packages/teloa/node/lib/host-skill-run.js'
import { listenForSkillReceipts } from '../../../packages/teloa/tool-executor/lib/receipt-listener.js'
import { listenForSkillRuns } from '../../../packages/teloa/tool-executor/lib/run-listener.js'
import { SkillReceiptStore } from '../../../packages/teloa/tool-executor/lib/skill-receipts.js'
import { sampleCli, containerRuntime } from './cli-fixture.mjs'

test(
  'the trusted host checks a signed CLI scope, races two callers once and recovers the same receipt after restarting',
  { timeout: 90000 },
  async (t) => {
    const storage = await mkdtemp('/tmp/teloa-cli-ledger-')
    const ipc = await mkdtemp('/tmp/teloa-cli-ipc-')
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
      revision: 1,
    }
    ledger.close()
    const driver = containerRuntime(t)
    let writer, reader
    try {
      const { invoke, archives } = sampleCli()
      let launches = 0,
        issued = true
      const counted = {
        open: async (...args) => {
          const running = await driver.open(...args)
          return {
            ...running,
            send: async (args) => {
              launches++
              await running.send(args)
            },
          }
        },
      }
      const bundle = packApplicationInput(invoke.resource, invoke.lock)
      const now = Date.now()
      const signed = signCliRunPermit(platform, {
        kind: 'application-cli',
        binding,
        executorKey: pin.executorKey,
        invocationId: invoke.invocationId,
        receiptId: randomUUID(),
        executionId: randomUUID(),
        taskId: randomUUID(),
        employeeId: randomUUID(),
        resourceId: randomUUID(),
        versionId: randomUUID(),
        accountId: randomUUID(),
        grantId: randomUUID(),
        operation: invoke.operation,
        definitionDigest: invoke.definitionDigest,
        installationRevision: 1,
        inputDigest: sha256(canonicalJson(invoke.parameters)),
        artifact: { id: randomUUID(), digest: sha256(bundle), bytes: bundle.length },
        issuedAt: now - 10,
        expiresAt: now + 85000,
      })
      const digest = verifyTeamProgramPermit(pin.platformKey, signed)
      const signal = AbortSignal.timeout(80000)
      const recheck = async (check) => {
        assert.equal(check.permitDigest, digest)
        if (!issued && check.purpose === 'continue') throw Error('withdrawn')
        return signSkillRecheck(platform, check)
      }
      const run = (permit = signed, body = bundle) =>
        runOnSkillHost(ipc, permit, digest, invoke.parameters, async () => body, recheck, signal)
      const inspect = () => readHostSkillReceipt(ipc, signed, digest, recheck, signal)
      reader = await listenForSkillReceipts(storage, ipc, pin)
      writer = await listenForSkillRuns(storage, ipc, pin, counted, async (url) =>
        archives.get(url.href),
      )
      assert.equal((await inspect()).body.state, 'absent')
      await assert.rejects(run({ ...signed, claim: { ...signed.claim, accountId: randomUUID() } }))
      const changed = Buffer.from(bundle)
      changed[changed.length - 1] ^= 1
      await assert.rejects(run(signed, changed))
      assert.equal((await inspect()).body.state, 'absent')
      const results = await Promise.all([run(), run()])
      assert.ok(results.some((r) => r.body.state === 'confirmed'))
      assert.equal(launches, 1)
      const completed = await inspect()
      assert.equal(JSON.parse(JSON.parse(completed.result).output).count, 7)
      await writer.close()
      writer = undefined
      await reader.close()
      reader = await listenForSkillReceipts(storage, ipc, pin)
      issued = false
      assert.deepEqual(await inspect(), completed)
      writer = await listenForSkillRuns(storage, ipc, pin, counted, async () =>
        assert.fail('unexpected fetch'),
      )
      await assert.rejects(run())
      assert.equal(launches, 1)
    } finally {
      await writer?.close()
      await reader?.close()
      await Promise.all([storage, ipc].map((d) => rm(d, { recursive: true, force: true })))
    }
  },
)
