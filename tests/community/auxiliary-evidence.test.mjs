import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { textProvider, configurePlatformModel } from './auxiliary-fixture.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'
import { PlanSchedules } from '../../packages/teloa/platform/lib/domains/plan-schedules/index.js'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'

test(
  'memory extraction rechecks fixed source grants after the model responds and a later explicit request can use a fresh authorization',
  { timeout: 90000 },
  async (t) => {
    const { json, api, ctx, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const team = await recordTeam(json, '提炼来源团队'),
      member = await activateTeamEmployee(json, team, endpoint)
    closePeers(() => member.peer.stop())
    const ref = await json('POST', '/api/materials', {
      requestId: randomUUID(),
      title: '需授权依据',
      body: '合成约定只在获准时可用。',
      format: 'text',
      source: { kind: 'authored' },
    })
    const base = '/api/teams/' + team.id + '/materials/' + ref.documentId,
      grant = base + '/employees/' + member.employee.id
    await json('PUT', base + '/use', {
      expectedRevision: 0,
      use: { mode: 'fixed', version: 1, searchable: false },
    })
    await json('PUT', grant, { expectedRevision: 0, access: 'read' })
    const received = Promise.withResolvers(),
      reply = Promise.withResolvers()
    const provider = await textProvider(t, async (r, n) => {
      assert.ok(r.body.messages[1].content.includes('合成约定只在获准时可用'))
      if (n === 1) {
        received.resolve()
        await reply.promise
      }
      return { text: JSON.stringify({ title: '合成提炼', body: '核对合成约定。' }) }
    })
    await configurePlatformModel(json, provider.url)
    const root = '/api/memories/employee/' + member.employee.id,
      request = { requestId: randomUUID(), sources: [{ kind: 'material', ...ref }] }
    const call = await json('POST', root + '/extractions', request)
    await received.promise
    await json('PUT', grant, { expectedRevision: 1, access: 'none' })
    reply.resolve()
    const status = async (id) =>
      (await ctx.database.pool.query('SELECT status,reason FROM auxiliary_jobs WHERE id=$1', [id]))
        .rows[0]
    const failed = await until(
      () => status(call.id),
      (r) => r.status === 'failed',
      'withdrawn during extraction',
    )
    assert.match(failed.reason, /material|source/)
    assert.deepEqual((await json('GET', root)).items, [])
    assert.equal(
      (await api('POST', root + '/extractions', { ...request, requestId: randomUUID() })).status,
      404,
    )
    assert.equal(provider.requests.length, 1)
    await json('PUT', grant, { expectedRevision: 2, access: 'read' })
    const retry = await json('POST', root + '/extractions', { ...request, requestId: randomUUID() })
    assert.notEqual(retry.id, call.id)
    const visible = await until(
      () => json('GET', root + '?asEmployee=' + member.employee.id),
      (r) => r.items.length === 1,
      'stored memory after regrant',
    )
    assert.equal(visible.items[0].origin, 'extracted')
    assert.deepEqual(visible.items[0].evidence, [request.sources])
    assert.equal(
      (await json('POST', root + '/extractions', { ...request, requestId: randomUUID() })).id,
      retry.id,
    )
    assert.equal(provider.requests.length, 2)
    assert.equal(
      (
        await ctx.database.pool.query(
          "SELECT count(*)::int AS n FROM auxiliary_attempts WHERE usage->>'input'='25'",
        )
      ).rows[0].n,
      2,
    )
    assert.equal(
      (
        await api('POST', root + '/extractions', {
          requestId: randomUUID(),
          sources: [{ kind: 'owner' }],
        })
      ).status,
      422,
    )
  },
)
test(
  'daily briefing uses the original schedule occurrence and task, shares only selected teams, and redelivery neither reruns a task nor charges twice',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, json, api, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const journal = new NodeJournal(':memory:'),
      team = await recordTeam(json, '每日报告', schedulePackage('0 8 * * *')),
      other = await recordTeam(json, '隐藏的另一个团队')
    const member = await activateTeamEmployee(json, team, endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'fixture',
      url: 'http://127.0.0.1:9/v1',
      secret: { mode: 'none' },
    })
    let node, worker, connection, abort, browser
    closePeers(async () => {
      await browser?.close()
      abort?.abort()
      await connection?.catch(() => {})
      await node?.stop()
      await member.peer.stop()
      await worker?.close()
      journal.close()
    })
    const controller = Promise.withResolvers(),
      provider = await textProvider(t, (r) => {
        const purpose = r.body.messages[0].content
        if (purpose.startsWith('Extract'))
          return { text: '{"title":"员工经验","body":"按已验收的合成记录进行核对。"}' }
        controller.resolve()
        return { text: '本次简报只汇总获准的测试记录。' }
      })
    await configurePlatformModel(json, provider.url)
    const plan = team.resources.find((r) => r.resource.kind === 'plan'),
      rule = '/api/teams/' + team.id + '/resources/' + plan.id + '/enabled'
    await json('PUT', '/api/settings/briefings', {
      expectedRevision: 0,
      planId: plan.id,
      teamIds: [team.id],
    })
    await member.peer.stop()
    node = new TeloaNode(journal, member.pairing, async (t) => {
      const input = JSON.parse(t.text.split('\nWork context: ')[1])
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '本轮核对',
          body: '合成验收结论',
          basis: input.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    const ready = Promise.withResolvers()
    abort = new AbortController()
    connection = node.connect(endpoint, ready.resolve, abort.signal)
    void connection.catch(() => {})
    await ready.promise
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    await json('PUT', rule, { enabled: true, timezone: 'UTC' })
    const scheduled = (
      await ctx.database.pool.query('SELECT clock_timestamp() AS now')
    ).rows[0].now.toISOString()
    const timer = new PlanSchedules(ctx.database)
    await timer.fire(plan.id, 1, 'synthetic-daily-schedule', randomUUID(), scheduled, scheduled)
    const dir = () => json('GET', '/api/teams/' + team.id + '/assignments')
    const {
      tasks: [task],
    } = await until(
      dir,
      (r) => r.tasks.some((t) => t.state === 'awaiting-review'),
      'scheduled task',
    )
    const address = '/api/teams/' + team.id + '/assignments/' + task.taskId + '/delivery'
    const report = await json('GET', address + '/versions/1')
    await controller.promise
    const brief = (
      await until(
        () => json('GET', '/api/briefings'),
        (r) => r.items[0]?.status === 'delivered',
        'private workbench delivery',
      )
    ).items[0]
    assert.equal(brief.id, task.occurrence.id)
    assert.equal(brief.taskId, task.taskId)
    assert.equal(brief.planId, plan.id)
    const posted = await Promise.all(
      [1, 2].map(() =>
        json('POST', '/api/briefings/' + brief.id + '/deliver', { requestId: randomUUID() }),
      ),
    )
    assert.ok(posted.every((p) => p.deliveryId === brief.deliveryId))
    assert.equal((await dir()).tasks.length, 1)
    const deliveries = provider.requests.filter((r) =>
      r.body.messages[0].content.startsWith('Write a concise'),
    )
    assert.equal(deliveries.length, 1)
    assert.ok(deliveries[0].body.messages[1].content.includes(team.id))
    assert.ok(!deliveries[0].body.messages[1].content.includes(other.id))
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await page.goto(base)
    const section = page.getByRole('region', { name: '每日简报', exact: true })
    const entry = section.locator('summary')
    async function releaseDuringRead(moveAway) {
      const bounds = await pressMouseOn(page, entry)
      const held = Promise.withResolvers(),
        release = Promise.withResolvers()
      const reading = (url) => url.pathname === '/api/briefings'
      await page.route(reading, async (route) => {
        held.resolve()
        await release.promise
        await route.continue().catch(() => {})
      })
      try {
        await page.evaluate(() => globalThis.window.dispatchEvent(new Event('focus')))
        await held.promise
        await entry.waitFor({ state: 'detached' })
        assert.equal(await page.getByText(brief.body, { exact: true }).count(), 0)
        if (moveAway)
          await page.mouse.move(bounds.x + bounds.width + 25, bounds.y + bounds.height + 15)
        await page.mouse.up()
      } finally {
        release.resolve()
        await page.unroute(reading)
      }
      await entry.waitFor()
    }
    await releaseDuringRead(true)
    assert.equal(await section.locator('details').getAttribute('open'), null)
    await releaseDuringRead(false)
    await section.getByText(brief.body, { exact: true }).waitFor()
    assert.ok(
      (await section.getByRole('link', { name: '查看本次任务' }).getAttribute('href')).includes(
        task.taskId,
      ),
    )

    await json('POST', address + '/commands', {
      action: 'review',
      requestId: randomUUID(),
      decision: 'accept',
      version: 1,
      reportId: report.id,
      reason: '已核对',
    })
    const notes = await until(
      () => json('GET', '/api/memories/employee/' + member.employee.id),
      (r) => r.items.length > 0,
      'automatic employee report memory',
    )
    assert.deepEqual(notes.items[0].evidence, [
      [{ kind: 'report', teamId: team.id, taskId: task.taskId, reportId: report.id, version: 1 }],
    ])
    const ledger = await ctx.database.pool.query(
      'SELECT j.purpose,a.task_id,a.plan_id FROM auxiliary_attempts a JOIN auxiliary_jobs j ON j.id=a.job_id ORDER BY j.purpose',
    )
    assert.deepEqual(ledger.rows, [
      { purpose: 'briefing', task_id: task.taskId, plan_id: plan.id },
      { purpose: 'memory', task_id: task.taskId, plan_id: plan.id },
    ])
    assert.equal(provider.requests.length, 2)
    assert.equal(
      provider.requests.filter((r) => r.body.messages[0].content.startsWith('Extract')).length,
      1,
    )
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '每日简报', exact: true }).click()
    await page.getByRole('checkbox', { name: team.name, exact: true }).uncheck()
    await page.getByRole('checkbox', { name: other.name, exact: true }).check()
    await page.getByRole('button', { name: '保存修改' }).click()
    await until(
      () => json('GET', '/api/settings/briefings'),
      (r) => r.revision === 2,
      'owner narrowed briefing teams',
    )
    await page.getByRole('button', { name: '关闭设置' }).click()
    await page.locator('[data-composer-input]').waitFor()
    assert.equal(await page.getByText(brief.body, { exact: true }).count(), 0)
    assert.deepEqual((await json('GET', '/api/briefings')).items, [])
    assert.equal(
      (await api('POST', '/api/briefings/' + brief.id + '/deliver', { requestId: randomUUID() }))
        .status,
      404,
    )
    assert.equal((await dir()).tasks[0].taskId, task.taskId)
  },
)
