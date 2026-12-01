import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { PlanSchedules } from '../../packages/teloa/platform/lib/domains/plan-schedules/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'

async function prepared(t, expression) {
  const f = await protocolFixture(t)
  const team = await recordTeam(f.json, '编辑团队', schedulePackage(expression))
  const { peer } = await activateTeamEmployee(f.json, team, f.endpoint)
  f.closePeers(() => peer.stop())
  const plan = team.resources.find((r) => r.resource.kind === 'plan').id,
    root = '/api/teams/' + team.id
  return {
    ...f,
    peer,
    team,
    root,
    plan,
    path: root + '/plans/' + plan + '/schedule',
    change: (enabled, timezone) =>
      f.json('PUT', root + '/resources/' + plan + '/enabled', { enabled, timezone }),
  }
}

function expectNoDate(summary, state) {
  assert.equal(summary.state, state)
  assert.equal(summary.nextAt, null)
}

test(
  'the plan summary shows the actual Temporal date in the plan time zone and suppresses intake while archived or paused',
  { timeout: 120000 },
  async (t) => {
    const date = new Date(Date.now() + 15 * 86400000)
    const expression = `30 9 ${date.getUTCDate()} ${date.getUTCMonth() + 1} * ${date.getUTCFullYear()}`
    const f = await prepared(t, expression)
    const { ctx, team, plan, path } = f
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const clock = await teamTurnWorker(ctx.database.pool.options.connectionString)
    let browser, otherPeer
    f.closePeers(async () => {
      try {
        await browser?.close()
        await f.peer.stop()
        await otherPeer?.stop()
      } finally {
        await clock.close()
      }
    })
    const read = () => f.json('GET', path)
    assert.equal((await read()).state, 'paused')
    const other = await recordTeam(f.json, '另一团队', schedulePackage(expression))
    otherPeer = (await activateTeamEmployee(f.json, other, f.endpoint)).peer
    const otherId = other.resources.find((r) => r.resource.kind === 'plan').id
    const otherRoot = '/api/teams/' + other.id
    const otherPlan = otherRoot + '/plans/' + otherId
    const otherSetting = otherRoot + '/resources/' + otherId + '/enabled'
    await f.json('PUT', otherSetting, { enabled: true, timezone: 'Asia/Seoul' })
    const otherSlot = new Date(Date.now() + 60000).toISOString()
    await new PlanSchedules(ctx.database).fire(
      otherId,
      1,
      randomUUID(),
      randomUUID(),
      otherSlot,
      new Date(Date.now() + 120000).toISOString(),
    )
    await f.json('PUT', otherSetting, { enabled: false })
    const foreignSummary = await f.json('GET', otherPlan + '/schedule')
    const foreignHistory = await f.json('GET', otherPlan + '/occurrences')
    assert.equal(foreignHistory.items[0].timezone, 'Asia/Seoul')
    assert.equal(
      (await f.api('GET', '/api/teams/' + other.id + '/plans/' + plan + '/schedule')).status,
      404,
    )
    assert.equal((await f.api('GET', path + '?asEmployee=' + team.employees[0].id)).status, 403)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    await f.change(true, 'Asia/Kathmandu')
    const first = await until(
      read,
      (v) => v.state === 'scheduled',
      'confirmed schedule in Kathmandu',
    )
    const raw = await clock.temporal(['schedule', 'describe', '--schedule-id', 'plan-' + plan])
    assert.equal(first.nextAt, new Date(raw.info.futureActionTimes[0]).toISOString())
    assert.ok(first.nextAt.endsWith('T03:45:00.000Z'))
    browser = await firefox.launch()
    const page = await browser.newPage({
      locale: 'zh-CN',
      timezoneId: 'America/Los_Angeles',
      viewport: { width: 1366, height: 900 },
    })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const historyPath = f.root + '/plans/' + plan + '/occurrences'
    await page.route(f.base + path, (route) => route.fulfill({ json: foreignSummary }))
    await page.route(f.base + historyPath, (route) => route.fulfill({ json: foreignHistory }))
    await openWorkbenchPage(page, f.base + '/#plans?team=' + team.id + '&item=' + plan, 'signed-in')
    const summary = page.getByRole('region', { name: '计划调度状态' }),
      next = summary.getByText(/下次触发.*Asia\/Kathmandu/),
      history = page.getByRole('region', { name: '计划触发记录', exact: true })
    for (const region of [summary, history]) {
      const mismatch = region.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' })
      const foreign = region.getByText(/Asia\/Seoul/)
      await mismatch.or(foreign).first().waitFor()
      assert.equal(await foreign.count(), 0)
      await mismatch.waitFor()
    }
    await page.unroute(f.base + path)
    await page.unroute(f.base + historyPath)
    await summary.getByRole('button', { name: '重试读取调度状态' }).press('Enter')
    await history.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await history.getByText('还没有补跑批次。', { exact: true }).waitFor()
    await summary.getByText(/下次触发.*09:30:00.*Asia\/Kathmandu/).waitFor()
    assert.equal(await next.getAttribute('datetime'), first.nextAt)
    for (const result of [first, await f.json('GET', historyPath)]) {
      assert.equal(result.planId, plan)
      assert.equal(result.teamId, team.id)
    }
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [name, width] of [
        ['desktop', 1366],
        ['narrow', 390],
      ]) {
        await page.setViewportSize({ width, height: 880 })
        await summary.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-plan-schedule-' + name + '.png'),
          animations: 'disabled',
        })
      }
    }
    const archive = (action, expectedRevision) =>
      f.json('POST', f.root + '/lifecycle', { requestId: randomUUID(), action, expectedRevision })
    await archive('archive', 0)
    expectNoDate(await read(), 'team-archived')
    await summary.getByText(/团队已归档/).waitFor()
    await archive('restore', 1)
    const policy = '/api/background-control'
    async function background(action) {
      const before = await f.json('GET', policy)
      await f.json('POST', policy, {
        action,
        requestId: randomUUID(),
        expectedVersion: before.version,
      })
    }
    await background('pause')
    expectNoDate(await read(), 'background-paused')
    await background('resume')
    await f.change(true, 'Asia/Tokyo')
    const changed = await until(
      read,
      (v) => v.state === 'scheduled' && v.timezone === 'Asia/Tokyo',
      'published Tokyo calendar',
    )
    assert.ok(changed.nextAt.endsWith('T00:30:00.000Z'))
    await summary.getByText(/下次触发.*09:30:00.*Asia\/Tokyo/).waitFor()
    await page.route(f.base + path, async (route) => {
      const retried = await page.evaluate(
        () => globalThis.document.documentElement.dataset.scheduleRetried === 'true',
      )
      if (retried) return route.continue()
      return route.fulfill({ status: 503, json: { error: 'schedule_unavailable' } })
    })
    await page.reload()
    await summary.getByRole('alert').waitFor()
    assert.equal(await summary.getByText(/下次触发/).count(), 0)
    // A focus or event-stream refresh may re-read the plan before the user presses retry.
    await summary.evaluate((region) => {
      region.addEventListener(
        'click',
        (event) => {
          if (event.isTrusted && event.target.closest('[role="alert"] button')) {
            region.ownerDocument.documentElement.dataset.scheduleRetried = 'true'
          }
        },
        true,
      )
    })
    const resumed = page.waitForResponse(
      (response) => response.url() === f.base + path && response.ok(),
    )
    await summary.getByRole('button', { name: '重试读取调度状态' }).click()
    await resumed
    await summary.getByText(/下次触发.*09:30:00.*Asia\/Tokyo/).waitFor()
    await page.unroute(f.base + path)
    await f.change(false, 'Asia/Tokyo')
    await summary.getByText(/计划已暂停/).waitFor()
    assert.equal((await read()).nextAt, null)
    assert.equal((await f.json('GET', f.root + '/assignments')).tasks.length, 0)
    assert.deepEqual((await f.json('GET', f.root + '/plans/' + plan + '/occurrences')).items, [])
  },
)

