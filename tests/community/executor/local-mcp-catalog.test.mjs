import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import test from 'node:test'
import {
  canonicalJson,
  issueLocalMcpCatalog,
  packApplicationInput,
  publicIdentity,
  readApplicationInput,
  sha256,
  signSkillRecheck,
  verifyLocalMcpCatalogResult,
} from '../../../packages/teloa/protocol/lib/node/index.js'
import { inspectMcpOnSkillHost } from '../../../packages/teloa/node/lib/host-skill-run.js'
import { listenForSkillRuns } from '../../../packages/teloa/tool-executor/lib/run-listener.js'
import { SkillReceiptStore } from '../../../packages/teloa/tool-executor/lib/skill-receipts.js'
import { DockerEngine } from '../../../packages/teloa/tool-executor/lib/docker.js'
import { sampleMcp, containerRuntime, stageApplicationPackages } from './cli-fixture.mjs'

test(
  'a team Node lists only the actual tools of its authorized fixed stdio application over the trusted local socket',
  { timeout: 90_000 },
  async (t) => {
    const storage = await mkdtemp('/tmp/teloa-catalog-state-'),
      ipc = await mkdtemp('/tmp/teloa-catalog-ipc-')
    const platform = generateKeyPairSync('ed25519').privateKey
    const binding = Object.fromEntries(
      ['platformId', 'workspaceId', 'userId', 'teamId', 'environmentId', 'nodeId'].map((k) => [
        k,
        randomUUID(),
      ]),
    )
    const identity = new SkillReceiptStore(storage)
    const pin = {
      binding,
      platformKey: publicIdentity(platform),
      executorKey: publicIdentity(identity.key),
      revision: 2,
    }
    identity.close()
    const paired = { binding, platformKey: pin.platformKey },
      driver = containerRuntime(t)
    const calls = [],
      containers = []
    const counted = {
      open: async (...args) => {
        const run = await driver.open(...args)
        containers.push(run.containerId)
        return {
          ...run,
          send: async (msg) => {
            calls.push(msg.method)
            return run.send(msg)
          },
        }
      },
    }
    const { resource, lock, archives } = sampleMcp()
    const input = packApplicationInput(resource, lock)
    const now = Date.now(),
      grant = {
        id: randomUUID(),
        pin,
        resourceId: randomUUID(),
        versionId: randomUUID(),
        definitionDigest: sha256(canonicalJson(resource)),
        installationRevision: 4,
        input: { bytes: input.length, digest: sha256(input) },
        issuedAt: now,
        expiresAt: now + 85_000,
      }
    const permit = issueLocalMcpCatalog(platform, grant),
      checks = new Set()
    let revoked = false
    const recheck = async (check) => {
      assert.equal(check.purpose, 'continue')
      assert.equal(check.invocationId, grant.id)
      assert.equal(check.permitDigest, sha256(canonicalJson(grant)))
      assert.ok(!checks.has(check.nonce))
      checks.add(check.nonce)
      if (revoked) throw Error('installation withdrawn')
      return signSkillRecheck(platform, check)
    }
    let listener
    try {
      await stageApplicationPackages(storage, archives)
      listener = await listenForSkillRuns(storage, ipc, pin, counted)
      const inspect = (token = permit, bytes = input, scope = paired) =>
        Promise.resolve().then(() =>
          inspectMcpOnSkillHost(
            ipc,
            scope,
            token,
            async () => bytes,
            recheck,
            AbortSignal.timeout(50_000),
          ),
        )
      assert.throws(() => readApplicationInput(input, grant.definitionDigest))
      await assert.rejects(inspect({ ...permit, claim: { ...grant, versionId: randomUUID() } }))
      await assert.rejects(
        inspect(permit, input, { ...paired, binding: { ...binding, teamId: randomUUID() } }),
      )
      revoked = true
      await assert.rejects(inspect())
      revoked = false
      const modified = Buffer.from(input)
      modified[modified.length - 1] ^= 1
      await assert.rejects(inspect(permit, modified))
      assert.equal(containers.length, 0)
      const result = await inspect()
      assert.deepEqual(
        verifyLocalMcpCatalogResult(permit, result)
          .map((tool) => tool.name)
          .sort(),
        ['count', 'reset', 'summary'],
      )
      assert.ok(calls.includes('initialize') && calls.includes('tools/list'))
      assert.ok(!calls.includes('tools/call'))
      assert.equal(containers.length, 1)
      const docker = new DockerEngine(
        process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
      )
      assert.equal(
        await docker.request(
          'GET',
          '/containers/' + containers[0] + '/json',
          undefined,
          AbortSignal.timeout(3000),
          true,
        ),
        undefined,
      )
      assert.throws(() =>
        verifyLocalMcpCatalogResult(permit, { ...result, tools: result.tools.slice(1) }),
      )
      assert.throws(() =>
        verifyLocalMcpCatalogResult(
          issueLocalMcpCatalog(platform, { ...grant, id: randomUUID() }),
          result,
        ),
      )
      assert.ok(checks.size > 3)
    } finally {
      await listener?.close()
      await rm(ipc, { recursive: true, force: true })
      await rm(storage, { recursive: true, force: true })
    }
  },
)
