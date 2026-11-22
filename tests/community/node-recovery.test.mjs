import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import { createPlatform } from '../../packages/teloa/platform/lib/index.js'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import {
  publicIdentity,
  controlPath,
  encodeControl,
  controlLimit,
  ControlError,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { openPeer } from './scripted-node.mjs'

test(
  'paired Node recovers an admission with a lost acknowledgement and fills exactly one gap in PostgreSQL',
  { timeout: 90_000 },
  async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'teloa-node-regression-'))
    const dbfile = join(folder, 'node.sqlite')
    let pg, ctx, server, journal, teamJournal, peer, other
    t.after(async () => {
      if (peer?.socket) await peer.stop()
      if (other?.socket) await other.stop()
      ctx?.nodes.closeConnections()
      if (server) {
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
      }
      if (ctx) await ctx.stop()
      journal?.close()
      teamJournal?.close()
      if (pg) await pg.stop()
      await rm(folder, { recursive: true, force: true })
    })
    pg = await new PostgreSqlContainer('postgres:16.15-alpine').start()
    ctx = await createPlatform({
      connectionString: pg.getConnectionUri(),
      nodeSigningKey: generateKeyPairSync('ed25519').privateKey,
    })
    server = createServer((req, res) => void ctx.http.handle(req, res))
    ctx.http.attachUpgrades(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    const endpoint = base.replace('http:', 'ws:') + controlPath
    let cookie = ''
    async function http(method, path, data, cookieHeader = cookie) {
      return fetch(base + path, {
        method,
        headers: { cookie: cookieHeader, 'content-type': 'application/json' },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      })
    }
    journal = new NodeJournal(dbfile)
    const nodeKey = publicIdentity(journal.key)
    assert.equal(await ctx.nodes.registry.provisionDefault(nodeKey), 'waiting')
    assert.equal((await http('POST', '/api/nodes', { nodeKey })).status, 401)
    const setup = await http('POST', '/api/session/initialize', {
      password: 'synthetic login',
      setupCode: await ctx.identity.createSetupCode(),
    })
    assert.equal(setup.status, 200)
    cookie = setup.headers.get('set-cookie').split(';')[0]
    const owner = await setup.json()
    const reg = await http('POST', '/api/nodes', { nodeKey })
    assert.equal(reg.status, 200)
    const pairing = await reg.json()
    const managed = await Promise.all([
      ctx.nodes.registry.provisionDefault(nodeKey),
      ctx.nodes.registry.provisionDefault(nodeKey),
    ])
    assert.deepEqual(managed, [pairing, pairing])
    await assert.rejects(
      ctx.nodes.registry.provisionDefault(publicIdentity(generateKeyPairSync('ed25519').publicKey)),
      /enrolled identity/,
    )
    assert.deepEqual(await (await http('POST', '/api/nodes', { nodeKey })).json(), pairing)
    assert.equal(
      (await http('POST', '/api/nodes', { nodeKey, teamId: owner.workspace.generalTeamId })).status,
      409,
    )
    assert.equal((await http('POST', '/api/nodes', { nodeKey, userId: randomUUID() })).status, 400)
    assert.equal((await openPeer(endpoint, pairing, journal.key, { versions: [999] })).code, 1008)
    assert.equal(
      (await openPeer(endpoint, pairing, generateKeyPairSync('ed25519').privateKey)).code,
      1008,
    )
    peer = await openPeer(endpoint, pairing, journal.key)
    assert.equal(
      (await openPeer(endpoint, pairing, journal.key, { proofFrom: peer.proof })).code,
      1008,
    )
    const convo = await (await http('POST', '/conversations', {})).json()
    const path = '/conversations/' + convo.id + '/messages'
    const input = { requestId: randomUUID(), text: 'synthetic hello' }
    const posted = await http('POST', path, input)
    assert.equal(posted.status, 200)
    const run = await posted.json()
    const cmd = await peer.receive('command')
    assert.equal(cmd.executionId, run.executionId)
    assert.equal(journal.admit(pairing.binding, cmd), 'accepted')
    const data = [
      { kind: 'started' },
      { kind: 'messageCommitted', messageId: run.replyMessageId, text: 'synthetic complete reply' },
      { kind: 'completed' },
    ]
    const events = data.map((value) => journal.append(pairing.binding, run.executionId, value))
    const ephemeral = once(ctx.executions.updates, 'update')
    peer.send({
      type: 'messageDelta',
      executionId: run.executionId,
      messageId: run.replyMessageId,
      text: 'synthetic',
    })
    assert.equal((await ephemeral)[0].update.type, 'messageDelta')
    peer.send(events[0])
    assert.equal((await peer.receive('received')).through, 1)
    peer.send(events[2])
    assert.equal((await peer.receive('received')).through, 1)
    // The original command acknowledgement never gets sent. Reopen the actual journal from disk.
    await peer.stop()
    peer = undefined
    journal.close()
    journal = new NodeJournal(dbfile)
    assert.equal(publicIdentity(journal.key), nodeKey)
    assert.equal((await (await http('POST', path, input)).json()).executionId, run.executionId)
    assert.equal((await http('POST', path, { ...input, text: 'different' })).status, 409)
    assert.equal((await (await http('GET', path)).json()).messages.length, 1)
    peer = await openPeer(endpoint, pairing, journal.key)
    const recovery = await peer.receive('reconcile')
    assert.equal(recovery.through, 1)
    peer.send(journal.snapshot(pairing.binding, run.executionId))
    const retried = await peer.receive('command')
    assert.deepEqual(retried, cmd)
    assert.equal(journal.admit(pairing.binding, retried), 'duplicate')
    assert.equal(
      journal.admit(pairing.binding, { ...cmd, action: { ...cmd.action, text: 'different' } }),
      'rejected',
    )
    peer.send({
      type: 'ack',
      executionId: cmd.executionId,
      commandId: cmd.commandId,
      status: 'duplicate',
    })
    const remaining = journal.pending(pairing.binding, run.executionId, 1)
    assert.deepEqual(
      remaining.map((e) => e.seq),
      [2, 3],
    )
    for (const event of remaining) {
      peer.send(event)
      assert.equal((await peer.receive('received')).through, 3)
    }
    journal.acknowledge(pairing.binding, run.executionId, 3)
    assert.deepEqual(journal.pending(pairing.binding, run.executionId, 0), [])
    const history = await (await http('GET', path)).json()
    assert.deepEqual(
      history.messages.map((x) => [x.id, x.body]),
      [
        [run.inputMessageId, input.text],
        [run.replyMessageId, data[1].text],
      ],
    )
    assert.equal(
      (await (await http('GET', '/executions/' + run.executionId)).json()).state,
      'completed',
    )
    assert.equal((await http('GET', '/executions/' + run.executionId, undefined, '')).status, 401)
    teamJournal = new NodeJournal(':memory:')
    const team = await (
      await http('POST', '/api/nodes', {
        nodeKey: publicIdentity(teamJournal.key),
        teamId: owner.workspace.generalTeamId,
      })
    ).json()
    other = await openPeer(endpoint, team, teamJournal.key)
    assert.equal(
      (
        await http('POST', path, {
          ...input,
          requestId: randomUUID(),
          environmentId: team.binding.environmentId,
        })
      ).status,
      409,
    )
    other.send(events[0])
    assert.equal((await other.closed)[0], 1008)
    await other.stop()
    other = undefined
    // Also exercise the production Node loop against the same authenticated platform endpoint.
    const secondConversation = await (await http('POST', '/conversations', {})).json()
    const secondPath = '/conversations/' + secondConversation.id + '/messages'
    const uncertain = await (
      await http('POST', secondPath, {
        requestId: randomUUID(),
        text: 'recover the original attempt',
      })
    ).json()
    const lost = await peer.receive('command')
    assert.equal(lost.executionId, uncertain.executionId)
    await peer.stop()
    peer = undefined
    const wrongPin = new TeloaNode(
      journal,
      { ...pairing, platformKey: publicIdentity(generateKeyPairSync('ed25519').publicKey) },
      async () => {
        throw new Error('not authenticated')
      },
    )
    await assert.rejects(wrongPin.connect(endpoint), /pairing_proof_rejected/)
    peer = await openPeer(endpoint, pairing, journal.key)
    assert.equal((await peer.receive('reconcile')).executionId, lost.executionId)
    peer.send({ type: 'snapshot', executionId: lost.executionId, state: 'unknown', lastSeq: 0 })
    const deadline = performance.now() + 5000
    let known
    do {
      known = await (await http('GET', '/executions/' + lost.executionId)).json()
      if (known.state === 'needs-review') break
      await delay(10)
    } while (performance.now() < deadline)
    assert.equal(known.reviewReason, 'node_history_unavailable')
    assert.equal((await (await http('GET', secondPath)).json()).messages.length, 1)
    await peer.stop()
    peer = undefined
    const ready = Promise.withResolvers()
    const abort = new AbortController()
    const firstStarted = Promise.withResolvers()
    const releaseFirst = Promise.withResolvers()
    const adopted = []
    const nativeSession = randomUUID()
    const node = new TeloaNode(journal, pairing, async (turn) => {
      adopted.push(turn.nativeSessionId)
      turn.onSession(nativeSession)
      if (adopted.length === 1) {
        firstStarted.resolve()
        await releaseFirst.promise
      }
      turn.onText('visible')
      return 'real node loop, synthetic driver'
    })
    const live = node.connect(endpoint, ready.resolve, abort.signal)
    const settled = live.catch(() => {})
    try {
      await Promise.race([
        ready.promise,
        live.then(() => {
          throw new Error('disconnected before ready')
        }),
      ])
      const done = Promise.withResolvers()
      const seen = []
      const watch = (event) => {
        seen.push(event.update.type ?? event.update.kind)
        if (seen.filter((kind) => kind === 'completed').length === 2) done.resolve()
      }
      ctx.executions.updates.on('update', watch)
      try {
        assert.equal(
          (await http('POST', path, { requestId: randomUUID(), text: 'second turn' })).status,
          200,
        )
        await firstStarted.promise
        assert.equal(
          (
            await http('POST', path, {
              requestId: randomUUID(),
              text: 'continue the same conversation',
            })
          ).status,
          200,
        )
        releaseFirst.resolve()
        await done.promise
      } finally {
        ctx.executions.updates.off('update', watch)
      }
      const sequence = ['started', 'messageDelta', 'messageCommitted', 'completed']
      assert.deepEqual(seen, [...sequence, ...sequence])
      assert.deepEqual(adopted, [undefined, nativeSession])
      assert.throws(() => journal.bindSession(pairing.binding, convo.id, randomUUID()), /differs/)
      assert.equal((await http('DELETE', '/api/nodes/' + pairing.binding.nodeId)).status, 200)
      assert.equal(await ctx.nodes.registry.provisionDefault(nodeKey), 'revoked')
      await settled
      assert.equal((await openPeer(endpoint, pairing, journal.key)).code, 1008)
      assert.equal((await (await http('GET', path)).json()).messages.length, 6)
      journal.close()
      journal = new NodeJournal(dbfile)
      assert.equal(journal.nativeSession(pairing.binding, convo.id), nativeSession)
      assert.equal(journal.nativeSession(team.binding, convo.id), undefined)
    } finally {
      releaseFirst.resolve()
      abort.abort()
      await settled
      await node.stop()
    }
  },
)

test('control messages are limited by serialized UTF-8 bytes', () => {
  const event = {
    type: 'messageDelta',
    executionId: randomUUID(),
    messageId: randomUUID(),
    text: '',
  }
  const overhead = Buffer.byteLength(encodeControl(event))
  event.text = 'x'.repeat(controlLimit - overhead)
  assert.equal(Buffer.byteLength(encodeControl(event)), controlLimit)
  event.text += '界'
  assert.throws(
    () => encodeControl(event),
    (e) => e instanceof ControlError && e.closeCode === 1009,
  )
})
