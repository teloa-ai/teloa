import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../../packages/teloa/platform/lib/domains/workbench/index.js'
import { teamTurnWorker } from '../background/team-turn-worker.mjs'
import { activateTeamEmployee, recordTeam } from '../business-fixture.mjs'
import { until } from '../compose-project.mjs'
import { protocolFixture } from '../protocol-fixture.mjs'
import { schedulePackage } from '../schedule-package-fixture.mjs'

const teamCount = 24
const staffPerTeam = 5
const plansPerTeam = 10

function capacityPackage(when) {
  const expression = `30 9 ${when.getUTCDate()} ${when.getUTCMonth() + 1} * ${when.getUTCFullYear()}`
  const source = schedulePackage(expression)
  const bundle = JSON.parse(source.document)
  const [employee, template, plan] = bundle.resources
  bundle.resources = [
    ...Array.from({ length: staffPerTeam }, (_, index) => ({
      ...employee,
      key: index === 0 ? employee.key : employee.key + '-' + index,
      title: '容量编辑 ' + (index + 1),
    })),
    template,
    ...Array.from({ length: plansPerTeam }, (_, index) => ({
      ...plan,
      key: plan.key + '-' + index,
      title: '容量计划 ' + (index + 1),
    })),
  ]
  return { ...source, document: JSON.stringify(bundle) }
}

async function readDirectory(json, endpoint, filters, total) {
  const items = []
  let cursor
  do {
    const query = new URLSearchParams(filters)
    if (cursor) query.set('cursor', cursor)
    const page = await json('GET', endpoint + '?' + query)
    assert.equal(page.total, total)
    items.push(...page.items)
    assert.ok(items.length <= total)
    assert.ok(!cursor || page.next !== cursor)
    cursor = page.next
  } while (cursor)
  assert.equal(items.length, total)
  assert.equal(new Set(items.map(({ id }) => id)).size, total)
  return items
}

// Run directly for the A0 population sample. Work capacity at concurrent execution is measured separately.
test(
  '24 teams, 120 staff and 240 active schedules stay distinct and visible',
  { timeout: 300000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const clock = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    const peers = []
    let browser
    f.closePeers(async () => {
      try {
        await browser?.close()
        await Promise.all(peers.map((peer) => peer.stop()))
      } finally {
        await clock.close()
      }
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()

    const when = new Date(Date.now() + 15 * 86400000)
    when.setUTCHours(9, 30, 0, 0)
    const source = capacityPackage(when)
    const expectedSchedule = when.toISOString()
    const launched = performance.now()
    const teams = []
    const plans = []
    for (let index = 0; index < teamCount; index++) {
      const team = await recordTeam(f.json, '容量团队 ' + (index + 1), source)
      assert.equal(team.employees.length, staffPerTeam)
      const ready = await activateTeamEmployee(f.json, team, f.endpoint)
      peers.push(ready.peer)
      assert.equal(ready.employee.name, '容量编辑 1')
      teams.push(team)

      const teamPlans = team.resources.filter(({ resource }) => resource.kind === 'plan')
      assert.equal(teamPlans.length, plansPerTeam)
      for (const plan of teamPlans) {
        const root = '/api/teams/' + team.id
        const changePath = root + '/resources/' + plan.id + '/enabled'
        const schedulePath = root + '/plans/' + plan.id + '/schedule'
        await f.json('PUT', changePath, { enabled: true, timezone: 'UTC' })
        plans.push({
          id: plan.id,
          team: team.id,
          title: plan.resource.title,
          changePath,
          schedulePath,
        })
      }
    }
    const admittedMs = Math.round(performance.now() - launched)
    const counts = () =>
      f.ctx.database.pool
        .query(
          `SELECT count(*)::int AS total,
      count(*) FILTER (WHERE enabled AND revision=applied_revision AND $1::timestamptz=ANY(forecast_times))::int AS observed
      FROM work_plan_schedules`,
          [expectedSchedule],
        )
        .then(({ rows }) => rows[0])
    await until(
      counts,
      ({ observed }) => observed === plans.length,
      'all Temporal forecasts',
      160000,
    )
    const observedMs = Math.round(performance.now() - launched)
    assert.deepEqual(await counts(), { total: 240, observed: 240 })

    const readStart = performance.now()
    const teamRows = await readDirectory(
      f.json,
      '/api/work/team-directory',
      { q: '容量团队', limit: 10 },
      24,
    )
    const staffRows = await readDirectory(
      f.json,
      '/api/work/team-directory',
      {
        view: 'employees',
        q: '容量编辑',
        limit: 37,
      },
      120,
    )
    const planRows = await readDirectory(
      f.json,
      '/api/work/plans',
      { state: 'active', query: '容量计划', limit: 37 },
      240,
    )
    const directoryMs = Math.round(performance.now() - readStart)
    assert.deepEqual(new Set(teamRows.map(({ id }) => id)), new Set(teams.map(({ id }) => id)))
    assert.deepEqual(
      new Map(staffRows.map(({ id, teamId }) => [id, teamId])),
      new Map(teams.flatMap((team) => team.employees.map(({ id }) => [id, team.id]))),
    )
    assert.deepEqual(
      new Map(planRows.map(({ id, teamId }) => [id, teamId])),
      new Map(plans.map(({ id, team }) => [id, team])),
    )

    const sample = plans.at(-1)
    const independent = await clock.temporal([
      'schedule',
      'describe',
      '--schedule-id',
      'plan-' + sample.id,
    ])
    assert.equal(new Date(independent.info.futureActionTimes[0]).toISOString(), expectedSchedule)
    assert.equal((await f.json('GET', sample.schedulePath)).nextAt, expectedSchedule)
    const wrongTeam = sample.schedulePath.replace(sample.team, teams[0].id)
    assert.equal((await f.api('GET', wrongTeam)).status, 404)

    browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    await page.goto(f.base + '/#plans?team=' + sample.team + '&item=' + sample.id)
    const schedule = page.getByRole('region', { name: '计划调度状态' })
    const next = schedule.getByText(/下次触发.*09:30:00.*UTC/)
    await next.waitFor()
    assert.equal(await next.getAttribute('datetime'), expectedSchedule)

    const described = () =>
      clock.temporal(['schedule', 'describe', '--schedule-id', 'plan-' + sample.id])
    await clock.stopWorker()
    await f.json('PUT', sample.changePath, { enabled: false })
    assert.equal((await f.json('GET', sample.schedulePath)).state, 'paused')
    assert.ok(!(await described()).schedule.state.paused)
    await schedule.getByText('计划已暂停，没有下一次后台触发。', { exact: true }).waitFor()
    clock.startWorker()
    await until(
      described,
      (actual) => actual.schedule.state.paused,
      'the restarted Worker applies the selected pause',
    )
    assert.equal((await f.json('GET', sample.schedulePath)).nextAt, null)
    const retained = await clock.temporal([
      'schedule',
      'describe',
      '--schedule-id',
      'plan-' + plans[0].id,
    ])
    assert.ok(!retained.schedule.state.paused)
    assert.equal(new Date(retained.info.futureActionTimes[0]).toISOString(), expectedSchedule)
    assert.deepEqual(await counts(), { total: 240, observed: 239 })
    assert.equal((await f.json('GET', '/api/work/tasks?limit=1')).total, 0)

    t.diagnostic(
      `Admitted in ${admittedMs} ms; all forecasts in ${observedMs} ms; directories in ${directoryMs} ms.`,
    )
  },
)
