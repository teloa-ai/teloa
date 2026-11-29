import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, rename, writeFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'

test('pairing and revoking an offline Node each leave one durable update for open workbenches', async (t) => {
  const { ctx, api, json, journal } = await protocolFixture(t, { pairAssistant: false })
  const { workspace } = await json('GET', '/api/session')
  const changes = async () =>
    (
      await ctx.database.pool.query(
        "SELECT change FROM workbench_changes WHERE workspace_id=$1 AND change->>'kind'='nodeAvailabilityChanged' ORDER BY revision",
        [workspace.id],
      )
    ).rows.map((row) => row.change)
  const before = await changes()
  const { subscriptionId, cursor } = await json('POST', '/workbench/subscriptions', {
    conversations: [],
  })
  const notice = { kind: 'nodeAvailabilityChanged' }
  const key = { nodeKey: publicIdentity(journal.key) }
  const pair = await json('POST', '/api/nodes', key)
  const path = '/api/nodes/' + pair.binding.nodeId
  assert.equal(ctx.nodes.online(pair.binding.nodeId), false)
  assert.deepEqual(await json('POST', '/api/nodes', key), pair)
  assert.deepEqual(await changes(), [...before, notice])
  const revoke = () => json('DELETE', path)
  assert.deepEqual(await Promise.all([revoke(), revoke()]), [{ revoked: true }, { revoked: true }])
  assert.equal((await api('DELETE', '/api/nodes/' + randomUUID())).status, 404)
  assert.deepEqual(await changes(), [...before, notice, notice])
  const response = await api(
    'GET',
    '/workbench/events?' + new URLSearchParams({ subscription: subscriptionId, cursor }),
  )
  assert.equal(response.status, 200)
  const replay = Readable.fromWeb(response.body, { signal: AbortSignal.timeout(10000) })
  const lines = createInterface({ input: replay })
  const received = []
  try {
    for await (const line of lines) {
      if (!line.startsWith('data: ')) continue
      const entry = JSON.parse(line.slice(6))
      if (entry.type === 'change') received.push(entry.change)
      if (received.length === 2) break
    }
  } finally {
    lines.close()
    replay.destroy()
  }
  assert.deepEqual(received, [notice, notice])
})

