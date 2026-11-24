import assert from 'node:assert/strict'
import { channel } from 'node:diagnostics_channel'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { readFile, stat } from 'node:fs/promises'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { listenForPlatform } from '../../packages/teloa/node/lib/listener.js'
import {
  sha256,
  contentDigest,
  filePartBytes,
  filePartTarget,
  requestProof,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { openPeer } from './scripted-node.mjs'

test(
  'with only a paired Node listener, the platform exchanges multi-part input and committed output without a return HTTP address',
  { timeout: 65000 },
  async (t) => {
    const { ctx, api, base, json, pairing, journal, closePeers } = await protocolFixture(t)
    const seen = []
    let attachmentPath
    const binary = Buffer.concat([Buffer.alloc(filePartBytes, 255), Buffer.from([0, 12, 43, 201])])
    const largeInput = '项目📂'.repeat(74000),
      largeReply = '反馈📎'.repeat(80000)
    const node = new TeloaNode(journal, pairing, async (turn) => {
      if (turn.sharedFiles) {
        assert.equal(turn.sharedFiles.length, 1)
        assert.equal(turn.sharedFiles[0].title, 'selected.bin')
        attachmentPath = turn.sharedFiles[0].path
        assert.deepEqual(await readFile(attachmentPath), binary)
        return 'Binary selection verified'
      }
      seen.push(sha256(turn.text))
      return turn.text === largeInput ? largeReply : 'small acknowledged'
    })
    const ready = Promise.withResolvers()
    const interrupted = Promise.withResolvers(),
      release = Promise.withResolvers()
    let outgoing = 0
    // Hold the second outgoing HTTP part after the first has been durably acknowledged.
    const serve = node.serveExecutionFilePart.bind(node)
    node.serveExecutionFilePart = async (ticket, request, response) => {
      if (request.method === 'GET' && ++outgoing === 2) {
        interrupted.resolve(request.url)
        await release.promise
      }
      return serve(ticket, request, response)
    }
    const listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
      onReady: ready.resolve,
    })
    closePeers(async () => {
      release.resolve()
      await node.stop()
      await listener.close()
    })
    const observed = []
    const network = channel('undici:request:create')
    const inspect = ({ request }) => {
      if (
        String(request.origin) === listener.endpoint.origin.replace('ws:', 'http:') &&
        request.path.startsWith('/node/file-parts/')
      )
        observed.push(request.method)
    }
    network.subscribe(inspect)
    t.after(() => network.unsubscribe(inspect))
    await json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
      endpoint: listener.endpoint.href,
    })
    await ready.promise
    const conversation = await json('POST', '/conversations', {})
    const path = '/conversations/' + conversation.id + '/messages'
    const send = (text) => json('POST', path, { requestId: randomUUID(), text })
    const complete = async (run) => {
      const state = await until(
        () => json('GET', '/executions/' + run.executionId),
        (r) => ['completed', 'failed', 'needs-verification', 'cancelled'].includes(r.state),
        'execution completes',
        13000,
      )
      assert.equal(state.state, 'completed')
    }
    const short = await send('hello')
    await complete(short)
    const long = await send(largeInput)
    const ticketURL = new URL(
      await interrupted.promise,
      listener.endpoint.origin.replace('ws:', 'http:'),
    )
    assert.equal((await fetch(ticketURL)).status, 403)
    const sealedParts = await ctx.database.pool.query(
      "SELECT count(*)::int AS n FROM execution_file_parts p JOIN execution_files f ON f.id=p.file_id WHERE f.execution_id=$1 AND f.purpose->>'kind'='event'",
      [long.executionId],
    )
    assert.equal(sealedParts.rows[0].n, 1)
    const connection = '/api/nodes/' + pairing.binding.nodeId + '/connection'
    await json('PUT', connection, { endpoint: null })
    release.resolve()
    await until(
      async () => (await fetch(ticketURL)).status,
      (code) => code === 404,
      'old connection ticket expires',
    )
    await json('PUT', connection, { endpoint: listener.endpoint.href })
    await complete(long)
    assert.deepEqual(seen, [sha256('hello'), sha256(largeInput)])
    const files = (
      await ctx.database.pool.query(
        "SELECT purpose->>'kind' AS kind,complete FROM execution_files WHERE execution_id=$1 ORDER BY kind",
        [long.executionId],
      )
    ).rows
    assert.deepEqual(files, [
      { kind: 'event', complete: true },
      { kind: 'input', complete: true },
    ])
    assert.ok(observed.filter((m) => m === 'GET').length >= 3, 'platform fetched outbound chunks')
    assert.ok(observed.filter((m) => m === 'PUT').length >= 3, 'platform delivered inbound chunks')
    const uploadPath = '/conversations/' + conversation.id + '/attachment-uploads'
    const attachment = await json('POST', uploadPath, {
      requestId: randomUUID(),
      name: 'selected.bin',
      mediaType: 'application/octet-stream',
      bytes: binary.length,
      digest: sha256(binary),
    })
    const session = await api('POST', '/api/session/login', { password: 'synthetic owner' })
    const cookie = session.headers.get('set-cookie').split(';')[0]
    for (let offset = 0; offset < binary.length; offset += attachment.partBytes) {
      const bytes = binary.subarray(offset, offset + attachment.partBytes)
      const sent = await fetch(
        base + uploadPath + '/' + attachment.id + '/parts/' + offset / attachment.partBytes,
        {
          method: 'PUT',
          headers: {
            cookie,
            'content-type': 'application/octet-stream',
            'content-digest': contentDigest(sha256(bytes)),
          },
          body: bytes,
        },
      )
      assert.equal(sent.status, 200)
    }
    await json('POST', uploadPath + '/' + attachment.id + '/complete', {})
    const withFile = await json('POST', path, {
      requestId: randomUUID(),
      text: 'Check the file I selected.',
      attachments: [attachment.id],
    })
    await complete(withFile)
    await json('PUT', connection, { endpoint: null })
    await node.stop()
    assert.ok(attachmentPath)
    await assert.rejects(stat(attachmentPath), { code: 'ENOENT' })
    const history = await json('GET', path)
    assert.equal(
      sha256(history.messages.find((m) => m.id === long.replyMessageId).body),
      sha256(largeReply),
    )
    assert.equal(
      history.messages.find((m) => m.id === withFile.replyMessageId).body,
      'Binary selection verified',
    )
    const saved = history.messages.find((m) => m.id === withFile.inputMessageId)
    assert.equal(saved.attachments.length, 1)
    assert.equal(saved.attachments[0].digest, sha256(binary))
    assert.notEqual(saved.attachments[0].id, attachment.id)
    const offline = await api('GET', '/api/files/' + saved.attachments[0].id)
    assert.equal(offline.status, 200)
    assert.deepEqual(Buffer.from(await offline.arrayBuffer()), binary)
  },
)

