import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { DailyMemorySchedules } from '../../packages/teloa/platform/lib/domains/auxiliary/index.js'
import { readBalance } from '../../packages/teloa/platform/lib/domains/work-quotas/metering.js'
import { unlimitedResources } from '../../packages/teloa/protocol/lib/index.js'
import { configurePlatformModel, textProvider } from './auxiliary-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'Temporal starts one private memory review in the chosen local minute; withdrawing a chat while the model answers prevents publication',
  { timeout: 185000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const path = '/api/memory-extractions/daily',
      notes = '/api/memories/private/self'
    const chat = async () =>
      (await f.json('POST', '/conversations', { requestId: randomUUID() })).id
    const keep = await chat(),
      remove = await chat(),
      outside = await chat()
    const scope = (
      await f.ctx.database.pool.query(
        'SELECT workspace_id AS workspace FROM conversations WHERE id=$1',
        [keep],
      )
    ).rows[0].workspace
    const permitting = Promise.withResolvers(),
      observed = []
    const provider = await textProvider(t, async (req) => {
      if (!req.body.messages[0].content.startsWith('Extract one')) return { text: '合成标题' }
      const sources = JSON.parse(req.body.messages[1].content)
      observed.push(sources)
      if (sources.some((s) => s.text.includes('REMOVE-EXAMPLE'))) await permitting.promise
      return {
        text: JSON.stringify({
          title: '核对过的合成记忆',
          body: '本人的样本编号是 KEEP-EXAMPLE。',
        }),
      }
    })
    const clock = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      const next = new Date(Date.now() + 80000).toISOString().slice(11, 16)
      const choose = (revision, ids, enabled = true) =>
        f.json('PUT', path, {
          requestId: randomUUID(),
          expectedRevision: revision,
          localTime: next,
          timezone: 'UTC',
          enabled,
          conversationIds: ids,
        })
      await choose(0, [keep, remove])
      const { r: kept } = await f.send(keep, 'KEEP-EXAMPLE，公开测试编号。')
      const permission = await f.json('POST', '/api/tool-grants', {
        tool: 'synthetic-review',
        action: 'register',
        target: 'fixture',
        account: 'owner',
        environmentId: f.pairing.binding.environmentId,
      })
      await f.json('POST', '/conversations/' + keep + '/work', {
        requestId: randomUUID(),
        title: 'OPERATION-ONLY-EXAMPLE',
        parameters: { value: 1 },
        grantId: permission.id,
      })
      assert.ok((await f.json('GET', path)).conversations.some((item) => item.id === keep))
      await f.send(remove, 'REMOVE-EXAMPLE，等候取消的选择。')
      await f.send(outside, 'OUTSIDE-EXAMPLE，未选择。')
      await configurePlatformModel(f.json, provider.url)
      await until(
        async () =>
          observed.some((sources) => sources.some((s) => s.text.includes('REMOVE-EXAMPLE'))),
        Boolean,
        'the scheduled call reached the synthetic provider',
        105000,
      )
      await choose(1, [keep])
      permitting.resolve()
      const jobs = () =>
        f.ctx.database.pool
          .query(
            "SELECT id,status,reason,subject FROM auxiliary_jobs WHERE purpose='memory' AND subject->>'trigger'='daily' ORDER BY id",
          )
          .then((r) => r.rows)
      const ended = await until(
        jobs,
        (rows) =>
          rows.length === 2 && rows.every((j) => ['completed', 'failed'].includes(j.status)),
        'both daily extraction results',
      )
      assert.equal(
        ended.find((j) => j.subject.sources[0].conversationId === remove).reason,
        'daily_memory_consent_changed',
      )
      assert.equal(
        ended.find((j) => j.subject.sources[0].conversationId === keep).status,
        'completed',
      )
      const written = (await f.json('GET', notes)).items
      assert.doesNotMatch(JSON.stringify(observed), /OPERATION-ONLY-EXAMPLE/)
      assert.equal(written.length, 1)
      assert.ok(
        written[0].evidence.flat().every((s) => s.kind === 'message' && s.conversationId === keep),
      )
      assert.ok(written[0].evidence.flat().some((s) => s.messageId === kept.inputMessageId))
      assert.equal(observed.length, 2)
      assert.doesNotMatch(JSON.stringify(observed), /OUTSIDE-EXAMPLE/)
      const { rows: receipts } = await f.ctx.database.pool.query(
        "SELECT a.conversation_id,a.reservation,a.usage FROM auxiliary_attempts a JOIN auxiliary_jobs j ON j.id=a.job_id WHERE j.subject->>'trigger'='daily'",
      )
      assert.deepEqual(receipts.map((r) => r.conversation_id).sort(), [keep, remove].sort())
      assert.ok(receipts.every((r) => r.reservation && r.usage.input > 0 && r.usage.output > 0))
      const balance = await f.ctx.database.transaction((c) =>
        readBalance(c, { workspace: scope }, null),
      )
      assert.equal(
        balance.tokens,
        receipts.reduce((sum, r) => sum + r.usage.input + r.usage.output, 0),
      )
      const tick = (
        await f.ctx.database.pool.query(
          'SELECT workflow_id,run_id,scheduled_at FROM daily_memory_ticks WHERE workspace_id=$1',
          [scope],
        )
      ).rows[0]
      assert.equal(tick.scheduled_at.toISOString().slice(11, 16), next)
      const history = await until(
        () =>
          clock.temporal([
            'workflow',
            'show',
            '--workflow-id',
            tick.workflow_id,
            '--run-id',
            tick.run_id,
          ]),
        (h) => h.events.at(-1).eventType === 'EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED',
        'finished daily clock history',
      )
      assert.equal(
        history.events[0].workflowExecutionStartedEventAttributes.workflowType.name,
        'dailyPrivateMemory',
      )
      if (process.env.TELOA_MEMORY_HISTORY)
        await writeFile(
          process.env.TELOA_MEMORY_HISTORY,
          JSON.stringify(history, (key, value) =>
            key === 'identity' ? 'teloa-verification-worker' : value,
          ) + '\n',
          { mode: 0o600 },
        )
      const schedules = new DailyMemorySchedules(f.ctx.database)
      await schedules.fire(
        scope,
        2,
        'memory-' + scope + '-workflow-repeated',
        randomUUID(),
        new Date().toISOString(),
      )
      assert.equal(
        (await f.ctx.database.pool.query('SELECT count(*)::int AS n FROM daily_memory_ticks'))
          .rows[0].n,
        1,
      )
      await choose(2, [], false)
      await until(
        async () =>
          (await f.ctx.database.pool.query('SELECT applied_revision FROM daily_memory_settings'))
            .rows[0].applied_revision,
        (v) => v === 3,
        'Worker applied the pause',
      )
      const schedule = await clock.temporal([
        'schedule',
        'describe',
        '--schedule-id',
        'memory-' + scope,
      ])
      assert.equal((schedule.schedule ?? schedule).state.paused, true)
      assert.deepEqual(
        (await f.json('GET', notes)).items.map((note) => note.id),
        written.map((note) => note.id),
      )
      assert.equal((await jobs()).length, 2)
    } finally {
      permitting.resolve()
      await clock.close()
    }
  },
)

