import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { firefox } from 'playwright'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { PlanSchedules } from '../../packages/teloa/platform/lib/domains/plan-schedules/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

function schedulePackage(expression, { source = 'calendar-fixture', maxAgeSeconds } = {}) {
  const version = '1.0.0'
  const resource = (kind, key, title, definition, dependencies = []) => ({
    source,
    version,
    kind,
    key,
    title,
    description: title,
    definition,
    dependencies,
  })
  const employee = resource('employee-template', 'editor', '编辑', {
    duties: 'Write a synthetic digest',
    scope: 'This team',
    needsModel: true,
  })
  const template = resource('task-template', 'digest', '当期简报', {
    objective: 'Prepare the scheduled edition',
    steps: ['Identify the scheduled time'],
    deliverables: ['A short digest'],
  })
  const depends = (name, r) => ({
    name,
    required: true,
    resource: { kind: r.kind, key: r.key, version, source },
  })
  const plan = resource(
    'plan',
    'daily',
    '定时简报',
    {
      trigger: 'schedule',
      schedule: expression,
      filters: [],
      employee: 'editor',
      template: 'digest',
      ...(maxAgeSeconds ? { maxAgeSeconds } : {}),
    },
    [depends('editor', employee), depends('digest', template)],
  )
  return {
    kind: 'file',
    document: JSON.stringify({
      format: 'teloa.team/v1',
      source,
      version,
      key: 'newsroom',
      title: '编辑团队',
      description: 'Synthetic recurring work with no external sources',
      resources: [employee, template, plan],
    }),
  }
}

