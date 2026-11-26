import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { isCanonicalWorkingFile, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'
import { join } from 'node:path'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'

test('working file reports require the original place and its negotiated start command', async (t) => {
  const ready = Promise.withResolvers(),
    release = Promise.withResolvers()
  const f = await pairedEnvironments(t, async (turn) => {
    assert.equal(turn.onProducedFile, undefined)
    ready.resolve()
    await release.promise
    return 'Ordinary response'
  })
  const run = await f.json('POST', f.root + '/messages', {
    requestId: randomUUID(),
    text: 'check the directory',
  })
  const [pair] = (
    await f.ctx.database.pool.query(
      'SELECT platform_id AS "platformId",owner_id AS "userId",workspace_id AS "workspaceId",node_id AS "nodeId",environment_id AS "environmentId",team_id AS "teamId" FROM node_bindings WHERE node_id=$1',
      [f.personal.nodeId],
    )
  ).rows
  try {
    await ready.promise
    const report = (path) =>
      f.ctx.executions.record(pair, {
        type: 'event',
        executionId: run.executionId,
        eventId: randomUUID(),
        seq: 40,
        data: {
          kind: 'messageCommitted',
          messageId: run.replyMessageId,
          text: 'example',
          workingFiles: [path],
        },
      })
    await assert.rejects(
      report(join(f.personal.directory, 'example.txt')),
      /working_files_not_negotiated/,
    )
    await assert.rejects(report('../other'), /working_file_scope_rejected/)
  } finally {
    release.resolve()
  }
  const final = await until(
    () => f.json('GET', f.root + '/messages'),
    (r) => r.messages.some((m) => m.id === run.replyMessageId),
    'ordinary reply',
  )
  assert.equal((await f.api('GET', f.root + '/messages?asEmployee=' + randomUUID())).status, 403)
  assert.equal(
    (await f.api('GET', '/api/environments/' + f.personal.id + '/file?asEmployee=' + randomUUID()))
      .status,
    403,
  )
  assert.equal(final.messages.at(-1).workingFiles, undefined)
  assert.equal(isCanonicalWorkingFile('C:\\Project', 'C:\\Project\\output.txt'), true)
  assert.equal(isCanonicalWorkingFile('C:\\Project', '\\relative.txt'), false)
  assert.equal(isCanonicalWorkingFile('/project', '/project/../outside'), false)
})

test('an oversized closing reply retains its working locations through the execution file transfer', async (t) => {
  const f = await pairedEnvironments(
    t,
    async (turn) => {
      turn.onProducedFile(join(turn.workspace, 'output.txt'))
      return 'x'.repeat(80000)
    },
    undefined,
    undefined,
    { reportsWorkingFiles: true },
  )
  const run = await f.json('POST', f.root + '/messages', {
    requestId: randomUUID(),
    text: 'large reply',
  })
  const result = await until(
    () => f.json('GET', f.root + '/messages'),
    (r) => r.messages.some((m) => m.id === run.replyMessageId),
    'file-backed working locations',
  )
  assert.equal(result.messages.at(-1).body.length, 80000)
  assert.deepEqual(result.messages.at(-1).workingFiles, {
    environmentId: f.personal.id,
    directory: f.personal.directory,
    paths: [join(f.personal.directory, 'output.txt')],
  })
  const ref = await f.ctx.database.pool.query(
    "SELECT 1 FROM execution_events WHERE execution_id=$1 AND payload->'data'->>'kind'='fileRef'",
    [run.executionId],
  )
  assert.equal(ref.rowCount, 1)
  assert.deepEqual((await f.json('GET', f.root + '/files')).items, [])
})

test('reply file pages isolate each closing message and page equal names and digests by stable file id', async (t) => {
  const { ctx, api, json, endpoint, journal, pairing, closePeers } = await protocolFixture(t)
  const peer = await openPeer(endpoint, pairing, journal.key)
  closePeers(() => peer.stop())
  const conversation = await json('POST', '/conversations', {})
  const other = await json('POST', '/conversations', {})
  const messages = '/conversations/' + conversation.id + '/messages'
  async function turn(count) {
    const run = await json('POST', messages, { requestId: randomUUID(), text: '核对同名附件' })
    journal.admit(pairing.binding, await peer.receive('command'))
    for (const data of [
      { kind: 'started' },
      { kind: 'messageCommitted', messageId: run.replyMessageId, text: '文件已登记' },
      { kind: 'completed' },
    ]) {
      const event = journal.append(pairing.binding, run.executionId, data)
      peer.send(event)
      assert.equal((await peer.receive('received')).through, event.seq)
    }
    // The byte transfer has its own integration test. Seed enough committed file metadata to cross a page here.
    const { rows } = await ctx.database.pool.query(
      `INSERT INTO execution_files (id,execution_id,node_id,workspace_id,purpose,bytes,digest,complete,linked_at)
       SELECT gen_random_uuid(),$1,$2,$3,'{"kind":"attachment","name":"回执.txt"}',0,$4,true,now() FROM generate_series(1,$5::int)
       RETURNING id`,
      [run.executionId, pairing.binding.nodeId, pairing.binding.workspaceId, sha256(''), count],
    )
    return { run, ids: rows.map((row) => row.id).sort() }
  }
  const first = await turn(65)
  const second = await turn(1)
  const history = (await json('GET', messages)).messages
  const from = history.find((m) => m.id === first.run.replyMessageId).cursor
  const last = history.find((m) => m.id === second.run.replyMessageId).cursor
  const root = '/conversations/' + conversation.id + '/reply-files'
  const url = root + '?from=' + from + '&through=' + from
  const one = await json('GET', url)
  assert.equal(one.conversationId, conversation.id)
  assert.deepEqual(
    one.items.map((f) => f.id),
    first.ids.slice(0, 64),
  )
  assert.ok(
    one.items.every(
      (f) => f.messageId === first.run.replyMessageId && f.executionId === first.run.executionId,
    ),
  )
  assert.equal(one.next, first.ids[63])
  const two = await json('GET', url + '&after=' + one.next)
  assert.deepEqual(
    two.items.map((f) => f.id),
    first.ids.slice(64),
  )
  assert.equal(two.next, null)
  assert.deepEqual(
    (await json('GET', root + '?from=' + last + '&through=' + last)).items.map((f) => f.id),
    second.ids,
  )
  assert.deepEqual((await json('GET', url.replace(conversation.id, other.id))).items, [])
  assert.deepEqual(
    (await json('GET', '/conversations/' + conversation.id + '/files?view=withoutReply')).items,
    [],
  )
  assert.equal((await api('GET', url, undefined, '')).status, 401)
  assert.equal((await api('GET', url + '&asEmployee=' + randomUUID())).status, 403)
  assert.equal((await api('GET', url.replace(conversation.id, randomUUID()))).status, 404)
  assert.equal((await api('GET', url + '&after=invalid')).status, 400)
  assert.equal((await api('GET', root + '?from=' + last + '&through=' + from)).status, 400)
})
