import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { executionTeamSnapshot } from '../../packages/teloa/protocol/lib/index.js'
import {
  chatCapability,
  executionTeamCapability,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { openPeer } from './scripted-node.mjs'

const view = {
  members: [
    { id: 'lead', name: 'lead', status: 'running' },
    { id: 'member-1', name: '样本核对员', status: 'running' },
  ],
  tasks: [
    {
      id: 'task-1',
      subject: '核对样本编号',
      description: '样本材料',
      status: 'in_progress',
      ownerName: '样本核对员',
      ready: false,
      blockedBy: [],
      writeScopes: [],
      writeScopeWarnings: [],
    },
  ],
}

test('large execution checklists arrive by verified file transfer without publishing an attachment', async (t) => {
  const large = {
    ...view,
    tasks: Array.from({ length: 9 }, (_, i) => ({
      ...view.tasks[0],
      id: 'task-' + (i + 1),
      description: '核对样本'.repeat(2000),
    })),
  }
  const f = await pairedEnvironments(
    t,
    async (turn) => {
      turn.onExecutionTeam(large)
      return '清单已保存。'
    },
    undefined,
    undefined,
    { reportsExecutionTeam: true },
  )
  const run = await f.json('POST', f.root + '/messages', {
    requestId: randomUUID(),
    text: '查看完整分工',
  })
  const path = f.root + '/executions/' + run.executionId + '/team'
  const result = await until(
    () => f.json('GET', path),
    (v) => v.view?.tasks.length === 9,
    'complete scoped file-backed checklist',
  )
  assert.deepEqual(result.view, large)
  const stored = await f.ctx.database.pool.query(
    "SELECT payload FROM execution_events WHERE execution_id=$1 AND payload->'data'->>'kind'='fileRef'",
    [run.executionId],
  )
  assert.equal(stored.rowCount, 1)
  assert.deepEqual((await f.json('GET', f.root + '/files')).items, [])
})

test('a checklist requires a previously negotiated execution, ordered events and the paired environment', async (t) => {
  const f = await protocolFixture(t)
  let peer = await openPeer(f.endpoint, f.pairing, f.journal.key)
  f.closePeers(() => peer.stop())
  const conversation = await f.json('POST', '/conversations', {})
  const root = '/conversations/' + conversation.id
  const start = () =>
    f.json('POST', root + '/messages', { requestId: randomUUID(), text: '查看本轮' })
  const without = await start()
  const old = await peer.receive('command')
  assert.equal(old.reportExecutionTeam, undefined)
  const event = (executionId, seq, data) => ({
    type: 'event',
    eventId: randomUUID(),
    executionId,
    seq,
    data,
  })
  const record = (frame, binding = f.pairing.binding) => f.ctx.executions.record(binding, frame)
  await assert.rejects(
    record(event(without.executionId, 1, { kind: 'executionTeam', view })),
    /execution_team_not_negotiated/,
  )
  await record(event(without.executionId, 1, { kind: 'cancelled' }))
  await peer.stop()
  peer = await openPeer(f.endpoint, f.pairing, f.journal.key, {
    capabilities: [chatCapability, executionTeamCapability],
  })
  const run = await start()
  assert.equal((await peer.receive('command')).reportExecutionTeam, true)
  const receipt = () => f.json('GET', root + '/executions/' + run.executionId + '/team')
  const update = event(run.executionId, 2, { kind: 'executionTeam', view })
  await assert.rejects(
    record(update, { ...f.pairing.binding, environmentId: randomUUID() }),
    /execution_scope_rejected/,
  )
  assert.equal(await record(update), 0)
  assert.equal((await receipt()).view, null)
  assert.equal(await record(event(run.executionId, 1, { kind: 'started' })), 2)
  assert.equal(await record(update), 2)
  assert.deepEqual((await receipt()).view, view)
  assert.equal(await record(event(run.executionId, 3, { kind: 'completed' })), 3)
  await assert.rejects(
    record(event(run.executionId, 4, { kind: 'executionTeam', view })),
    /event_after_completion/,
  )
  assert.equal(
    executionTeamSnapshot.safeParse({
      ...view,
      members: [{ ...view.members[1], detailId: 'native-child' }],
    }).success,
    false,
  )
  assert.equal(
    executionTeamSnapshot.safeParse({ ...view, tasks: [{ ...view.tasks[0], prompt: 'private' }] })
      .success,
    false,
  )
})