test(
  'assistant selections bind accepted runs to the actual Node and directory, survive retries and never retarget when unavailable',
  { timeout: 90000 },
  async (t) => {
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers()
    const { api, json, root, turns, personal, container } = await pairedEnvironments(
      t,
      async (turn) => {
        if (turn.text.includes('slow request')) {
          entered.resolve()
          await release.promise
        }
      },
    )
    const path = root + '/context',
      messages = root + '/messages'
    const save = (expectedRevision, change) => ({
      requestId: randomUUID(),
      expectedRevision,
      change,
    })
    const directory = (env, path) => ({ kind: 'directory', environmentId: env.id, path })
    const choose = (env) => ({ kind: 'environment', environmentId: env.id })
    const start = (contextRevision, text) => ({ requestId: randomUUID(), contextRevision, text })
    const history = () => json('GET', messages)
    const reply = (id, body) =>
      until(
        history,
        (r) =>
          r.messages.some((m) => m.executionId === id && m.role === 'assistant' && m.body === body),
        body,
      )
    const failed = (promise, status, reason) =>
      promise.then(async (r) => {
        assert.equal(r.status, status)
        assert.equal((await r.json()).error, reason)
      })
    const initial = await json('GET', path)
    assert.equal(initial.fixed, false)
    assert.equal(initial.environmentId, personal.id)
    assert.equal(initial.directory, personal.directory)
    const { shells, ...profile } = initial.environments[0].profile
    assert.deepEqual(profile, {
      kind: 'computer',
      name: 'personal',
      account: userInfo().username,
      directory: personal.directory,
      platformHost: true,
    })
    assert.ok(shells.length > 0 && shells.length <= 16)
    assert.equal(new Set(shells).size, shells.length)
    for (const shell of shells) {
      assert.ok(isAbsolute(shell))
      await access(shell, constants.X_OK)
    }
    const browse = '/api/environments/' + personal.id + '/directories'
    assert.equal((await api('GET', browse, undefined, '')).status, 401)
    await failed(
      api('GET', '/api/environments/' + randomUUID() + '/directories'),
      404,
      'environment_unavailable',
    )
    for (let i = 0; i < 37; i++)
      await writeFile(join(personal.directory, 'sample-' + String(i).padStart(2, '0')), '')
    const first = await json('GET', browse),
      next = await json('GET', browse + '?after=' + encodeURIComponent(first.next))
    assert.equal(first.entries.length, 32)
    assert.equal(next.next, null)
    assert.equal(new Set([...first.entries, ...next.entries].map((e) => e.path)).size, 39)
    await failed(
      api('POST', path, save(0, directory(personal, join(personal.directory, 'missing')))),
      409,
      'directory_unavailable',
    )
    const dirRequest = save(0, directory(personal, personal.project))
    assert.deepEqual(await json('POST', path, dirRequest), { revision: 1 })
    const team = await recordTeam(json, 'Selected team')
    const context = save(1, { kind: 'team', teamId: team.id })
    assert.deepEqual(await json('POST', path, context), { revision: 2 })
    const firstTurn = start(2, 'slow request'),
      run = await json('POST', messages, firstTurn)
    try {
      await entered.promise
      assert.deepEqual(run.place, {
        directory: personal.project,
        team: { id: team.id, name: team.name },
      })
      await json('POST', path, save(2, choose(container)))
      assert.equal((await json('GET', path)).directory, container.directory)
      await failed(api('POST', messages, start(2, 'stale draft')), 409, 'context_revision_changed')
      await failed(api('POST', path, save(2, choose(personal))), 409, 'context_revision_changed')
      assert.equal((await json('POST', messages, firstTurn)).executionId, run.executionId)
    } finally {
      release.resolve()
    }
    await reply(run.executionId, 'personal project')
    await json('POST', path, save(3, directory(container, container.project)))
    const second = await json('POST', messages, start(4, 'other target'))
    await reply(second.executionId, 'container project')
    assert.equal(turns[1].prior, undefined)
    assert.match(turns[1].text, /personal project/)
    assert.match(turns[1].text, /slow request/)
    assert.match(turns[1].text, /Selected team/)
    await json('POST', path, save(4, choose(personal)))
    assert.equal((await json('GET', path)).directory, personal.project)
    const third = await json('POST', messages, start(5, 'continue back home'))
    await reply(third.executionId, 'personal project')
    assert.equal(turns[2].prior, undefined)
    assert.match(turns[2].text, /container project/)
    assert.ok(!turns[2].text.includes(turns[1].native))
    await rename(personal.project, personal.project + '-moved')
    assert.deepEqual(await json('POST', path, dirRequest), { revision: 1 })
    await failed(
      api('POST', path, { ...dirRequest, change: directory(personal, null) }),
      409,
      'context_request_changed',
    )
    const missing = await json('POST', messages, start(5, 'directory moved'))
    const errored = await until(
      history,
      (r) => r.latestExecution?.id === missing.executionId && r.latestExecution?.state === 'failed',
      'removed working directory',
    )
    assert.equal(errored.latestExecution.reason, 'directory_unavailable')
    assert.equal(turns.length, 3)
    await personal.stop()
    await until(
      () => json('GET', path),
      (r) => !r.environments.find((e) => e.id === personal.id)?.online,
      'offline environment',
    )
    assert.equal((await json('GET', path)).environmentId, personal.id)
    assert.deepEqual(await json('POST', path, context), { revision: 2 })
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    const revoked = await json('GET', path)
    assert.equal(revoked.environmentId, personal.id)
    assert.equal(revoked.environments.find((e) => e.id === personal.id).available, false)
    assert.equal((await api('POST', messages, start(5, 'revoked'))).status, 409)
    assert.equal((await json('POST', messages, firstTurn)).executionId, run.executionId)
    assert.equal((await history()).messages.filter((m) => m.role === 'assistant').length, 3)
  },
)

test(
  'employee conversations stay on their team target and assistant cannot select a team Node',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, api, endpoint, root, personal } = await pairedEnvironments(t)
    const team = await recordTeam(json, 'Employee team'),
      { peer, pairing } = await activateTeamEmployee(json, team, endpoint)
    try {
      const { task } = await sourceReport(ctx, json, team)
      const {
        rows: [stored],
      } = await ctx.database.pool.query('SELECT conversation_id FROM work_tasks WHERE id=$1', [
        task.taskId,
      ])
      assert.equal(
        (await api('GET', '/conversations/' + stored.conversation_id + '/context')).status,
        404,
      )
      const dialogue = await json(
        'POST',
        '/api/teams/' + team.id + '/employees/' + team.employees[0].id + '/dialogues',
        { requestId: randomUUID(), mode: 'recent' },
      )
      const employee = '/conversations/' + dialogue.id
      const fixed = await json('GET', employee + '/context')
      assert.equal(fixed.fixed, true)
      assert.equal(fixed.teamId, team.id)
      assert.equal(fixed.environmentId, pairing.binding.environmentId)
      assert.deepEqual(
        fixed.environments.map((e) => e.id),
        [pairing.binding.environmentId],
      )
      assert.equal(
        (
          await api('POST', employee + '/context', {
            requestId: randomUUID(),
            expectedRevision: 0,
            change: { kind: 'environment', environmentId: personal.id },
          })
        ).status,
        409,
      )
      assert.equal(
        (
          await api('POST', employee + '/messages', {
            requestId: randomUUID(),
            text: 'must stay with employee',
            environmentId: personal.id,
          })
        ).status,
        409,
      )
      assert.ok(
        !(await json('GET', root + '/context')).environments.some(
          (e) => e.id === pairing.binding.environmentId,
        ),
      )
      assert.equal(
        (
          await api('POST', root + '/context', {
            requestId: randomUUID(),
            expectedRevision: 0,
            change: { kind: 'environment', environmentId: pairing.binding.environmentId },
          })
        ).status,
        404,
      )
    } finally {
      await peer.stop()
    }
  },
)

