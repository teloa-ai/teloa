import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { PlanSchedules } from '../../packages/teloa/platform/lib/domains/plan-schedules/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import {
  activateTeamEmployee,
  recordTeam,
  recordSource,
  officialTeam,
} from './business-fixture.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'archiving stops intake at the actual source, allows accepted work to finish and keeps restored history separate from new actions',
  { timeout: 120000 },
  async (t) => {
    const { ctx, json, api, base, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '告警整理团队', { ...officialTeam, version: '1.1.0' })
    const other = await recordTeam(json, '另一个业务团队')
    const root = '/api/teams/' + team.id,
      state = root + '/lifecycle'
    const plan = team.resources.find((r) => r.resource.kind === 'plan'),
      recordType = team.resources.find((r) => r.resource.kind === 'record-type')
    const { peer, employee } = await activateTeamEmployee(json, team, endpoint)
    let browser
    closePeers(async () => {
      await browser?.close()
      await peer.stop()
    })
    const readings = [],
      calls = [],
      token = randomUUID()
    const server = createServer((req, res) => {
      const u = new URL(req.url, 'http://example.invalid')
      if (
        req.headers.authorization !== 'Bearer ' + token ||
        u.pathname !== '/changes' ||
        req.method !== 'GET'
      )
        return res.writeHead(403).end()
      const cursor = u.searchParams.get('cursor')
      calls.push(cursor)
      const start = Number(cursor ?? 0)
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          format: 'teloa.changes/v1',
          batchKey: 'snapshot-' + readings.length,
          nextCursor: String(readings.length),
          hasMore: false,
          coverage: null,
          gaps: [],
          items: readings.slice(start),
        }),
      )
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(
      () =>
        new Promise((done) => {
          server.closeAllConnections()
          server.close(done)
        }),
    )
    const credential = await json('POST', '/api/credentials', {
      teamId: team.id,
      name: '测试用只读连接',
      value: token,
    })
    const source = await recordSource(
      json,
      team,
      '可回查的测试来源',
      'http://127.0.0.1:' + server.address().port + '/changes',
      { mode: 'platform', credentialId: credential.id },
    )
    const feed = root + '/sources/' + source.id + '/rules/' + source.ruleId
    async function addAlert(id) {
      // Model a source event on the same timeline as the archived/restored boundaries.
      const {
        rows: [sample],
      } = await ctx.database.pool.query('SELECT clock_timestamp() AS instant')
      const occurredAt = sample.instant.toISOString()
      readings.push({
        eventKey: id,
        revision: '1',
        order: '1',
        record: {
          id,
          title: id,
          severity: 'high',
          status: 'open',
          'changed-at': occurredAt,
        },
      })
      return occurredAt
    }
    const tasks = () => json('GET', root + '/assignments')
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '归档前的项目', goal: '保留原验收', employeeIds: [employee.id] },
    })
    const scope = await json('GET', '/api/projects/' + project.id)
    assert.equal(scope.leaderId, employee.id)
    await json('POST', root + '/employees/' + employee.id + '/record-grants', {
      recordTypeId: recordType.id,
      sourceId: source.id,
      evidence: true,
    })
    await json('PUT', root + '/resources/' + plan.id + '/enabled', { enabled: true })
    const schedule = await json('PUT', feed + '/schedule', {
      enabled: true,
      everySeconds: 120,
      expectedRevision: 0,
    })
    await addAlert('归档前已交办')
    const first = await json('POST', feed + '/sync')
    const [original] = (
      await until(tasks, (v) => v.tasks.length === 1, 'first accepted assignment')
    ).tasks
    const previous = {
      requestId: randomUUID(),
      action: 'assign',
      factId: first.factIds[0],
      planId: plan.id,
    }
    await json('POST', root + '/assignments', previous)
    const delivery = root + '/assignments/' + original.taskId + '/delivery/commands'
    const command = (data) => json('POST', delivery, { requestId: randomUUID(), ...data })
    await command({ action: 'take-over' })
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1080, height: 865 } })
    page.setDefaultTimeout(10000)
    await page.request.post(base + '/api/session/login', { data: { password: 'synthetic owner' } })
    await page.goto(base + '/#business?team=' + team.id)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const posted = []
    await page.route('**/api/teams/*/lifecycle', async (route) => {
      posted.push(route.request().postDataJSON())
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      if (posted.length === 1)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'receipt_unavailable' }),
        })
      return route.fulfill({ response })
    })
    await page.getByRole('button', { name: '归档团队', exact: true }).click()
    await page.getByRole('button', { name: '确认归档', exact: true }).click()
    await page.getByText('receipt_unavailable', { exact: true }).waitFor()
    await page.reload()
    await page.getByRole('button', { name: '核对原团队请求' }).click()
    await page.getByRole('button', { name: '恢复团队', exact: true }).waitFor()
    assert.deepEqual(posted[1], posted[0])
    assert.equal(
      (await json('GET', '/api/teams')).teams.some((v) => v.id === team.id),
      false,
    )
    assert.equal(
      (await json('GET', '/api/teams')).teams.some((v) => v.id === other.id),
      true,
    )
    assert.deepEqual(
      (await json('GET', '/api/teams?archived=yes')).teams.map((v) => v.id),
      [team.id],
    )
    assert.equal((await json('GET', root)).lifecycleRevision, 1)
    const projectState = await json('GET', '/api/projects/' + project.id)
    assert.equal(projectState.leaderId, null)
    assert.equal(projectState.needsLeader, true)
    assert.equal((await api('POST', state, { ...posted[0], action: 'restore' })).status, 409)
    assert.equal((await api('POST', state + '?asEmployee=' + employee.id, posted[0])).status, 403)
    assert.equal((await api('POST', state, posted[0], '')).status, 401)
    assert.equal((await json('POST', root + '/assignments', previous)).taskId, original.taskId)
    assert.equal(
      (
        await api('POST', root + '/assignments', {
          ...previous,
          requestId: randomUUID(),
          action: 'recheck',
        })
      ).status,
      409,
    )
    const newWork = {
      requestId: randomUUID(),
      expectedRevision: projectState.revision,
      employeeId: employee.id,
      title: '归档期间的新工作',
      goal: '待办',
      criteria: '提交报告',
    }
    assert.equal((await api('POST', '/api/projects/' + project.id + '/tasks', newWork)).status, 409)
    const fact = await json('GET', root + '/sources/' + source.id + '/facts/' + first.factIds[0])
    const submitted = await command({
      action: 'submit',
      expectedVersion: 0,
      report: {
        title: '原任务可以收尾',
        body: '已经核对。',
        basis: { factId: fact.id, recordVersionId: fact.recordVersionId },
        evidence: [],
        gaps: [],
      },
    })
    assert.equal(
      (
        await command({
          action: 'review',
          decision: 'accept',
          version: 1,
          reportId: submitted.reportId,
          reason: '本人验收',
        })
      ).state,
      'completed',
    )
    assert.equal((await api('POST', feed + '/sync')).status, 409)
    assert.equal(
      await ctx.sourceCollection.schedules.fire(
        source.ruleId,
        schedule.revision,
        'archived-tick',
        randomUUID(),
      ),
      'skipped',
    )
    const dormant = await json('GET', feed + '/progress')
    assert.equal(dormant.lastTick.reason, 'team_archived')
    assert.equal(dormant.rule.cursor, '1')
    assert.equal(dormant.schedule.enabled, true)
    const missedAt = await addAlert('归档期间漏掉的变化')
    assert.deepEqual(calls, [null])
    assert.equal((await tasks()).tasks.length, 1)
    await page.getByRole('button', { name: '恢复团队', exact: true }).click()
    await page.getByRole('button', { name: '确认恢复', exact: true }).click()
    await page.getByRole('button', { name: '归档团队', exact: true }).waitFor()
    assert.equal((await json('GET', root)).lifecycleRevision, 2)
    assert.equal((await json('GET', root)).id, team.id)
    const {
      rows: [interval],
    } = await ctx.database.pool.query(
      "SELECT tstzrange(started_at,ended_at,'[)') @> $2::timestamptz AS includes_event FROM team_archives WHERE team_id=$1 AND revision=1",
      [team.id, missedAt],
    )
    assert.equal(interval.includes_event, true)
    // The delayed collection uses the previous cursor and writes facts before any actions are selected.
    await ctx.sourceCollection.schedules.fire(
      source.ruleId,
      schedule.revision,
      'first-restored-tick',
      randomUUID(),
    )
    const recovered = await until(
      () => json('GET', feed + '/progress'),
      (r) => r.rule.cursor === '2',
      'post-restore scheduled collection',
    )
    assert.deepEqual(calls, [null, '1'])
    assert.equal(recovered.schedule.revision, schedule.revision)
    const inputs = () => json('GET', root + '/plans/' + plan.id + '/activity')
    const candidate = (
      await until(
        inputs,
        (r) => r.inputs.some((v) => v.externalId === '归档期间漏掉的变化'),
        'an optional missed alert',
      )
    ).inputs.find((v) => v.externalId === '归档期间漏掉的变化')
    assert.equal(candidate.reason, 'team_was_archived')
    assert.equal(candidate.outcome, 'optional')
    assert.equal((await tasks()).tasks.length, 1)
    const choose = {
      requestId: randomUUID(),
      action: 'backfill',
      planId: plan.id,
      factId: candidate.factId,
    }
    assert.deepEqual(
      await json('POST', root + '/assignments', choose),
      await json('POST', root + '/assignments', choose),
    )
    await delay(10)
    await addAlert('恢复后的正常告警')
    await json('POST', feed + '/sync')
    assert.equal(
      (await until(tasks, (r) => r.tasks.length === 3, 'one new automatic assignment')).tasks
        .length,
      3,
    )
    assert.deepEqual((await json('GET', '/api/teams?archived=yes')).teams, [])
    assert.equal((await api('POST', state, { ...posted[0], requestId: randomUUID() })).status, 409)
    assert.deepEqual(errors, [])
  },
)