test(
  'queued daily work rechecks the original grant and the owner budget before issuing a model request',
  { timeout: 65000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const chat = (await f.json('POST', '/conversations', { requestId: randomUUID() })).id
    const path = '/api/memory-extractions/daily'
    const choose = (revision, enabled) =>
      f.json('PUT', path, {
        requestId: randomUUID(),
        expectedRevision: revision,
        enabled,
        conversationIds: [chat],
        localTime: '23:00',
        timezone: 'UTC',
      })
    const caller = (
      await f.ctx.database.pool.query(
        'SELECT owner_id,workspace_id FROM conversations WHERE id=$1',
        [chat],
      )
    ).rows[0]
    const owner = { userId: caller.owner_id, workspace: { id: caller.workspace_id } }
    await choose(0, true)
    const previous = await f.send(chat, '用于测试排队中授权的合成话语。')
    let sent = 0
    const provider = await textProvider(t, async (req) => {
      if (req.body.messages[0].content.startsWith('Extract one')) sent++
      return { text: 'null' }
    })
    await configurePlatformModel(f.json, provider.url)
    async function queue(messageId) {
      return f.ctx.database.transaction(async (c) => {
        const {
          rows: [{ grant }],
        } = await c.query(
          'SELECT grant_id AS grant FROM daily_memory_choices WHERE conversation_id=$1',
          [chat],
        )
        const job = await f.ctx.auxiliaryModels.submit(
          c,
          owner,
          'memory',
          {
            scope: { kind: 'private' },
            contributorId: null,
            trigger: 'daily',
            grantId: grant,
            sources: [{ kind: 'message', conversationId: chat, messageId }],
          },
          randomUUID(),
        )
        await c.query(
          "UPDATE auxiliary_jobs SET due_at=clock_timestamp()+interval '1 day' WHERE id=$1",
          [job.id],
        )
        return job.id
      })
    }
    async function due(id, expectedStatus) {
      await f.ctx.database.pool.query(
        'UPDATE auxiliary_jobs SET due_at=clock_timestamp() WHERE id=$1',
        [id],
      )
      return until(
        async () =>
          (
            await f.ctx.database.pool.query(
              'SELECT status,reason,attempts FROM auxiliary_jobs WHERE id=$1',
              [id],
            )
          ).rows[0],
        (row) => row.status === expectedStatus,
        'unissued daily result',
      )
    }
    const revoked = await queue(previous.r.inputMessageId)
    await choose(1, false)
    await choose(2, true)
    assert.deepEqual(await due(revoked, 'failed'), {
      status: 'failed',
      reason: 'daily_memory_consent_changed',
      attempts: 0,
    })
    const current = await f.send(chat, '新授权下的合成话语。')
    const limited = await queue(current.r.inputMessageId)
    const capacity = await f.json('GET', '/api/work-capacity')
    await f.json('PUT', '/api/work-capacity', {
      expectedVersion: capacity.version,
      totalRounds: capacity.totalRounds,
      concurrent: capacity.concurrent,
      perNode: capacity.perNode,
      queueLimit: capacity.queueLimit,
      resources: { ...unlimitedResources, maxTokens: 0 },
    })
    assert.deepEqual(await due(limited, 'waiting'), {
      status: 'waiting',
      reason: 'model_quota_workspace_tokens',
      attempts: 0,
    })
    assert.equal(sent, 0)
    assert.deepEqual((await f.json('GET', '/api/memories/private/self')).items, [])
    await f.json('PUT', '/api/work-capacity', {
      expectedVersion: capacity.version + 1,
      totalRounds: capacity.totalRounds,
      concurrent: capacity.concurrent,
      perNode: capacity.perNode,
      queueLimit: capacity.queueLimit,
      resources: unlimitedResources,
    })
    const resumed = await until(
      async () =>
        (
          await f.ctx.database.pool.query(
            'SELECT status,attempts FROM auxiliary_jobs WHERE id=$1',
            [limited],
          )
        ).rows[0],
      (row) => row.status === 'completed',
      'original daily request resumed after budget change',
    )
    assert.equal(resumed.attempts, 1)
    assert.equal(sent, 1)
  },
)
