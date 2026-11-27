import { openPeer } from './scripted-node.mjs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { until } from './compose-project.mjs'
import { textProvider } from './auxiliary-fixture.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  filePartBytes,
  contentDigest,
  sha256,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'

test('resumable owner uploads stay out of conversation history until send and cannot be claimed in another conversation', async (t) => {
  const f = await protocolFixture(t)
  const a = (await f.json('POST', '/conversations')).id
  const b = (await f.json('POST', '/conversations')).id
  const route = (c) => '/conversations/' + c + '/attachment-uploads'
  const cookie = (
    await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
  ).headers
    .get('set-cookie')
    .split(';')[0]
  const body = Buffer.concat([Buffer.alloc(filePartBytes, 18), Buffer.from('a final section')])
  const input = {
    requestId: randomUUID(),
    name: '资料说明.txt',
    mediaType: 'text/plain',
    bytes: body.length,
    digest: sha256(body),
  }
  const upload = await f.json('POST', route(a), input)
  const path = route(a) + '/' + upload.id,
    tail = body.subarray(filePartBytes)
  const put = (url, bytes, digest = sha256(bytes)) =>
    fetch(f.base + url, {
      method: 'PUT',
      headers: {
        cookie,
        'content-type': 'application/octet-stream',
        'content-digest': contentDigest(digest),
      },
      body: bytes,
    })
  assert.equal((await f.api('POST', route(a), input, '')).status, 401)
  assert.equal(
    (await f.api('POST', route(a), { ...input, name: '../bad.txt', requestId: randomUUID() }))
      .status,
    422,
  )
  assert.equal((await f.api('POST', route(a), { ...input, name: 'other.txt' })).status, 409)
  assert.equal((await put(route(b) + '/' + upload.id + '/parts/1', tail)).status, 404)
  assert.equal((await put(path + '/parts/1', tail, sha256('wrong'))).status, 422)
  assert.equal((await put(path + '/parts/1', tail)).status, 200)
  assert.equal((await put(path + '/parts/1', tail)).status, 200)
  assert.equal((await put(path + '/parts/1', Buffer.alloc(tail.length))).status, 409)
  assert.equal((await f.api('POST', path + '/complete', {})).status, 409)
  assert.deepEqual((await f.json('POST', route(a), input)).received, [1])
  assert.equal((await put(path + '/parts/0', body.subarray(0, filePartBytes))).status, 200)
  assert.equal((await f.json('POST', path + '/complete', {})).complete, true)
  assert.equal((await f.json('POST', route(a), input)).id, upload.id)
  assert.equal((await f.api('POST', route(b) + '/' + upload.id + '/complete', {})).status, 404)
  assert.equal((await f.api('GET', '/api/files/' + upload.id)).status, 404)
  assert.deepEqual((await f.json('GET', '/conversations/' + a + '/files')).items, [])
  assert.deepEqual((await f.json('GET', '/conversations/' + a + '/messages')).messages, [])
  const empty = await f.json('POST', route(a), {
    ...input,
    requestId: randomUUID(),
    name: 'empty.txt',
    bytes: 0,
    digest: sha256(''),
  })
  assert.equal((await f.json('POST', route(a) + '/' + empty.id + '/complete', {})).complete, true)
  const damaged = await f.json('POST', route(a), {
    ...input,
    requestId: randomUUID(),
    digest: sha256('wrong whole digest'),
    bytes: tail.length,
  })
  assert.equal((await put(route(a) + '/' + damaged.id + '/parts/0', tail)).status, 200)
  assert.equal((await f.api('POST', route(a) + '/' + damaged.id + '/complete', {})).status, 422)
  await f.ctx.database.pool.query(
    "UPDATE conversation_attachment_uploads SET touched_at=now()-interval '2 days' WHERE id=$1",
    [damaged.id],
  )
  await f.ctx.files.collect()
  assert.equal((await f.api('POST', route(a) + '/' + damaged.id + '/complete', {})).status, 404)
  assert.equal((await put(path + '/parts/1', tail)).status, 200)
  const again = await f.json('POST', route(a), input)
  assert.equal(again.complete, true)
  assert.equal(again.id, upload.id)
  const oldNode = await openPeer(f.endpoint, f.pairing, f.journal.key)
  f.closePeers(() => oldNode.stop())
  const rejected = await f.api('POST', '/conversations/' + a + '/messages', {
    requestId: randomUUID(),
    text: 'Only for a capable Node',
    attachments: [upload.id],
  })
  assert.equal(rejected.status, 409)
  assert.equal((await rejected.json()).error, 'node_attachment_capability_required')
  assert.equal((await f.json('GET', '/conversations/' + a + '/messages')).messages.length, 0)
})

function testBothNodeConnections(title, options, verify) {
  test(title, options, (t) => verify(t, false))
  test(title + ' on a listening team Node', options, (t) => verify(t, true))
}

