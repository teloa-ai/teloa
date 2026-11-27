import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { NodeJournal, TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import {
  chatCapability,
  collectionCapability,
  collectionKey,
  openCollectionInput,
  publicIdentity,
  sha256,
  requestProof,
  checkRequestProof,
  contentDigest,
  filePartBytes,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { recordTeam } from './business-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

function observeListeningDownloads(t, node) {
  const parts = []
  const serve = node.serveCollectionPart.bind(node)
  let gate,
    interrupted = false
  t.mock.method(node, 'serveCollectionPart', async (ticket, part, request, response) => {
    if (request.headers['x-teloa-proof']) {
      parts.push({ ticket, part })
      if (gate?.part === part) {
        const selected = gate
        gate = undefined
        selected.entered.resolve(request.url)
        await selected.release.promise
      }
      if (part === 1 && !interrupted) {
        interrupted = true
        // Lose this signed response after the first byte. The first complete part remains valid.
        response.end = function (body) {
          response.write(body.subarray(0, 1))
          setImmediate(() => response.destroy())
          return response
        }
      }
    }
    return serve(ticket, part, request, response)
  })
  return {
    parts,
    pause(part) {
      const selected = { part, entered: Promise.withResolvers(), release: Promise.withResolvers() }
      gate = selected
      return selected
    },
  }
}

test(
  'a scoped team Node recovers a read-only collection offline, seals credentials and commits a chunked result exactly once',
  { timeout: 120000 },
  async (t) => {
    const fixture = await protocolFixture(t),
      { ctx, api, json, endpoint, base, dir, closePeers } = fixture
    const journal = new NodeJournal(join(dir, 'collector.sqlite'))
    let peer, node, connection, listener
    closePeers(async () => {
      if (peer) await peer.stop()
      if (node) await node.stop()
      if (listener) await listener.close()
      if (connection) await connection
      journal.close()
    })
    const owner = await json('GET', '/api/session'),
      team = await recordTeam(json, 'Synthetic collection team')
    const pairing = await json('POST', '/api/nodes', {
      nodeKey: publicIdentity(journal.key),
      teamId: team.id,
    })
    const secret = 'test-only-' + randomUUID(),
      runtimeSecret = 'test-only-' + randomUUID(),
      contacts = []
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://fixture.invalid'),
        cursor = url.searchParams.get('cursor')
      const mode =
        req.headers.authorization === 'Bearer ' + secret
          ? 'platform'
          : req.headers.authorization === 'Bearer ' + runtimeSecret
            ? 'environment'
            : 'invalid'
      contacts.push({ mode, method: req.method, cursor })
      if (mode === 'invalid' || req.method !== 'GET') {
        res.writeHead(403)
        res.end()
        return
      }
      const items =
        cursor === null
          ? Array.from({ length: 27 }, (_, i) => ({
              eventKey: 'created',
              revision: 'one',
              order: '1',
              record: {
                id: String(i),
                title: 'Synthetic ' + i,
                severity: 'high',
                status: 'open',
                summary: 'x'.repeat(14000),
                unused: 'field kept outside platform',
              },
            }))
          : []
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          format: 'teloa.changes/v1',
          batchKey: cursor ?? 'first',
          nextCursor: 'checkpoint',
          hasMore: false,
          coverage: { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' },
          gaps: [],
          items,
        }),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    })
    const credential = await json('POST', '/api/credentials', {
      teamId: team.id,
      name: 'Synthetic token',
      value: secret,
    })
    const conn = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'connection',
      name: 'Assigned HTTP endpoint',
      settings: {
        url: 'http://127.0.0.1:' + server.address().port + '/changes',
        secret: { mode: 'none' },
      },
    })
    const prefix = '/api/teams/' + team.id
    const bind = async (name, auth) => {
      const collector = await json('POST', '/api/accounts', {
        teamId: team.id,
        kind: 'collector',
        name,
        settings: { principal: 'reader', readOnly: true, secret: auth },
      })
      return json('POST', prefix + '/sources', {
        requestId: randomUUID(),
        name,
        definitionId: team.resources.find((r) => r.resource.kind === 'data-source').id,
        connectionId: conn.id,
        collectorId: collector.id,
        target: { kind: 'node', nodeId: pairing.binding.nodeId },
      })
    }
    const source = await bind('Private source', { mode: 'platform', credentialId: credential.id })
    const path = (s) => prefix + '/sources/' + s.id + '/rules/' + s.ruleId
    const queued = await json('POST', path(source) + '/sync')
    assert.equal(queued.state, 'queued')
    assert.equal((await json('POST', path(source) + '/sync')).jobId, queued.jobId)
    assert.equal((await json('GET', path(source) + '/progress')).rule.cursor, null)
    assert.deepEqual(contacts, [])
    peer = await openPeer(endpoint, pairing, journal.key, {
      capabilities: [chatCapability, collectionCapability],
    })
    const notice = await peer.receive('collectSource')
    const send = (action, bytes, key = journal.key, method = 'POST', hash = sha256(bytes)) => {
      const path = '/node/collections/' + queued.jobId + '/' + action
      return fetch(base + path, {
        method,
        headers: {
          authorization: 'Bearer ' + notice.token,
          'x-teloa-proof': requestProof(key, notice.token, method, path, hash),
          'content-digest': contentDigest(hash),
        },
        body: bytes,
      })
    }
    const ephemeral = await collectionKey(),
      publicBody = Buffer.from(JSON.stringify(ephemeral.publicKey))
    assert.equal((await send('input', publicBody, fixture.journal.key)).status, 403)
    const permit = await (await send('input', publicBody)).json()
    assert.equal(typeof permit.sealed, 'string')
    assert.equal(JSON.stringify(permit).includes(secret), false)
    assert.ok(
      checkRequestProof(
        pairing.platformKey,
        notice.token,
        'RESPONSE',
        '/node/collections/' + queued.jobId + '/input',
        sha256(permit.sealed),
        permit.proof,
      ),
    )
    const opened = await openCollectionInput(ephemeral.privateKey, permit.sealed)
    assert.equal(opened.authentication.value, secret)
    assert.equal(opened.nodeId, pairing.binding.nodeId)
    const captured = Buffer.alloc(filePartBytes + 8, 5),
      meta = Buffer.from(JSON.stringify({ digest: sha256(captured), bytes: captured.length }))
    assert.equal((await send('manifest', meta)).status, 200)
    const part = captured.subarray(0, filePartBytes)
    assert.equal(
      (await send('parts/0', part, journal.key, 'PUT', sha256('wrong body'))).status,
      422,
    )
    assert.equal((await send('parts/0', part, journal.key, 'PUT')).status, 200)
    assert.equal((await send('parts/0', part, journal.key, 'PUT')).status, 200)
    assert.equal((await send('complete', meta)).status, 409)
    await peer.stop()
    peer = null
    await ctx.database.pool.query(
      "UPDATE business_collection_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
      [queued.jobId],
    )
    assert.equal((await send('input', publicBody)).status, 403)
    node = new TeloaNode(journal, pairing, async () => {
      throw new Error('Collection used the model')
    })
    // Hold one real progress read after it observes the old cursor, while the Node finishes.
    const readStarted = Promise.withResolvers(),
      finishRead = Promise.withResolvers()
    const originalRule = ctx.businessSources.rule
    const hook = t.mock.method(ctx.businessSources, 'rule', async function (...args) {
      const rule = await originalRule.apply(this, args)
      if (args[4] === source.ruleId && !args[5]) {
        hook.mock.restore()
        readStarted.resolve()
        await finishRead.promise
      }
      return rule
    })
    const overlapping = json('GET', path(source) + '/progress')
    await readStarted.promise
    const completed = async (s, id, state = 'complete') => {
      const deadline = Date.now() + 20000
      do {
        const progress = await json('GET', path(s) + '/progress')
        if (progress.latestJob?.id === id && progress.latestJob.state === state) return progress
        if (progress.latestJob?.state === 'failed' && state !== 'failed')
          assert.fail('Collection failed: ' + progress.latestJob.failure)
        await delay(50)
      } while (Date.now() < deadline)
      assert.fail('Timed out waiting for ' + state)
    }
    let done
    try {
      const ready = Promise.withResolvers()
      connection = node.connect(endpoint, ready.resolve)
      await ready.promise
      done = await completed(source, queued.jobId)
    } finally {
      finishRead.resolve()
    }
    const before = await overlapping
    assert.equal(before.rule.cursor, null)
    assert.equal(before.latestJob.state, 'waiting')
    assert.deepEqual(before.batches, [])
    assert.equal(done.rule.cursor, 'checkpoint')
    assert.equal(done.latestJob.receipt.factIds.length, 27)
    assert.deepEqual(contacts, [{ mode: 'platform', method: 'GET', cursor: null }])
    assert.ok(
      (
        await ctx.database.pool.query(
          'SELECT count(*)::int AS parts FROM business_collection_parts WHERE job_id=$1',
          [queued.jobId],
        )
      ).rows[0].parts >= 2,
    )
    const fact = await ctx.businessRecords.sourceFact(
      owner,
      team.id,
      source.id,
      done.latestJob.receipt.factIds[0],
    )
    assert.equal(Object.hasOwn(fact.fields, 'unused'), false)
    assert.equal(fact.fields.summary.length, 14000)
    const again = await json('POST', path(source) + '/sync')
    await completed(source, again.jobId)
    assert.equal(contacts.at(-1).cursor, 'checkpoint')
    const variable = 'TELOA_TEST_COLLECTOR_' + randomUUID().replaceAll('-', '')
    const local = await bind('Runtime credentials', { mode: 'environment', variable })
    const missing = await json('POST', path(local) + '/sync')
    assert.equal(
      (await completed(local, missing.jobId, 'failed')).latestJob.failure,
      'runtime_credential_missing',
    )
    assert.equal(contacts.length, 2)
    process.env[variable] = runtimeSecret
    try {
      const retry = await json('POST', path(local) + '/sync')
      assert.equal((await completed(local, retry.jobId)).rule.cursor, 'checkpoint')
    } finally {
      delete process.env[variable]
    }
    assert.equal(contacts.at(-1).mode, 'environment')
    await node.stop()
    await connection
    node = new TeloaNode(journal, pairing, async () => {
      throw Error('A history read cannot invoke the model')
    })
    const listening = Promise.withResolvers()
    listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
      onReady: listening.resolve,
    })
    await json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
      endpoint: listener.endpoint.href,
    })
    await listening.promise
    const transfers = observeListeningDownloads(t, node)
    const callbacks = []
    fixture.server.prependListener('request', (req) => {
      if (req.url.startsWith('/node/collections/')) callbacks.push(req.url)
    })
    const incoming = await bind('Read history through the listener', {
      mode: 'platform',
      credentialId: credential.id,
    })
    const first = transfers.pause(0)
    const queuedAgain = await json('POST', path(incoming) + '/sync')
    let temporary
    try {
      const relative = await first.entered.promise
      const origin = new URL(listener.endpoint)
      origin.protocol = 'http:'
      temporary = new URL(relative, origin)
      assert.equal((await fetch(temporary)).status, 403)
      assert.equal((await json('POST', path(incoming) + '/sync')).jobId, queuedAgain.jobId)
      assert.equal((await json('GET', path(incoming) + '/progress')).rule.cursor, null)
    } finally {
      first.release.resolve()
    }
    const inboundPage = await completed(incoming, queuedAgain.jobId)
    assert.equal(inboundPage.latestJob.receipt.factIds.length, 27)
    assert.equal(inboundPage.rule.cursor, 'checkpoint')
    assert.equal(inboundPage.batches.length, 1)
    assert.deepEqual(
      transfers.parts.map((r) => r.part),
      [0, 1, 1],
    )
    assert.equal(new Set(transfers.parts.map((r) => r.ticket)).size, 1)
    await until(
      async () => (await fetch(temporary)).status,
      (status) => status === 404,
      'the returned file is released',
    )
    const cadence = await json('PUT', path(incoming) + '/schedule', {
      enabled: true,
      everySeconds: 60,
      expectedRevision: 0,
    })
    const workflowId = randomUUID(),
      runId = randomUUID()
    const tick = () =>
      ctx.sourceCollection.schedules.fire(incoming.ruleId, cadence.revision, workflowId, runId)
    await Promise.all([tick(), tick()])
    const scheduled = await until(
      () => json('GET', path(incoming) + '/progress'),
      (progress) => progress.lastTick?.state === 'complete',
      'a scheduled read through the listening Node',
    )
    assert.equal(scheduled.lastTick.workflowId, workflowId)
    assert.equal(scheduled.lastTick.runId, runId)
    assert.equal(scheduled.latestJob.fromCursor, 'checkpoint')
    assert.deepEqual(scheduled.lastTick.receipt, scheduled.latestJob.receipt)
    assert.deepEqual(scheduled.lastTick.receipt.factIds, [])
    assert.deepEqual(contacts.slice(3), [
      { mode: 'platform', method: 'GET', cursor: null },
      { mode: 'platform', method: 'GET', cursor: 'checkpoint' },
    ])
    const persisted = JSON.stringify(
      (await ctx.database.pool.query('SELECT * FROM business_collection_jobs')).rows,
    )
    assert.equal(persisted.includes(secret), false)
    assert.equal(persisted.includes(runtimeSecret), false)
    const revokedSource = await bind('Revoked before commit', {
      mode: 'platform',
      credentialId: credential.id,
    })
    const last = transfers.pause(1)
    const unfinished = await json('POST', path(revokedSource) + '/sync')
    try {
      await last.entered.promise
      await json('DELETE', '/api/nodes/' + pairing.binding.nodeId)
    } finally {
      last.release.resolve()
    }
    await node.stop()
    const row = (
      await ctx.database.pool.query(
        'SELECT j.receipt,r.cursor_value AS cursor,(SELECT count(*)::int FROM business_sync_batches b WHERE b.rule_id=r.id) AS batches FROM business_collection_jobs j JOIN business_sync_rules r ON r.id=j.rule_id WHERE j.id=$1',
        [unfinished.jobId],
      )
    ).rows[0]
    assert.deepEqual(row, { receipt: null, cursor: null, batches: 0 })
    assert.deepEqual(callbacks, [])
    assert.equal((await api('POST', path(local) + '/sync')).status, 403)
    assert.equal(contacts.length, 6)
  },
)