test(
  'calendar deliveries due during team archival remain skipped across restore and callback replay',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, endpoint, closePeers } = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(json, '归档期间的日历', schedulePackage('* * * * *'))
    const { peer } = await activateTeamEmployee(json, team, endpoint)
    closePeers(() => peer.stop())
    const root = '/api/teams/' + team.id,
      plan = team.resources.find((v) => v.resource.kind === 'plan').id
    await json('PUT', root + '/resources/' + plan + '/enabled', { enabled: true, timezone: 'UTC' })
    const clock = new PlanSchedules(ctx.database)
    const decide = (expectedRevision, action) =>
      json('POST', root + '/lifecycle', { requestId: randomUUID(), expectedRevision, action })
    const occurrences = () => json('GET', root + '/plans/' + plan + '/occurrences')
    await decide(0, 'archive')
    // Use the same clock as the persisted lifecycle boundaries, including fractional seconds.
    const dbTime = async () =>
      (await ctx.database.pool.query('SELECT clock_timestamp()::text AS instant')).rows[0].instant
    const then = await dbTime(),
      run = randomUUID()
    await clock.fire(plan, 1, 'archived-delivery', run, then, then)
    await delay(1100)
    const missed = await dbTime()
    await decide(1, 'restore')
    const {
      rows: [window],
    } = await ctx.database.pool.query(
      "SELECT tstzrange(started_at,ended_at,'[)') @> $2::timestamptz AS first, tstzrange(started_at,ended_at,'[)') @> $3::timestamptz AS second, ended_at::text AS restored FROM team_archives WHERE team_id=$1 AND ended_at IS NOT NULL",
      [team.id, then, missed],
    )
    assert.ok(window.first && window.second)
    await clock.fire(plan, 1, 'archived-delivery', run, then, then)
    await clock.fire(plan, 1, 'late-archived-delivery', randomUUID(), missed, missed)
    let { items } = await occurrences()
    assert.equal(items.length, 2)
    assert.ok(items.every((item) => item.state === 'skipped' && item.reason === 'team_archived'))
    assert.deepEqual((await json('GET', root + '/assignments')).tasks, [])
    // Use a distinct local minute, as the real scheduler identifies occurrences by local slot.
    const after = new Date(Date.parse(window.restored) + 60000).toISOString()
    await clock.fire(plan, 1, 'restored-delivery', randomUUID(), after, after)
    items = (
      await until(
        occurrences,
        (r) => r.items.some((o) => o.state === 'assigned'),
        'first restored calendar task',
      )
    ).items
    assert.equal(items.length, 3)
    assert.equal((await json('GET', root + '/assignments')).tasks.length, 1)
  },
)
