import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import {
  chatCapability,
  connectionNonce,
  controlLimit,
  controlPath,
  encodeControl,
  negotiateProtocolVersion,
  makeHostQuery,
  matchesHostQuery,
  signHostStatus,
  verifyHostStatus,
  publicIdentity,
  readControlFrames,
  signHandshake,
  skillAuthorityCapability,
  verifyHandshake,
} from '../../packages/teloa/protocol/lib/node/index.js'

test('a team host observation belongs to one platform challenge and one registration', () => {
  const platform = generateKeyPairSync('ed25519').privateKey,
    host = generateKeyPairSync('ed25519').privateKey
  const pin = {
    binding: {
      platformId: randomUUID(),
      workspaceId: randomUUID(),
      userId: randomUUID(),
      nodeId: randomUUID(),
      environmentId: randomUUID(),
      teamId: randomUUID(),
    },
    platformKey: publicIdentity(platform),
    executorKey: publicIdentity(host),
    revision: 1,
  }
  const query = makeHostQuery(platform, randomUUID(), pin)
  const reply = signHostStatus(host, query, { mode: 'receipts-only' })
  assert.ok(matchesHostQuery(pin, query))
  assert.ok(verifyHostStatus(query, reply))
  assert.equal(matchesHostQuery({ ...pin, revision: 2 }, query), false)
  assert.equal(matchesHostQuery(pin, query, query.expiresAt + 1), false)
  assert.equal(verifyHostStatus(makeHostQuery(platform, randomUUID(), pin), reply), false)
  assert.equal(
    verifyHostStatus(query, {
      ...reply,
      observation: { mode: 'scripts', isolationCheckedAt: new Date().toISOString() },
    }),
    false,
  )
})

for (const version of [1, 3])
  test(
    'a new team Node keeps the offered capabilities and withholds newer tools when the platform selects version ' +
      version,
    { timeout: 15000 },
    async (t) => {
      assert.equal(negotiateProtocolVersion([2, 1, 4, 3]), 4)
      assert.equal(negotiateProtocolVersion([1, 2, 3]), 3)
      assert.equal(negotiateProtocolVersion([2, 1]), 2)
      assert.equal(negotiateProtocolVersion([1]), 1)
      assert.equal(negotiateProtocolVersion([999]), undefined)
      const { WebSocketServer } = createRequire(
        new URL('../../packages/teloa/node/package.json', import.meta.url),
      )('ws')
      const server = new WebSocketServer({
        host: '127.0.0.1',
        port: 0,
        path: controlPath,
        maxPayload: controlLimit,
      })
      const oldPlatform = generateKeyPairSync('ed25519').privateKey
      const journal = new NodeJournal(':memory:')
      const binding = {
        platformId: randomUUID(),
        userId: randomUUID(),
        workspaceId: randomUUID(),
        environmentId: randomUUID(),
        teamId: randomUUID(),
        nodeId: randomUUID(),
      }
      const pairing = {
        binding,
        nodeKey: publicIdentity(journal.key),
        platformKey: publicIdentity(oldPlatform),
      }
      const unused = async () => {
        throw Error('No run expected')
      }
      const driver = Object.assign(unused, {
        answerQuestion: unused,
        reportsExecutionTeam: true,
        reportsWorkingFiles: true,
      })
      const node = new TeloaNode(
        journal,
        pairing,
        driver,
        unused,
        { kind: 'container', directory: tmpdir() },
        undefined,
        { convert: unused, close: async () => {} },
        tmpdir(),
      )
      let connected
      t.after(async () => {
        for (const peer of server.clients) peer.terminate()
        await node.stop()
        await connected
        await new Promise((done) => server.close(done))
        journal.close()
      })
      await once(server, 'listening')
      const opened = once(server, 'connection'),
        ready = Promise.withResolvers()
      connected = node.connect(
        'ws://127.0.0.1:' + server.address().port + controlPath,
        ready.resolve,
      )
      void connected.catch(() => {})
      const [socket] = await opened
      const frames = readControlFrames(socket)
      const hello = (await frames.next()).value
      assert.equal(hello.type, 'hello')
      assert.ok(hello.versions.includes(1))
      assert.equal(hello.capabilities.length, 32)
      assert.ok(hello.capabilities.includes(skillAuthorityCapability))
      const challenge = {
        binding,
        nonce: connectionNonce(),
        version,
        capabilities: [chatCapability, skillAuthorityCapability],
      }
      socket.send(
        encodeControl({
          type: 'ready',
          step: 'challenge',
          ...challenge,
          signature: signHandshake(oldPlatform, 'platform', hello, challenge),
        }),
      )
      const proof = (await frames.next()).value
      verifyHandshake(pairing.nodeKey, 'node', hello, challenge, proof.signature)
      socket.send(encodeControl({ type: 'ready', step: 'accepted' }))
      await ready.promise
      const command = {
        executionId: randomUUID(),
        commandId: randomUUID(),
        binding,
        action: { kind: 'teamWork', purpose: 'submit', taskId: randomUUID() },
      }
      const signal = AbortSignal.timeout(1000)
      if (version === 1) {
        await assert.rejects(
          node.skillAuthority.list(command, null, signal),
          /authorization unavailable/,
        )
        assert.equal(await node.skillAuthority.employeeTool(command, signal), undefined)
      }
      await assert.rejects(
        node.skillAuthority.listCli(command, null, signal),
        /authorization unavailable/,
      )
      assert.equal(await node.skillAuthority.employeeCliTool(command, signal), undefined)
      socket.close()
      assert.equal((await frames.next()).done, true)
    },
  )
