import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { projectToolActivity } from '../../packages/teloa/node-dsh-adapter/lib/tool-activity.js'
import { toolActivity } from '../../packages/teloa/protocol/lib/index.js'
import { toolActivityProtocolVersion } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'

test('the adapter pairs nested calls, ignores a different step and withholds contradictory or unpaired success', () => {
  const rows = []
  const project = projectToolActivity((call) => rows.push(toolActivity.parse(call)))
  let seq = 0
  const emit = (type, data) => project({ type, seq: ++seq, data })
  const call = (callId, name, step = 1) =>
    emit('tool/call', { turn: 1, step, callId, name, arguments: 'never publish arguments' })
  const result = (callId, isError = false, step = 1, source = callId) =>
    emit('tool/result', {
      turn: 1,
      step,
      message: {
        role: 'tool',
        toolCallId: callId,
        source: { kind: 'tool', callId: source },
        isError,
        content: [{ type: 'text', text: 'never publish result' }],
      },
    })
  call('native-id', 'run_code')
  const child = {
    rootCallId: 'native-id',
    parentCallId: 'native-id',
    subCallId: 'nested-native-id',
    name: 'write',
    arguments: {},
  }
  emit('tool/ptc-dispatch-start', child)
  emit('tool/ptc-dispatch', { ...child, isError: true, content: [] })
  result('native-id', false, 2)
  assert.equal(rows.length, 3)
  result('native-id')
  assert.deepEqual(
    rows.map(({ id, parent, group, state }) => [id, parent, group, state]),
    [
      [1, undefined, 1, 'started'],
      [2, 1, 1, 'started'],
      [2, 1, 1, 'failed'],
      [1, undefined, 1, 'succeeded'],
    ],
  )
  emit('assistant/message', { message: { content: [{ type: 'text', text: 'visible reply' }] } })
  call('native-id', 'write', 2)
  result('native-id', false, 2, 'different')
  result('native-id', false, 2)
  assert.deepEqual(rows.at(-1), {
    id: 3,
    group: 3,
    category: 'write',
    name: 'write',
    state: 'unconfirmed',
  })
  call('next-native-id', 'run_code', 3)
  emit('tool/ptc-dispatch', {
    ...child,
    rootCallId: 'next-native-id',
    parentCallId: 'next-native-id',
    subCallId: 'unknown',
    isError: true,
  })
  result('next-native-id', false, 3)
  assert.equal(rows.at(-1).state, 'unconfirmed')
  const encoded = JSON.stringify(rows)
  assert.doesNotMatch(encoded, /never publish|native-id|visible reply/)
  assert.equal(toolActivity.safeParse({ ...rows[0], arguments: 'private' }).success, false)
})