testBothNodeConnections(
  'the assigned DSH reads only the submitted files and the owner recovers one immutable message after a lost receipt',
  { timeout: 120000 },
  async (t, listener) => {
    const f = await employeeDialogueFixture(t)
    let path,
      readResult,
      turnCount = 0
    const service = await textProvider(t, ({ body }) => {
      const last = body.messages.filter((m) => m.role === 'tool').at(-1)
      if (!last) return { tool: 'read', args: { file_path: path } }
      readResult = JSON.stringify(last.content)
      return { stream: true, text: 'I read the selected file.' }
    })
    const driver = createDshDriver({
      home: join(f.dir, 'attachment-engine'),
      workspace: f.dir,
      modelKey: async () => '',
    })
    const employee = await f.staff('附件接收方', {
      listener,
      modelUrl: service.url,
      driver: async (turn) => {
        turnCount++
        path = turn.sharedFiles[0].path
        assert.equal(turn.sharedFiles[0].title, '说明.txt')
        return driver(turn)
      },
    })
    const chat = (await f.open(employee)).id,
      other = (await f.json('POST', '/conversations')).id
    const root = '/conversations/' + chat,
      uploadRoot = root + '/attachment-uploads'
    const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
    const bytes = Buffer.from('Selected source for this turn.\n'.repeat(10000))
    const registration = {
      requestId: randomUUID(),
      name: '说明.txt',
      mediaType: 'text/plain',
      bytes: bytes.length,
      digest: sha256(bytes),
    }
    const receipt = await f.json('POST', uploadRoot, registration)
    for (let offset = 0; offset < bytes.length; offset += receipt.partBytes) {
      const chunk = bytes.subarray(offset, offset + receipt.partBytes)
      assert.equal(
        (
          await fetch(
            f.base + uploadRoot + '/' + receipt.id + '/parts/' + offset / receipt.partBytes,
            {
              method: 'PUT',
              headers: {
                'content-type': 'application/octet-stream',
                'content-digest': contentDigest(sha256(chunk)),
                cookie: login.headers.get('set-cookie').split(';')[0],
              },
              body: chunk,
            },
          )
        ).status,
        200,
      )
    }
    const send = {
      requestId: randomUUID(),
      text: 'Read the file I chose.',
      attachments: [receipt.id],
    }
    assert.equal((await f.api('POST', root + '/messages', send)).status, 409)
    assert.equal((await f.json('GET', root + '/messages')).messages.length, 0)
    await f.json('POST', uploadRoot + '/' + receipt.id + '/complete', {})
    assert.equal((await f.api('POST', '/conversations/' + other + '/messages', send)).status, 409)
    const [first, retry] = await Promise.all([
      f.json('POST', root + '/messages', send),
      f.json('POST', root + '/messages', send),
    ])
    assert.equal(first.executionId, retry.executionId)
    const history = await until(
      () => f.json('GET', root + '/messages'),
      (r) => r.messages.length === 2 || r.latestExecution?.state === 'failed',
      'DSH attachment reply',
    )
    assert.equal(
      history.messages[1]?.body,
      'I read the selected file.',
      JSON.stringify({ execution: history.latestExecution, turnCount, path, readResult }),
    )
    assert.match(readResult, /Selected source for this turn/u)
    assert.equal(turnCount, 1)
    const [attachment] = history.messages[0].attachments
    assert.equal(attachment.name, '说明.txt')
    assert.equal(attachment.digest, registration.digest)
    const requestPath = '/message-requests/' + send.requestId
    const saved = await f.json('GET', root + requestPath)
    assert.equal(saved.messageId, history.messages[0].id)
    assert.deepEqual(saved.fileRequestIds, [registration.requestId])
    assert.equal((await f.api('GET', '/conversations/' + other + requestPath)).status, 404)
    assert.equal(history.messages[1].attachments, undefined)
    assert.ok(attachment.id !== receipt.id)
    assert.equal(
      (await f.api('POST', root + '/messages', { requestId: send.requestId, text: send.text }))
        .status,
      409,
    )
    assert.equal(
      (await f.api('POST', root + '/messages', { ...send, requestId: randomUUID() })).status,
      409,
    )
    await employee.stop()
    await assert.rejects(stat(path), (e) => e.code === 'ENOENT')
    assert.equal((await f.json('POST', root + '/messages', send)).executionId, first.executionId)
    const offline = await f.json('GET', root + '/messages')
    assert.deepEqual(offline.messages[0].attachments, history.messages[0].attachments)
    assert.equal((await f.api('GET', '/api/files/' + attachment.id, undefined, '')).status, 401)
    const download = await f.api('GET', '/api/files/' + attachment.id)
    assert.equal(download.status, 200)
    assert.equal(sha256(Buffer.from(await download.arrayBuffer())), registration.digest)
    assert.deepEqual((await f.json('GET', '/conversations/' + other + '/messages')).messages, [])
  },
)