test(
  'a real Temporal Schedule dispatches a zero-source team through its Node, pins the edition and survives pause and Worker restart',
  { timeout: 150000 },
  async (t) => {
    const { ctx, base, api, json, dir, endpoint, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const clock = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const journal = new NodeJournal(join(dir, 'scheduled-node.sqlite'))
    let node, connection, browser
    closePeers(async () => {
      try {
        await browser?.close()
        await node?.stop()
        await connection
      } finally {
        journal.close()
        await clock.close()
      }
    })
    const team = await recordTeam(json, '定时工作组', schedulePackage('@every 2s')),
      employee = team.employees[0]
    const plan = team.resources.find((r) => r.resource.kind === 'plan'),
      root = '/api/teams/' + team.id
    const setting = root + '/resources/' + plan.id + '/enabled',
      activity = root + '/plans/' + plan.id + '/occurrences'
    const pairing = await json('POST', '/api/nodes', {
      teamId: team.id,
      nodeKey: publicIdentity(journal.key),
    })
    const calls = []
    node = new TeloaNode(journal, pairing, async (turn) => {
      const context = JSON.parse(turn.text.split('\nWork context: ')[1])
      calls.push(context.source.basis)
      assert.deepEqual(context.availableActions, [])
      assert.deepEqual(context.evidence, [])
      assert.equal(context.source.basis.planId, plan.id)
      assert.equal(context.source.occurrence.id, context.source.basis.occurrenceId)
      turn.onUsage({ input: 13, output: 7 })
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '当期简报',
          body: context.source.occurrence.localTime,
          basis: context.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    const online = Promise.withResolvers()
    connection = node.connect(endpoint, online.resolve)
    await online.promise
    for (const [kind, settings] of [
      ['account', { principal: 'editor', secret: { mode: 'none' } }],
      ['model', { provider: 'dsh-default', model: 'default', secret: { mode: 'none' } }],
    ]) {
      const account = await json('POST', '/api/accounts', {
        teamId: team.id,
        kind,
        name: kind,
        settings,
      })
      await json('PUT', root + '/resources/' + employee.resourceId + '/bindings', {
        type: kind,
        reference: account.id,
      })
    }
    await json('PUT', root + '/resources/' + employee.resourceId + '/enabled', { enabled: true })
    assert.deepEqual((await json('GET', activity)).items, [])
    assert.equal(
      (await api('PUT', setting, { enabled: true, timezone: 'No/Such_Timezone' })).status,
      422,
    )
    assert.equal((await json('GET', '/api/work/plans/' + plan.id)).state, 'paused')
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', timezoneId: 'America/New_York' })
    const sign = await page.request.post(base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.equal(sign.status(), 200)
    await page.goto(base + '/#plans?team=' + team.id + '&item=' + plan.id)
    await page.getByLabel('时区', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('时区', { exact: true }).inputValue(), 'America/New_York')
    await page.getByRole('button', { name: '恢复', exact: false }).first().click()
    await page.close()
    const list = () => json('GET', root + '/assignments')
    const first = (
      await until(list, (v) => v.tasks[0]?.state === 'awaiting-review', 'scheduled employee report')
    ).tasks[0]
    assert.equal(first.factId, null)
    assert.equal(first.recordId, null)
    assert.equal(first.occurrence.timezone, 'America/New_York')
    const reportRoot = root + '/assignments/' + first.taskId + '/delivery'
    const v1 = await json('GET', reportRoot + '/versions/1')
    assert.deepEqual(v1.report.basis, { planId: plan.id, occurrenceId: first.occurrence.id })
    assert.equal(v1.report.body, first.occurrence.localTime)
    const busy = await until(
      () => json('GET', activity),
      (v) =>
        v.items.some((o) => o.reason === 'coalesced') && v.items.some((o) => o.state === 'queued'),
      'one pending edition',
    )
    assert.equal(busy.items.filter((o) => o.state === 'queued').length, 1)
    assert.equal((await list()).tasks.length, 1)
    const { workflow_id, run_id } = (
      await ctx.database.pool.query(
        'SELECT workflow_id,run_id FROM work_plan_occurrences WHERE id=$1',
        [first.occurrence.id],
      )
    ).rows[0]
    const history = await clock.temporal([
      'workflow',
      'show',
      '--workflow-id',
      workflow_id,
      '--run-id',
      run_id,
    ])
    assert.equal(history.events.at(-1).eventType, 'EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED')
    if (process.env.TELOA_PLAN_HISTORY)
      await writeFile(
        process.env.TELOA_PLAN_HISTORY,
        JSON.stringify(history, (key, value) =>
          key === 'identity' ? 'teloa-verification-worker' : value,
        ) + '\n',
        { mode: 0o600 },
      )
    await json('PUT', setting, { enabled: false })
    await clock.stopWorker()
    clock.startWorker()
    await json('POST', reportRoot + '/commands', {
      action: 'review',
      decision: 'accept',
      reason: 'Verified the edition',
      version: 1,
      reportId: v1.id,
      requestId: randomUUID(),
    })
    await until(
      () => json('GET', activity),
      (v) => v.applied,
      'persisted pause published',
    )
    await delay(2400)
    assert.equal((await list()).tasks.length, 1)
    assert.equal((await json('GET', reportRoot + '/versions/1')).status, 'accepted')
    await json('PUT', setting, { enabled: false, timezone: 'Asia/Tokyo' })
    await json('PUT', setting, { enabled: true, initialTimezone: 'UTC' })
    const next = (
      await until(
        list,
        (v) => v.tasks.length === 2 && v.tasks[0].state === 'awaiting-review',
        'new scheduled edition',
      )
    ).tasks[0]
    await json('PUT', setting, { enabled: false })
    assert.equal(next.previousTaskId, first.taskId)
    assert.equal(next.round, 2)
    assert.equal(next.occurrence.timezone, 'Asia/Tokyo')
    assert.notEqual(next.occurrence.id, first.occurrence.id)
    assert.equal(
      (await json('GET', '/api/work/tasks/' + first.taskId)).occurrence.timezone,
      'America/New_York',
    )
    assert.equal(
      (await ctx.database.pool.query('SELECT count(*)::int AS n FROM business_source_facts'))
        .rows[0].n,
      0,
    )
    assert.equal(
      (await ctx.database.pool.query('SELECT count(*)::int AS n FROM work_operations')).rows[0].n,
      0,
    )
    assert.deepEqual(calls, [
      v1.report.basis,
      { planId: plan.id, occurrenceId: next.occurrence.id },
    ])
  },
)

test('delivery retries and both UTC instants of a repeated local hour create one occurrence; another team cannot claim its report', async (t) => {
  const { ctx, endpoint, json, api, closePeers } = await protocolFixture(t)
  const team = await recordTeam(json, '日历边界', schedulePackage('30 1 * * *'))
  const other = await recordTeam(json, '另一个团队', schedulePackage('30 1 * * *'))
  const { peer } = await activateTeamEmployee(json, team, endpoint)
  closePeers(() => peer.stop())
  const plan = team.resources.find((r) => r.resource.kind === 'plan'),
    root = '/api/teams/' + team.id,
    setting = root + '/resources/' + plan.id + '/enabled'
  await json('PUT', setting, { enabled: true, timezone: 'America/New_York' })
  await ctx.database.pool.query(
    "UPDATE work_plan_schedules SET effective_at='2025-01-01T00:00Z' WHERE plan_id=$1",
    [plan.id],
  )
  const schedules = new PlanSchedules(ctx.database),
    first = '2025-11-02T05:30:00Z',
    second = '2025-11-02T06:30:00Z',
    runA = randomUUID(),
    runB = randomUUID()
  await Promise.all([
    schedules.fire(plan.id, 1, 'first', runA, first, second),
    schedules.fire(plan.id, 1, 'second', runB, second, second),
    schedules.fire(plan.id, 1, 'first', runA, first, second),
  ])
  const {
    tasks: [task],
  } = await until(
    () => json('GET', root + '/assignments'),
    (v) => v.tasks.length === 1,
    'repeated wall time',
  )
  assert.equal(task.occurrence.localTime, '2025-11-02T01:30:00')
  assert.equal((await json('GET', root + '/plans/' + plan.id + '/occurrences')).items.length, 1)
  const delivery = root + '/assignments/' + task.taskId + '/delivery'
  await json('POST', delivery + '/commands', { action: 'take-over', requestId: randomUUID() })
  const report = {
    body: 'Synthetic wall clock',
    title: 'Edition',
    evidence: [],
    gaps: [],
    basis: { planId: plan.id, occurrenceId: randomUUID() },
  }
  assert.equal(
    (
      await api('POST', delivery + '/commands', {
        action: 'submit',
        requestId: randomUUID(),
        expectedVersion: 0,
        report,
      })
    ).status,
    409,
  )
  assert.equal(
    (
      await api('POST', delivery + '/commands', {
        action: 'submit',
        requestId: randomUUID(),
        expectedVersion: 0,
        report: { ...report, basis: { factId: randomUUID(), recordVersionId: randomUUID() } },
      })
    ).status,
    409,
  )
  assert.equal(
    (await api('GET', '/api/teams/' + other.id + '/plans/' + plan.id + '/occurrences')).status,
    404,
  )
  assert.equal((await api('GET', delivery + '?asEmployee=' + other.employees[0].id)).status, 404)
  assert.equal((await json('GET', delivery)).latestVersion, 0)
  await json('PUT', setting, { enabled: false })
  await schedules.fire(
    plan.id,
    1,
    'stale',
    randomUUID(),
    '2025-11-03T06:30:00Z',
    '2025-11-03T06:30:00Z',
  )
  assert.equal((await json('GET', root + '/plans/' + plan.id + '/occurrences')).items.length, 1)
})

test(
  'two missing spring times in the Temporal calendar become one current check or a recorded expiry according to the package',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, endpoint, closePeers } = await protocolFixture(t)
    const clock = await teamTurnWorker(ctx.database.pool.options.connectionString),
      peers = []
    closePeers(async () => {
      try {
        await Promise.all(peers.map((p) => p.stop()))
      } finally {
        await clock.close()
      }
    })
    const sql = ctx.database.pool
    for (const expires of [false, true]) {
      const team = await recordTeam(
        json,
        expires ? '已过时的排期' : '补一期简报',
        schedulePackage('0,30 2 8 3 * 2026', {
          source: expires ? 'expiring-calendar' : 'current-calendar',
          maxAgeSeconds: expires ? 60 : undefined,
        }),
      )
      peers.push((await activateTeamEmployee(json, team, endpoint)).peer)
      const plan = team.resources.find((r) => r.resource.kind === 'plan'),
        root = '/api/teams/' + team.id
      const settings = root + '/resources/' + plan.id + '/enabled',
        activity = root + '/plans/' + plan.id + '/occurrences'
      await json('PUT', settings, { enabled: true, timezone: 'America/New_York' })
      await until(
        () => json('GET', activity),
        (v) => v.applied && !v.problem,
        'actual Temporal calendar',
      )
      // Set the persisted verification checkpoint immediately before the historical clock change.
      const checkpoint =
        "UPDATE work_plan_schedules SET effective_at='2026-03-08T06:59:30Z',clock_checked_at='2026-03-08T06:59:30Z' WHERE plan_id=$1"
      await sql.query(checkpoint, [plan.id])
      const result = await until(
        () => json('GET', activity),
        (v) => v.items[0]?.state === (expires ? 'skipped' : 'assigned'),
        'spring clock change',
      )
      const [slot] = result.items
      assert.equal(slot.missedCount, 2)
      assert.equal(slot.localTime, '2026-03-08T02:30:00')
      assert.equal(new Date(slot.scheduledAt).toISOString(), '2026-03-08T07:00:00.000Z')
      assert.equal(slot.reason, expires ? 'schedule_expired' : null)
      assert.equal(!!slot.taskId, !expires)
      assert.equal(
        (await sql.query('SELECT workflow_id FROM work_plan_occurrences WHERE id=$1', [slot.id]))
          .rows[0].workflow_id,
        null,
      )
      await sql.query(checkpoint, [plan.id])
      await until(
        () =>
          sql.query(
            "SELECT clock_checked_at>'2026-03-08T07:00Z'::timestamptz AS checked FROM work_plan_schedules WHERE plan_id=$1",
            [plan.id],
          ),
        (r) => r.rows[0].checked,
        'checkpoint retried',
      )
      assert.deepEqual(
        (await json('GET', activity)).items.map((x) => x.id),
        [slot.id],
      )
      assert.equal((await json('GET', root + '/assignments')).tasks.length, expires ? 0 : 1)
      await json('PUT', settings, { enabled: false })
    }
    assert.equal((await sql.query('SELECT count(*)::int AS n FROM work_operations')).rows[0].n, 0)
  },
)