test('execution-file grants are rechecked before reading from a listener and after the owner unpairs during a chunk', async (t) => {
  const f = await protocolFixture(t)
  const peer = await openPeer(f.endpoint, f.pairing, f.journal.key)
  f.closePeers(() => peer.stop())
  const chat = await f.json('POST', '/conversations', {})
  const run = await f.json('POST', '/conversations/' + chat.id + '/messages', {
    requestId: randomUUID(),
    text: 'Hold this output',
  })
  const binding = f.pairing.binding
  const bytes = Buffer.from('immutable execution-scoped output')
  const file = { id: randomUUID(), digest: sha256(bytes), bytes: bytes.length }
  await peer.receive('command')
  peer.send({
    type: 'fileOffer',
    executionId: run.executionId,
    file,
    purpose: { kind: 'attachment', name: 'result.txt' },
  })
  const grant = await peer.receive('fileGrant')
  const target = filePartTarget(file.id, { kind: 'storePart', number: 0, digest: file.digest })
  const proof = {
    method: target.method,
    headers: {
      authorization: 'Bearer ' + grant.token,
      'x-teloa-proof': requestProof(
        f.journal.key,
        grant.token,
        target.method,
        target.path,
        file.digest,
      ),
    },
  }
  const scope = { ...binding, executionId: run.executionId }
  const store = (expected, read) =>
    f.ctx.files.storePart(proof, file.id, 0, target.path, file.digest, read, expected)
  for (const field of ['nodeId', 'environmentId', 'workspaceId', 'userId', 'executionId']) {
    let read = false
    await assert.rejects(
      store({ ...scope, [field]: randomUUID() }, () => {
        read = true
        return bytes
      }),
      { message: 'file_proof_rejected' },
    )
    assert.equal(read, false)
  }
  const reading = Promise.withResolvers(),
    release = Promise.withResolvers()
  const storing = store(scope, async (size) => {
    reading.resolve(size)
    return release.promise
  })
  try {
    assert.equal(await reading.promise, bytes.length)
    await f.json('DELETE', '/api/nodes/' + binding.nodeId)
  } finally {
    release.resolve(bytes)
  }
  await assert.rejects(storing, { message: 'file_proof_rejected' })
  const persisted = (
    await f.ctx.database.pool.query(
      'SELECT complete,(SELECT count(*)::int FROM execution_file_parts WHERE file_id=f.id) AS parts FROM execution_files f WHERE id=$1',
      [file.id],
    )
  ).rows[0]
  assert.deepEqual(persisted, { complete: false, parts: 0 })
})
