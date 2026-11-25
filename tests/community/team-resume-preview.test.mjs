import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordSource, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'an archived team previews only its own retained switches and actual collection targets before the owner chooses to restore',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await recordTeam(f.json, '排班甲组'),
      b = await recordTeam(f.json, '排班乙组')
    const root = (t) => '/api/teams/' + t.id
    const preview = (t) => root(t) + '/lifecycle/resume-preview'
    const { peer, employee, pairing } = await activateTeamEmployee(f.json, a, f.endpoint)
    f.closePeers(() => peer.stop())
    const source = await recordSource(f.json, a, '平台读取')
    const remote = await f.json('POST', root(a) + '/sources', {
      requestId: randomUUID(),
      name: '设备读取',
      definitionId: source.definitionId,
      connectionId: source.connectionId,
      collectorId: source.collectorId,
      target: { kind: 'node', nodeId: pairing.binding.nodeId },
    })
    await recordSource(f.json, a, '未安排的读取')
    for (const item of [source, remote])
      await f.json('PUT', root(a) + '/sources/' + item.id + '/rules/' + item.ruleId + '/schedule', {
        enabled: true,
        everySeconds: 86400,
        expectedRevision: 0,
      })
    const state = await f.json('GET', '/api/background-control')
    await f.json('POST', '/api/background-control', {
      requestId: randomUUID(),
      expectedVersion: state.version,
      action: 'pause',
      reason: '本人暂停后台',
    })
    const example = await f.json('POST', '/api/team-examples', {
      requestId: randomUUID(),
      package: (await f.json('GET', '/api/team-examples')).examples[0].package,
    })
    assert.equal((await f.api('GET', preview(a))).status, 409)
    assert.equal((await f.api('GET', preview({ id: example.teamId }))).status, 409)
    for (const team of [a, b])
      await f.json('POST', root(team) + '/lifecycle', {
        action: 'archive',
        expectedRevision: 0,
        requestId: randomUUID(),
      })
    const response = await f.api('GET', preview(a))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const first = await response.json()
    assert.equal(first.teamId, a.id)
    assert.equal(first.environment, 'online')
    assert.equal(first.backgroundPaused, true)
    assert.deepEqual(first.employees, { active: 1, paused: a.employees.length - 1 })
    assert.deepEqual(first.plans, {
      enabled: 0,
      paused: a.resources.filter((r) => r.resource.kind === 'plan').length,
    })
    assert.deepEqual(first.schedules, { platform: 1, node: 1, waitingForNode: 0, disabled: 1 })
    assert.equal(first.lifecycleRevision, 1)
    assert.ok(Number.isFinite(Date.parse(first.checkedAt)))
    assert.ok(!JSON.stringify(first).includes(source.connectionId))
    assert.deepEqual(first.needsPreparation, [])
    assert.equal((await f.api('GET', preview(a), undefined, '')).status, 401)
    assert.equal((await f.api('GET', preview(a) + '?asEmployee=' + employee.id)).status, 403)
    assert.equal((await f.api('GET', preview({ id: randomUUID() }))).status, 404)
    await peer.stop()
    const disconnected = await until(
      () => f.json('GET', preview(a)),
      (v) => v.environment === 'offline',
      'team Node disconnect',
    )
    assert.deepEqual(disconnected.schedules, {
      platform: 1,
      node: 1,
      waitingForNode: 1,
      disabled: 1,
    })
    assert.deepEqual(disconnected.needsPreparation, [
      { resourceId: employee.resourceId, title: employee.name },
    ])
    const second = await f.json('GET', preview(b))
    assert.equal(second.environment, 'unpaired')
    assert.deepEqual(second.schedules, { platform: 0, node: 0, waitingForNode: 0, disabled: 0 })

    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const writes = []
    page.on('request', (r) => {
      if (r.url().includes('/api/teams/') && r.method() !== 'GET') writes.push(r.url())
    })
    const open = async (team) => {
      await page.goto(f.base + '/#business?team=' + team.id + '&archived=yes')
      await page.getByRole('button', { name: '恢复团队', exact: true }).click()
      const panel = page.locator('[data-team-resume="' + team.id + '"]')
      await panel.locator('summary').focus()
      await page.keyboard.press('Enter')
      await panel.getByRole('button', { name: '检查恢复条件' }).click()
      return panel
    }
    const panel = await open(a)
    await panel.getByText(/周期采集：平台 1 项，Node 1 项，未启用 1 项/).waitFor()
    await panel.getByText(/1 项已启用的周期采集正在等候/).waitFor()
    await panel.getByText(/工作空间已暂停后台工作/).waitFor()
    const person = panel.getByRole('link', { name: employee.name })
    assert.equal(
      await person.getAttribute('href'),
      '#employees?team=' + a.id + '&resource=' + employee.resourceId,
    )
    if (process.env.TELOA_TEAM_RESUME_SCREENS) {
      const out = process.env.TELOA_TEAM_RESUME_SCREENS
      await mkdir(out, { recursive: true })
      for (const [label, width, height] of [
        ['desktop', 1280, 880],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await panel.screenshot({
          path: resolve(out, 'current-team-resume-' + label + '.png'),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1280, height: 880 })
    }
    await person.click()
    await page.getByText('团队执行环境离线', { exact: true }).first().waitFor()
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('resource'),
      employee.resourceId,
    )
    const again = await open(a)
    await again.getByText(/工作空间已暂停后台工作/).waitFor()
    await again.getByRole('button', { name: '团队配置历史' }).click()
    const history = page.locator('[data-team-configuration-history="' + a.id + '"]')
    await history.getByText(a.name, { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await history.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '取消', exact: true }).first().click()
    assert.ok((await f.json('GET', root(a))).archivedAt)
    const held = f.holdNextResponse('GET', preview(a))
    try {
      await open(a)
      assert.equal(await held.received, 200)
      const other = await open(b)
      await other.getByText(/周期采集：平台 0 项，Node 0 项，未启用 0 项/).waitFor()
      assert.equal(await other.getByRole('link', { name: employee.name }).count(), 0)
      await t.waitFor(() => assert.equal(held.wasCancelled(), true))
    } finally {
      held.release()
    }
    assert.deepEqual(writes, [])
    await open(a)
    await page.getByRole('button', { name: '确认恢复', exact: true }).click()
    await page.getByRole('button', { name: '归档团队', exact: true }).waitFor()
    assert.deepEqual(writes, [f.base + root(a) + '/lifecycle'])
    assert.equal((await f.api('GET', preview(a))).status, 409)
    assert.ok((await f.json('GET', root(b))).archivedAt)
    assert.equal((await f.json('GET', '/api/background-control')).paused, true)
    const progress = await f.json(
      'GET',
      root(a) + '/sources/' + source.id + '/rules/' + source.ruleId + '/progress',
    )
    assert.equal(progress.schedule.enabled, true)
    assert.equal(progress.rule.cursor, null)
    assert.deepEqual((await f.json('GET', root(a) + '/assignments')).tasks, [])
  },
)