test('only negotiated chat calls become visible after a contiguous receipt and keep their identity and page across retries', async (t) => {
  const f = await protocolFixture(t)
  let peer = await openPeer(f.endpoint, f.pairing, f.journal.key, { versions: [4] })
  f.closePeers(() => peer.stop())
  const current = await f.json('POST', '/conversations', {})
  const root = '/conversations/' + current.id
  const start = () =>
    f.json('POST', root + '/messages', { requestId: randomUUID(), text: '核对样例文件。' })
  const frame = (executionId, seq, data) => ({
    type: 'event',
    executionId,
    seq,
    data,
    eventId: randomUUID(),
  })
  const write = { id: 1, group: 1, name: 'write', category: 'write', state: 'started' }
  const data = (call) => ({ kind: 'toolActivity', call })
  const apply = (event, binding = f.pairing.binding) => f.ctx.executions.record(binding, event)
  const old = await start()
  await assert.rejects(
    apply(
      frame(
        old.executionId,
        1,
        data({
          ...write,
          name: 'teloa_material_revise',
          category: 'tools',
          state: 'succeeded',
          savedMaterial: { documentId: randomUUID(), version: 2, digest: '1'.repeat(64) },
        }),
      ),
    ),
    /saved_material_not_negotiated/,
  )
  assert.equal((await peer.receive('command')).reportToolActivity, undefined)
  await assert.rejects(
    apply(frame(old.executionId, 1, data(write))),
    /tool_activity_not_negotiated/,
  )
  await apply(frame(old.executionId, 1, { kind: 'cancelled' }))
  await peer.stop()
  peer = await openPeer(f.endpoint, f.pairing, f.journal.key, {
    versions: [toolActivityProtocolVersion, 4],
  })
  const run = await start(),
    id = run.executionId
  assert.equal((await peer.receive('command')).reportToolActivity, true)
  const history = await f.json('GET', root + '/messages')
  const cursor = history.messages.find((m) => m.id === run.inputMessageId).cursor
  const path = root + '/tool-activity?' + new URLSearchParams({ from: cursor, through: cursor })
  const ready = frame(id, 1, data(write))
  const success = frame(id, 2, data({ ...write, state: 'succeeded' }))
  await peer.stop()
  peer = await openPeer(f.endpoint, f.pairing, f.journal.key, { versions: [4] })
  peer.send(ready)
  const [code, reason] = await peer.closed
  assert.equal(code, 1008)
  assert.equal(reason.toString(), 'tool_activity_not_negotiated')
  assert.deepEqual((await f.json('GET', path)).items, [])
  await peer.stop()
  peer = await openPeer(f.endpoint, f.pairing, f.journal.key, {
    versions: [toolActivityProtocolVersion],
  })
  await assert.rejects(
    apply(ready, { ...f.pairing.binding, environmentId: randomUUID() }),
    /execution_scope_rejected/,
  )
  assert.equal(await apply(success), 0)
  assert.deepEqual((await f.json('GET', path)).items, [])
  assert.equal(await apply(ready), 2)
  assert.equal(await apply(success), 2)
  assert.deepEqual((await f.json('GET', path)).items, [
    { executionId: id, messageId: run.inputMessageId, call: { ...write, state: 'succeeded' } },
  ])
  await assert.rejects(
    apply(frame(id, 3, data({ ...write, name: 'read', category: 'read', state: 'failed' }))),
    /tool_activity_identity_changed/,
  )
  await assert.rejects(
    apply(frame(id, 3, data({ ...write, id: 3, group: 1 }))),
    /invalid_tool_activity_group/,
  )
  await apply(frame(id, 3, data({ ...write, state: 'failed' })))
  assert.equal((await f.json('GET', path)).items[0].call.state, 'unconfirmed')
  for (let index = 2; index <= 65; index++)
    await apply(frame(id, index + 2, data({ ...write, id: index })))
  const first = await f.json('GET', path)
  assert.equal(first.items.length, 64)
  const last = await f.json('GET', path + '&after=' + first.next)
  assert.equal(last.next, null)
  assert.equal(last.items[0].call.id, 65)
  const other = await f.json('POST', '/conversations', {})
  assert.deepEqual((await f.json('GET', path.replace(current.id, other.id))).items, [])
  assert.equal((await f.api('GET', path + '&asEmployee=' + randomUUID())).status, 403)
  assert.equal((await f.api('GET', path, undefined, '')).status, 401)
  await apply(frame(id, 68, { kind: 'completed' }))
  await assert.rejects(apply(frame(id, 69, data({ ...write, id: 66 }))), /event_after_completion/)
})

test('a large private catalog is delivered once as an event file and its detail is withdrawn if the result is contradicted', async (t) => {
  const release = Promise.withResolvers()
  const start = { id: 1, group: 1, name: 'teloa_capabilities', category: 'tools', state: 'started' }
  const snapshot = {
    observedAt: new Date().toISOString(),
    skills: Array.from({ length: 120 }, (_, i) => ({
      name: 'stock-' + i,
      description: '货架公开说明'.repeat(80),
    })),
    connections: [],
  }
  const success = { ...start, state: 'succeeded', capabilities: snapshot }
  assert.ok(Buffer.byteLength(JSON.stringify(success)) > 65536)
  const f = await pairedEnvironments(t, async (turn) => {
    turn.onToolActivity(start)
    turn.onToolActivity(success)
    await release.promise
    turn.onToolActivity({ ...start, state: 'failed' })
    return 'Catalog reconciliation complete.'
  })
  const run = await f.json('POST', f.root + '/messages', {
    requestId: randomUUID(),
    text: 'Inspect the synthetic catalog.',
  })
  const path = `${f.root}/messages/${run.inputMessageId}/executions/${run.executionId}/tool-calls/1/capabilities`
  try {
    await until(
      () => f.api('GET', path),
      (r) => r.status === 200,
      'stored the referenced catalog',
    )
    assert.deepEqual((await f.json('GET', path)).observation, snapshot)
    const { rows } = await f.ctx.database.pool.query(
      "SELECT seq FROM execution_events WHERE execution_id=$1 AND payload->'data'->>'kind'='fileRef'",
      [run.executionId],
    )
    assert.equal(rows.length, 1)
    const frame = {
      type: 'event',
      executionId: run.executionId,
      seq: Number(rows[0].seq) + 1,
      eventId: randomUUID(),
      data: {
        kind: 'toolActivity',
        call: { ...success, capabilities: { ...snapshot, skills: [] } },
      },
    }
    await assert.rejects(
      f.ctx.executions.record(f.personal.pairing.binding, frame, 6),
      /capability_observation_not_negotiated/,
    )
    await assert.rejects(
      f.ctx.executions.record(f.personal.pairing.binding, frame),
      /conflicting_capability_observation/,
    )
    assert.deepEqual((await f.json('GET', path)).observation, snapshot)
    assert.deepEqual((await f.json('GET', f.root + '/files')).items, [])
  } finally {
    release.resolve()
  }
  const finished = await until(
    () => f.json('GET', f.root + '/messages'),
    (v) => v.messages.some((m) => m.id === run.replyMessageId),
    'closing reply',
  )
  const cursor = finished.messages.find((m) => m.id === run.inputMessageId).cursor
  const list = await f.json(
    'GET',
    f.root + '/tool-activity?' + new URLSearchParams({ from: cursor, through: cursor }),
  )
  assert.deepEqual(
    list.items.map((row) => row.call),
    [{ ...start, state: 'unconfirmed', hasCapabilityObservation: false }],
  )
  assert.equal((await f.api('GET', path)).status, 404)
})

