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
  decodeControl,
  taskToolByteLimits,
  negotiateProtocolVersion,
  offeredProtocolVersions,
  employeeLocalMcpProtocolVersion,
  makeHostQuery,
  matchesHostQuery,
  signHostStatus,
  verifyHostStatus,
  publicIdentity,
  readControlFrames,
  signHandshake,
  skillAuthorityCapability,
  toolActivityProtocolVersion,
  privateCapabilitiesProtocolVersion,
  verifyHandshake,
} from '../../packages/teloa/protocol/lib/node/index.js'

async function acceptNode(server, node, key, pairing, version, capabilities) {
  const opened = once(server, 'connection')
  const ready = Promise.withResolvers()
  const connected = node.connect(
    'ws://127.0.0.1:' + server.address().port + controlPath,
    ready.resolve,
  )
  void connected.catch(() => {})
  const [socket] = await opened
  const frames = readControlFrames(socket)
  const hello = (await frames.next()).value
  assert.equal(hello.type, 'hello')
  const challenge = { binding: pairing.binding, nonce: connectionNonce(), version, capabilities }
  socket.send(
    encodeControl({
      type: 'ready',
      step: 'challenge',
      ...challenge,
      signature: signHandshake(key, 'platform', hello, challenge),
    }),
  )
  const proof = (await frames.next()).value
  verifyHandshake(pairing.nodeKey, 'node', hello, challenge, proof.signature)
  socket.send(encodeControl({ type: 'ready', step: 'accepted' }))
  await ready.promise
  return { connected, hello, frames, socket }
}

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
      const peer = await acceptNode(server, node, oldPlatform, pairing, version, [
        chatCapability,
        skillAuthorityCapability,
      ])
      connected = peer.connected
      const { socket, frames, hello } = peer
      assert.ok(hello.versions.includes(1))
      assert.deepEqual(hello.versions, offeredProtocolVersions(undefined))
      assert.equal(hello.versions.includes(employeeLocalMcpProtocolVersion), false)
      assert.equal(
        negotiateProtocolVersion(offeredProtocolVersions(String(employeeLocalMcpProtocolVersion))),
        employeeLocalMcpProtocolVersion,
      )
      assert.equal(hello.capabilities.length, 32)
      assert.ok(hello.capabilities.includes(skillAuthorityCapability))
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
      assert.equal(await node.skillAuthority.employeeMcpTool(command, signal), undefined)
      socket.close()
      assert.equal((await frames.next()).done, true)
    },
  )

for (const oldVersion of [4, 5, 6])
  test(
    'a Node retains unacknowledged tool receipts across a downgrade to protocol ' + oldVersion,
    { timeout: 15000 },
    async (t) => {
      const { WebSocketServer } = createRequire(
        new URL('../../packages/teloa/node/package.json', import.meta.url),
      )('ws')
      const server = new WebSocketServer({
        host: '127.0.0.1',
        port: 0,
        path: controlPath,
        maxPayload: controlLimit,
      })
      const platform = generateKeyPairSync('ed25519').privateKey
      const journal = new NodeJournal(':memory:')
      const binding = {
        platformId: randomUUID(),
        workspaceId: randomUUID(),
        userId: randomUUID(),
        nodeId: randomUUID(),
        environmentId: randomUUID(),
        teamId: null,
      }
      const pairing = {
        binding,
        nodeKey: publicIdentity(journal.key),
        platformKey: publicIdentity(platform),
      }
      const node = new TeloaNode(journal, pairing, async () =>
        assert.fail('Reconciliation must not launch another run'),
      )
      t.after(async () => {
        for (const socket of server.clients) socket.terminate()
        await node.stop()
        await new Promise((done) => server.close(done))
        journal.close()
      })
      await once(server, 'listening')
      const executionId = randomUUID()
      const typed = oldVersion >= toolActivityProtocolVersion
      const compatible = typed ? privateCapabilitiesProtocolVersion : toolActivityProtocolVersion
      const admission = {
        type: 'command',
        binding,
        executionId,
        commandId: randomUUID(),
        reportToolActivity: true,
        ...(typed && {
          reportCapabilityObservation: true,
          place: { directory: tmpdir(), team: null },
        }),
        action: {
          kind: 'start',
          conversationId: randomUUID(),
          inputMessageId: randomUUID(),
          replyMessageId: randomUUID(),
          text: 'Check the sample.',
        },
      }
      assert.equal(journal.admit(binding, admission), 'accepted')
      journal.append(binding, executionId, { kind: 'started' })
      const call = {
        id: 1,
        group: 1,
        name: typed ? 'teloa_capabilities' : 'read',
        category: typed ? 'tools' : 'read',
      }
      journal.append(binding, executionId, {
        kind: 'toolActivity',
        call: { ...call, state: 'started' },
      })
      journal.acknowledge(binding, executionId, 2)
      const observation = journal.append(binding, executionId, {
        kind: 'toolActivity',
        call: {
          ...call,
          state: 'succeeded',
          ...(typed && {
            capabilities: {
              observedAt: new Date().toISOString(),
              skills: [{ name: 'stock', description: 'Check the stock card.' }],
              connections: [],
            },
          }),
        },
      })
      const finish = journal.append(binding, executionId, { kind: 'completed' })
      const reconcile = { type: 'reconcile', executionId, through: 2 }
      const other = randomUUID()
      const old = await acceptNode(server, node, platform, pairing, oldVersion, [chatCapability])
      old.socket.send(encodeControl(reconcile))
      assert.deepEqual((await old.frames.next()).value, {
        type: 'snapshot',
        executionId,
        state: 'needs-review',
        lastSeq: 4,
      })
      old.socket.send(encodeControl({ type: 'received', executionId, through: 4 }))
      old.socket.send(encodeControl({ ...reconcile, executionId: other, through: 0 }))
      assert.deepEqual((await old.frames.next()).value, {
        type: 'snapshot',
        executionId: other,
        state: 'unknown',
        lastSeq: 0,
      })
      old.socket.close()
      await old.connected
      assert.deepEqual(journal.pending(binding, executionId, 2), [observation, finish])
      const current = await acceptNode(server, node, platform, pairing, compatible, [
        chatCapability,
      ])
      current.socket.send(encodeControl(reconcile))
      assert.deepEqual((await current.frames.next()).value, {
        type: 'snapshot',
        executionId,
        state: 'finished',
        lastSeq: 4,
      })
      assert.deepEqual((await current.frames.next()).value, observation)
      assert.deepEqual((await current.frames.next()).value, finish)
      current.socket.send(encodeControl({ type: 'received', executionId, through: 4 }))
      current.socket.send(encodeControl({ ...reconcile, executionId: other, through: 0 }))
      assert.equal((await current.frames.next()).value.executionId, other)
      assert.deepEqual(journal.pending(binding, executionId, 2), [])
      current.socket.close()
      await current.connected
    },
  )

