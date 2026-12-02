import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'the archived team impact view counts its records and outgoing copies, allows cancelling a read and never changes the team',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await recordTeam(f.json, '简报编辑组'),
      b = await recordTeam(f.json, '复核组'),
      peers = []
    f.closePeers(async () => {
      for (const p of peers) await p.stop()
    })
    for (const team of [a, b])
      peers.push((await activateTeamEmployee(f.json, team, f.endpoint)).peer)
    const { task, main, submitted, send, actions } = await sourceReport(f.ctx, f.json, a)
    const selection = {
      source: { kind: 'report', teamId: a.id, taskId: task.taskId, version: 1 },
      target: { kind: 'team', id: b.id },
      attachments: [main.id],
    }
    const checked = await f.json('POST', '/api/publications/preview', selection)
    const publication = await f.json('POST', '/api/publications', {
      ...selection,
      requestId: randomUUID(),
      digest: checked.digest,
    })
    const path = (team) => '/api/teams/' + team.id + '/purge-impact'
    const lifecycle = (team, action, expectedRevision) =>
      f.json('POST', '/api/teams/' + team.id + '/lifecycle', {
        action,
        expectedRevision,
        requestId: randomUUID(),
      })
    const general = (await f.json('GET', '/api/teams')).teams.find((team) => team.isGeneral)
    assert.equal((await f.api('GET', path(a), undefined, '')).status, 401)
    assert.equal((await f.api('GET', path(a) + '?asEmployee=' + a.employees[0].id)).status, 403)
    assert.equal((await f.api('GET', path({ id: randomUUID() }))).status, 404)
    assert.equal((await f.api('GET', path(general))).status, 409)
    assert.equal((await f.api('GET', path(a))).status, 409)
    const { package: examplePackage } = (await f.json('GET', '/api/team-examples')).examples[0]
    const example = await f.json('POST', '/api/team-examples', {
      requestId: randomUUID(),
      package: examplePackage,
    })
    assert.equal((await f.api('GET', path({ id: example.teamId }))).status, 409)
    await lifecycle(a, 'archive', 0)
    await lifecycle(b, 'archive', 0)
    const one = await f.json('GET', path(a)),
      two = await f.json('GET', path(b))
    assert.equal(one.lifecycleRevision, 1)
    assert.equal(one.team.tasks, 1)
    assert.equal(one.team.records, 1)
    assert.equal(one.team.reportVersions, 1)
    assert.equal(one.team.employees, a.employees.length)
    assert.equal(one.team.plans, a.resources.filter((r) => r.resource.kind === 'plan').length)
    assert.equal(one.pending.openTasks, 1)
    assert.equal(one.independent.publishedCopies, 1)
    assert.equal(one.independent.sharedResourceVersions, a.resources.length)
    assert.equal(two.team.reportVersions, 0)
    assert.equal(two.independent.publishedCopies, 0)
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 850 } })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const route = (team) => f.base + '/#business?archived=yes&team=' + team.id
    await page.goto(route(a))
    const panel = (team) => page.locator('[data-team-purge-preview="' + team.id + '"]')
    const open = async (team) => {
      await panel(team).locator('summary').click()
      await panel(team).getByRole('button', { name: '核对清除影响' }).click()
    }
    const writes = []
    page.on('request', (r) => {
      if (r.url().includes('/api/teams/') && r.method() !== 'GET') writes.push(r.method())
    })
    const previewRoute = '**' + path(a)
    const conflict = panel(a).getByRole('alert')
    await page.route(previewRoute, (route) => route.fulfill({ json: two }))
    await open(a)
    await conflict.waitFor({ timeout: 12_000 })
    assert.equal(await panel(a).locator('[data-impact-count]').count(), 0)
    await page.unroute(previewRoute)
    await panel(a).locator('summary').press('Enter')
    await conflict.waitFor({ state: 'detached' })

    await page.route(previewRoute, (route) =>
      route.fulfill({ json: { ...one, lifecycleRevision: one.lifecycleRevision - 1 } }),
    )
    await open(a)
    await conflict.waitFor({ timeout: 12_000 })
    assert.equal(await panel(a).locator('[data-impact-count]').count(), 0)
    await page.unroute(previewRoute)
    await panel(a).getByRole('button', { name: '核对清除影响' }).press('Enter')
    await panel(a)
      .locator('[data-impact-count="reportVersions"]')
      .getByText('已提交的报告版本 · 1', { exact: true })
      .waitFor()
    assert.equal(await conflict.count(), 0)
    await panel(a)
      .getByText('员工 · ' + a.employees.length, { exact: true })
      .waitFor()
    await panel(a).getByText('未结束任务 · 1', { exact: true }).waitFor()
    await panel(a).locator('[data-impact-count="publishedCopies"]').getByText(/ · 1$/).waitFor()
    if (process.env.TELOA_TEAM_IMPACT_SCREEN) {
      await mkdir(process.env.TELOA_TEAM_IMPACT_SCREEN, { recursive: true })
      await panel(a).screenshot({
        path: resolve(process.env.TELOA_TEAM_IMPACT_SCREEN, 'current-team-purge-preview.png'),
        animations: 'disabled',
      })
    }
    await panel(a).locator('summary').focus()
    await page.keyboard.press('Enter')
    await panel(a).locator('[data-impact-count]').first().waitFor({ state: 'detached' })
    assert.deepEqual(writes, [])
    const gate = Promise.withResolvers()
    let intercepted = false
    await page.route('**' + path(a), async (route) => {
      const response = await route.fetch()
      intercepted = true
      await gate.promise
      await route.fulfill({ response }).catch(() => {})
    })
    try {
      await open(a)
      await until(() => intercepted, Boolean, 'suspended preview')
      await page.goto(route(b))
      await open(b)
      await panel(b).getByRole('heading', { name: '本团队记录与关联', exact: true }).waitFor()
      assert.equal(await panel(b).locator('[data-impact-count="reportVersions"]').count(), 0)
    } finally {
      gate.resolve()
    }
    await page.unrouteAll({ behavior: 'wait' })
    assert.equal(await panel(a).count(), 0)
    assert.deepEqual(writes, [])
    await send(actions, {
      action: 'review',
      reportId: submitted.reportId,
      version: 1,
      decision: 'accept',
      reason: '核对完成',
    })
    assert.equal((await f.json('GET', path(a))).pending.openTasks, 0)
    const receipt = await lifecycle(a, 'restore', 1)
    assert.equal(receipt.archivedAt, null)
    assert.equal((await f.api('GET', path(a))).status, 409)
    const copy = await f.json('GET', '/api/publications/' + publication.id)
    assert.equal(copy.content.body, '以这个版本作复核。')
    assert.equal(copy.content.files.length, 1)
  },
)
