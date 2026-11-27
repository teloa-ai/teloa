import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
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
import { sampleCli, containerRuntime, stageApplicationPackages } from './cli-fixture.mjs'
import { startSkillHost } from './receipt-process.mjs'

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
      const outbound = t.mock.method(globalThis, 'fetch', async () => {
        throw Error('unexpected registry request')
      })
      writer = await listenForSkillRuns(storage, ipc, pin, counted)
      assert.equal((await inspect()).body.state, 'absent')
      await assert.rejects(run({ ...signed, claim: { ...signed.claim, accountId: randomUUID() } }))
      const changed = Buffer.from(bundle)
      changed[changed.length - 1] ^= 1
      await assert.rejects(run(signed, changed))
      assert.equal((await inspect()).body.state, 'absent')
      await assert.rejects(run())
      assert.equal(launches, 0)
      assert.equal(outbound.mock.callCount(), 0)
      await stageApplicationPackages(storage, archives)
      const pinDigest = Buffer.from(
        invoke.resource.definition.program.integrity.slice(7),
        'base64',
      ).toString('hex')
      await writeFile(join(storage, 'application-packages', pinDigest + '.tgz'), 'damaged fixture')
      await assert.rejects(run())
      assert.equal((await inspect()).body.state, 'absent')
      assert.equal(launches, 0)
      await stageApplicationPackages(storage, archives)
      const results = await Promise.all([run(), run()])
      assert.ok(results.some((r) => r.body.state === 'confirmed'))
      assert.equal(launches, 1)
      const completed = await inspect()
      assert.equal(JSON.parse(JSON.parse(completed.result).output).count, 7)
      assert.equal(outbound.mock.callCount(), 0)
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
      await writer.close()
      writer = undefined
      await reader.close()
      reader = undefined
      const stopHost = await startSkillHost(storage, ipc, pin, { scripts: true })
      try {
        const permit = signCliRunPermit(platform, {
          ...signed.claim,
          invocationId: randomUUID(),
          receiptId: randomUUID(),
          issuedAt: Date.now(),
          expiresAt: Date.now() + 60000,
        })
        const expected = verifyTeamProgramPermit(pin.platformKey, permit)
        const check = async (challenge) => {
          assert.equal(challenge.permitDigest, expected)
          return signSkillRecheck(platform, challenge)
        }
        const saved = await runOnSkillHost(
          ipc,
          permit,
          expected,
          invoke.parameters,
          async () => bundle,
          check,
          signal,
        )
        assert.equal(saved.body.state, 'confirmed')
        assert.equal(JSON.parse(JSON.parse(saved.result).output).count, 7)
        assert.deepEqual(await readHostSkillReceipt(ipc, permit, expected, check, signal), saved)
      } finally {
        await stopHost()
      }
    } finally {
      await writer?.close()
      await reader?.close()
      await Promise.all([storage, ipc].map((d) => rm(d, { recursive: true, force: true })))
    }
  },
)