test('each listening task tool binds a fixed resource and its own request size', () => {
  const base = {
    type: 'taskToolRequest',
    ticket: randomUUID(),
    executionId: randomUUID(),
    digest: '0'.repeat(64),
    proof: 'A'.repeat(86),
  }
  for (const [resource, bytes] of Object.entries(taskToolByteLimits)) {
    const frame = { ...base, resource, bytes }
    assert.deepEqual(decodeControl(Buffer.from(encodeControl(frame))), frame)
    assert.throws(
      () => decodeControl(Buffer.from(JSON.stringify({ ...frame, bytes: bytes + 1 }))),
      /invalid_control_message/,
    )
  }
  for (const resource of ['materials', 'other', '/node/turns/another/skills']) {
    assert.throws(() => encodeControl({ ...base, resource, bytes: 10 }))
  }
})

for (const pending of [
  {
    label: 'material edition',
    version: 12,
    command: { reportSavedMaterial: true },
    name: 'teloa_material_revise',
    receipt: { savedMaterial: { documentId: randomUUID(), version: 2, digest: 'a'.repeat(64) } },
  },
  {
    label: 'project receipt',
    version: 19,
    command: { reportProjectReceipts: true },
    name: 'teloa_project_propose_adjustment',
    receipt: { projectReceipt: { id: randomUUID(), kind: 'adjustment' } },
  },
]) {
  test(
    'a pending ' + pending.label + ' survives a downgrade until its original event is acknowledged',
    (t) => {
      const journal = new NodeJournal(':memory:')
      t.after(() => journal.close())
      const binding = {
        platformId: randomUUID(),
        workspaceId: randomUUID(),
        userId: randomUUID(),
        nodeId: randomUUID(),
        environmentId: randomUUID(),
        teamId: randomUUID(),
      }
      const executionId = randomUUID()
      const command = {
        type: 'command',
        commandId: randomUUID(),
        executionId,
        binding,
        reportToolActivity: true,
        ...pending.command,
        action: {
          kind: 'employeeDialogue',
          conversationId: randomUUID(),
          inputMessageId: randomUUID(),
          replyMessageId: randomUUID(),
          employeeId: randomUUID(),
          modelAccountId: randomUUID(),
        },
      }
      assert.equal(journal.admit(binding, command), 'accepted')
      const call = { id: 1, group: 1, name: pending.name, category: 'tools' }
      journal.append(binding, executionId, {
        kind: 'toolActivity',
        call: { ...call, state: 'started' },
      })
      const saved = journal.append(binding, executionId, {
        kind: 'toolActivity',
        call: {
          ...call,
          state: 'succeeded',
          ...pending.receipt,
        },
      })
      assert.deepEqual([...journal.pendingToolRuns(binding, pending.version - 1)], [executionId])
      assert.deepEqual([...journal.pendingToolRuns(binding, pending.version)], [])
      assert.deepEqual(journal.pending(binding, executionId, 1), [saved])
      journal.acknowledge(binding, executionId, saved.seq)
      assert.deepEqual([...journal.pendingToolRuns(binding, pending.version - 1)], [])
    },
  )
}