test('only the matched successful native call carries its own saved edition', () => {
  const rows = []
  const first = { documentId: randomUUID(), version: 2, digest: 'a'.repeat(64) }
  const second = { documentId: randomUUID(), version: 4, digest: 'b'.repeat(64) }
  const saved = new Map([
    ['native-first', first],
    ['native-second', second],
  ])
  const project = projectToolActivity(
    (row) => rows.push(toolActivity.parse(row)),
    (call) => ({ savedMaterial: saved.get(call) }),
  )
  let seq = 0
  const frame = (type, data) => project({ type, seq: ++seq, data })
  const result = (callId, isError) =>
    frame('tool/result', {
      turn: 1,
      step: 1,
      message: { toolCallId: callId, source: { kind: 'tool', callId }, isError },
    })
  for (const callId of saved.keys())
    frame('tool/call', { turn: 1, step: 1, callId, name: 'teloa_material_revise' })
  result('native-second', false)
  result('native-first', false)
  assert.deepEqual(
    rows.slice(-2).map((r) => [r.id, r.savedMaterial]),
    [
      [2, second],
      [1, first],
    ],
  )
  result('native-first', true)
  assert.equal(rows.at(-1).state, 'unconfirmed')
  assert.equal(rows.at(-1).savedMaterial, undefined)
  const success = rows[2]
  for (const override of [
    { state: 'started' },
    { name: 'read' },
    { parent: 1 },
    { savedMaterial: { ...second, body: 'private' } },
  ]) {
    assert.equal(toolActivity.safeParse({ ...success, ...override }).success, false)
  }
})

test('private Shell pages belong to the same sealed native call and preserve Unicode boundaries', async () => {
  const { readShellHistory, shellTextDigest } =
    await import('../../packages/teloa/node-dsh-adapter/lib/shell-history.js')
  const input = 'x'.repeat(4095) + '📁',
    output = '🧪' + 'y'.repeat(5000)
  const source = {
    sessionId: 'test',
    name: 'bash',
    callSeq: 0,
    resultSeq: 1,
    inputDigest: shellTextDigest(input),
    outputDigest: shellTextDigest(output),
  }
  const header = { id: 'test', cwd: '/example' }
  const call = {
    type: 'tool/call',
    seq: 0,
    data: { name: 'bash', callId: 'original', step: 1, turn: 1, arguments: input },
  }
  const result = {
    type: 'tool/result',
    seq: 1,
    sourceEventSeqs: [0],
    data: {
      step: 1,
      turn: 1,
      message: {
        toolCallId: 'original',
        source: { kind: 'tool', callId: 'original' },
        content: [{ type: 'text', text: output }],
      },
    },
  }
  const snapshot = { header, events: [call, result] }
  const read = (offset, location = source, history = snapshot) =>
    readShellHistory(history, location, header.cwd, offset)
  const first = read(0)
  assert.equal(first.input, input.slice(0, -2))
  const second = read(first.next),
    third = read(second.next)
  assert.equal(third.next, null)
  assert.equal(first.input + second.input + third.input, input)
  assert.equal(first.output + second.output + third.output, output)
  assert.equal(read(4096), null)
  for (const different of [
    { name: 'pwsh' },
    { sessionId: 'another' },
    { outputDigest: shellTextDigest('other') },
    { inputDigest: shellTextDigest('other') },
  ])
    assert.equal(read(0, { ...source, ...different }), null)
  assert.equal(
    read(0, source, { ...snapshot, header: { ...header, parentSession: 'parent' } }),
    null,
  )
  assert.equal(
    read(0, source, { ...snapshot, events: [call, { ...result, sourceEventSeqs: [9] }] }),
    null,
  )
})