test('a failed, expired or superseded observation never supplies a time for a different rule', async (t) => {
  const f = await prepared(t, '0 9 * * *'),
    schedules = new PlanSchedules(f.ctx.database),
    sql = f.ctx.database.pool
  await f.change(true, 'UTC')
  const read = () => f.json('GET', f.path)
  assert.equal((await read()).state, 'pending')
  async function due() {
    await sql.query(
      "UPDATE work_plan_schedules SET applied_revision=revision,forecast_due_at='epoch' WHERE plan_id=$1",
      [f.plan],
    )
  }
  await due()
  assert.ok(
    await schedules.observe(async () => {
      throw Error('synthetic outage')
    }),
  )
  assert.equal((await read()).state, 'unverified')
  await due()
  const entered = Promise.withResolvers(),
    resume = Promise.withResolvers()
  const late = schedules.observe(async () => {
    entered.resolve()
    return resume.promise
  })
  await entered.promise
  await f.change(true, 'Asia/Tokyo')
  await due()
  const future = new Date(Date.now() + 86400000)
  assert.ok(
    await schedules.observe(async (rule) => {
      assert.equal(rule.timezone, 'Asia/Tokyo')
      return [future]
    }),
  )
  resume.resolve([new Date(Date.now() + 7200000)])
  await late
  assert.equal((await read()).nextAt, future.toISOString())
  await sql.query(
    "UPDATE work_plan_schedules SET forecast_checked_at=now()-interval '20 minutes' WHERE plan_id=$1",
    [f.plan],
  )
  expectNoDate(await read(), 'unverified')
  await due()
  await schedules.observe(async () => [])
  assert.equal((await read()).state, 'no-next')
  await due()
  await schedules.observe(async () => [new Date(Date.now() - 60000)])
  expectNoDate(await read(), 'unverified')
  assert.equal((await f.json('GET', f.root + '/assignments')).tasks.length, 0)
})