test(
  'two simultaneous edits cannot claim the same revision; an approved action keeps its original Node and team',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, api, root, personal, container } = await pairedEnvironments(t)
    const team = await recordTeam(json, '审批团队'),
      path = root + '/context'
    const update = (revision, change) => ({
      requestId: randomUUID(),
      expectedRevision: revision,
      change,
    })
    const race = await Promise.all([
      api('POST', path, update(0, { kind: 'team', teamId: team.id })),
      api(
        'POST',
        path,
        update(0, { kind: 'directory', environmentId: personal.id, path: personal.project }),
      ),
    ])
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409])
    await json('POST', path, update(1, { kind: 'team', teamId: team.id }))
    const grant = await json('POST', '/api/tool-grants', {
      tool: 'synthetic-review',
      action: 'register',
      target: 'fixture',
      account: 'owner',
      environmentId: personal.id,
    })
    const submit = {
      requestId: randomUUID(),
      contextRevision: 2,
      title: '核对原目标',
      parameters: { value: 1 },
      grantId: grant.id,
    }
    const before = await json('POST', root + '/work', submit)
    assert.ok(
      (await json('GET', root + '/work')).work.some(
        (entry) => entry.approvalId === before.approvalId,
      ),
    )
    assert.ok(
      (await json('GET', root + '/messages')).messages.some(
        (message) => message.executionId === before.executionId,
      ),
    )
    await json('POST', path, update(2, { kind: 'environment', environmentId: container.id }))
    await json('POST', path, update(3, { kind: 'team', teamId: null }))
    const retried = await json('POST', root + '/work', submit)
    assert.equal(retried.operationId, before.operationId)
    assert.equal(retried.environmentId, personal.id)
    assert.equal(
      (
        await api('POST', root + '/work', {
          ...submit,
          requestId: randomUUID(),
          contextRevision: 4,
        })
      ).status,
      403,
    )
    const approved = await json('POST', '/api/approvals/' + before.approvalId + '/decisions', {
      decision: 'approved',
      digest: before.digest,
    })
    assert.equal(approved.environmentId, personal.id)
    const {
      rows: [task],
    } = await ctx.database.pool.query('SELECT team_id FROM work_tasks WHERE id=$1', [before.taskId])
    assert.equal(task.team_id, team.id)
  },
)

test(
  'a replacement native session receives visible chat history across Nodes without reviving withdrawn private information',
  { timeout: 90000 },
  async (t) => {
    const { json, root, conversation, personal, container, turns } = await pairedEnvironments(
      t,
      (turn) =>
        turn.text === 'conversation source private-sample-718'
          ? 'earlier model echo of private-sample-718'
          : undefined,
    )
    const send = async (text, revision) => {
      const run = await json('POST', root + '/messages', {
        requestId: randomUUID(),
        text,
        contextRevision: revision,
      })
      return until(
        () => json('GET', root + '/messages'),
        (r) => r.latestExecution?.id === run.executionId && r.latestExecution.state === 'completed',
        text,
      )
    }
    const switchTo = (expectedRevision, e) =>
      json('POST', root + '/context', {
        requestId: randomUUID(),
        expectedRevision,
        change: { kind: 'environment', environmentId: e.id },
      })
    const first = await send('conversation source private-sample-718', 0)
    const source = {
      kind: 'message',
      conversationId: conversation.id,
      messageId: first.messages[0].id,
    }
    const mem = await json('POST', '/api/memories/private/self', {
      requestId: randomUUID(),
      title: '专属说明',
      body: 'memory-sample-718',
      evidence: [[source]],
    })
    await send('consult currently visible memory', 0)
    await switchTo(0, container)
    await send('continue away', 1)
    assert.match(turns[2].text, /memory-sample-718/)
    assert.match(turns[2].text, /conversation source private-sample-718/)
    assert.match(turns[2].text, /earlier model echo of private-sample-718/)
    await json('POST', '/api/memories/private/self/' + mem.id + '/changes', {
      requestId: randomUUID(),
      expectedVersion: 1,
      action: 'withdraw',
    })
    await switchTo(1, personal)
    const visible = await send('continue at home', 2)
    assert.equal(turns[3].prior, undefined)
    assert.doesNotMatch(
      turns[3].text,
      /private-sample-718|memory-sample-718|consult currently visible memory/,
    )
    assert.ok(visible.messages.some((m) => m.body.includes('private-sample-718')))
  },
)
