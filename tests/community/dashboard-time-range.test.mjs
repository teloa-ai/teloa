import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { teamPackage } from '../../packages/teloa/protocol/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { inventoryPackage, recordTeam, recordSource } from './business-fixture.mjs'

function datedEquipment() {
  const pkg = JSON.parse(inventoryPackage().document)
  const type = pkg.resources.find((r) => r.kind === 'record-type')
  type.definition.fields.push({
    key: 'inspected',
    title: '检查时间',
    type: 'datetime',
    required: false,
  })
  const source = pkg.resources.find((r) => r.kind === 'business-view')
  source.definition.timeField = 'source'
  const dashboard = pkg.resources.find((r) => r.kind === 'dashboard')
  dashboard.definition.cards[0].title = '来源发生时间'
  for (const [key, title, field] of [
    ['observed', '平台接收时间', 'observed'],
    ['inspected', '设备检查时间', { field: 'inspected' }],
    ['full', '所有匹配设备', null],
  ]) {
    const view = structuredClone(source)
    view.key = key
    view.title = title
    if (field) view.definition.timeField = field
    else delete view.definition.timeField
    pkg.resources.push(view)
    const dependency = structuredClone(dashboard.dependencies[0])
    dependency.name = key
    dependency.resource.key = key
    dashboard.dependencies.push(dependency)
    dashboard.definition.cards.push({ view: key, title, display: 'count' })
  }
  dashboard.definition.timeRange = { options: ['24h', '7d', '30d', 'all'], default: '7d' }
  pkg.resources.push({
    kind: 'employee-template',
    source: pkg.source,
    version: pkg.version,
    key: 'viewer',
    title: '设备观察员',
    description: '核对获准的设备读数',
    dependencies: [],
    definition: { duties: '核对设备', scope: '设备', needsModel: false },
  })
  return pkg
}
test('dated board windows validate the available ranges, default and referenced datetime fields', async (t) => {
  const pkg = datedEquipment(),
    board = pkg.resources.find((r) => r.kind === 'dashboard')
  assert.ok(teamPackage.safeParse(pkg).success)
  for (const timeRange of [
    { options: ['7d', '7d'], default: '7d' },
    { options: ['7d'], default: 'all' },
    { options: ['8d'], default: '8d' },
  ]) {
    assert.equal(
      teamPackage.safeParse({
        ...pkg,
        resources: [{ ...board, definition: { ...board.definition, timeRange } }],
      }).success,
      false,
    )
  }
  const f = await protocolFixture(t, { pairAssistant: false })
  async function preview(p) {
    return f.api('POST', '/api/team-preparations/preview', {
      source: { kind: 'file', document: JSON.stringify(p) },
      target: { mode: 'new-team', name: '范围核对' },
    })
  }
  const typed = pkg.resources.find((r) => r.key === 'inspected')
  typed.definition.timeField = { field: 'temperature' }
  const wrong = await preview(pkg)
  assert.equal(wrong.status, 422)
  typed.definition.timeField = { field: 'inspected' }
  board.definition.cards = board.definition.cards.filter((c) => c.view === 'full')
  assert.equal((await preview(pkg)).status, 422)
})

test(
  'time filters, pinned drills and explicit source gaps follow the visible records in Firefox',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const owner = await f.json('GET', '/api/session')
    const team = await recordTeam(f.json, '设备时间', {
      kind: 'file',
      document: JSON.stringify(datedEquipment()),
    })
    const teamRoot = '/api/teams/' + team.id
    const resourceId = (key) => team.resources.find((r) => r.resource.key === key).id
    const boardPath = teamRoot + '/dashboards/' + resourceId('equipment-board')
    const a = await recordSource(f.json, team, '工段甲'),
      b = await recordSource(f.json, team, '工段乙')
    const base = Date.now()
    const hours = (h) => new Date(base + h * 3600000).toISOString()
    const pageInput = (id, at, checked, temp = 25) => ({
      externalId: id,
      eventKey: 'reading',
      revision: '1',
      order: '1',
      occurredAt: at,
      withdrawn: false,
      fields: { code: id, temperature: temp, ...(checked ? { inspected: checked } : {}) },
    })
    const collect = (feed, readings, gaps = []) =>
      f.ctx.businessRecords.commitPage(
        owner,
        team.id,
        feed.id,
        feed.ruleId,
        { kind: 'platform' },
        {
          batchKey: 'initial',
          cursor: null,
          nextCursor: 'one',
          readings,
          gaps,
          coverage: { from: hours(-24 * 40), to: hours(24) },
        },
      )
    await collect(
      a,
      [
        pageInput('当日设备', hours(-2), hours(-24 * 9)),
        pageInput('周内设备', hours(-48), hours(-1)),
        pageInput('较早设备', hours(-24 * 14), null),
        pageInput('未来设备', hours(72), hours(72)),
        pageInput('未知时间', null, '2024-01-16T00:00:00'),
        pageInput('温度超出范围', null, null, 48),
      ],
      [{ period: { from: hours(-24 * 29), to: hours(-24 * 26) }, reason: 'history-expired' }],
    )
    await collect(b, [pageInput('另一工段', hours(-3), hours(-4))])
    const anchor = new Date().toISOString()
    const read = (range, at = anchor, extra = {}) =>
      f.json('GET', boardPath + '?' + new URLSearchParams({ range, rangeAt: at, ...extra }))
    const daily = await read('24h')
    assert.deepEqual(daily.timeRange, {
      options: ['24h', '7d', '30d', 'all'],
      selected: '24h',
      at: anchor,
    })
    assert.deepEqual(
      daily.cards.map((c) => c.view.count),
      [2, 6, 2, 6],
    )
    assert.deepEqual(
      daily.cards.map((c) => c.view.timeWindow?.missingTimes),
      [1, 0, 2, undefined],
    )
    assert.deepEqual(
      daily.cards.map((c) => c.timeBound),
      [true, true, true, false],
    )
    assert.equal(daily.cards[0].view.coverage.state, 'covered')
    assert.equal((await read('30d')).cards[0].view.coverage.state, 'partial')
    assert.equal((await read('all')).cards[0].view.count, 6)
    assert.equal((await f.api('GET', boardPath + '?range=90d')).status, 400)
    assert.equal((await f.api('GET', boardPath + '?range=7d&rangeAt=invalid')).status, 400)
    assert.equal((await f.json('GET', boardPath)).timeRange.selected, '7d')
    const beforeRepair = await read('24h', hours(-24 * 27))
    assert.equal(beforeRepair.cards[0].view.coverage.state, 'partial')
    await f.ctx.businessRecords.commitPage(
      owner,
      team.id,
      a.id,
      a.ruleId,
      { kind: 'platform' },
      {
        batchKey: 'recovered-day',
        cursor: 'one',
        nextCursor: 'repaired',
        readings: [],
        gaps: [],
        coverage: { from: hours(-24 * 28), to: hours(-24 * 27) },
      },
    )
    assert.equal((await read('24h', hours(-24 * 27))).cards[0].view.coverage.state, 'covered')
    assert.equal(
      (await read('24h', hours(-24 * 27), { through: beforeRepair.through })).cards[0].view.coverage
        .state,
      'partial',
    )
    assert.equal((await read('30d')).cards[0].view.coverage.state, 'partial')
    const staff = team.employees[0].id
    const grantPath = teamRoot + '/employees/' + staff + '/record-grants'
    const grant = await f.json('POST', grantPath, {
      recordTypeId: resourceId('equipment'),
      sourceId: b.id,
      evidence: false,
    })
    const viewer = { asEmployee: staff }
    assert.equal((await read('24h', hours(-240), viewer)).cards[0].view.count, 0)
    assert.equal((await read('24h', hours(-24 * 60), viewer)).cards[0].view.count, null)
    const one = (await read('24h', anchor, viewer)).cards[0].view
    assert.equal(one.count, 1)
    assert.equal(one.timeWindow.missingTimes, 0)
    const restricted =
      teamRoot +
      '/views/' +
      one.viewId +
      '?' +
      new URLSearchParams({
        ...viewer,
        range: '24h',
        rangeAt: anchor,
        through: daily.through,
        viewRevision: String(one.viewRevision),
        typeRevision: String(one.typeRevision),
      })
    assert.deepEqual(
      (await f.json('GET', restricted)).rows.map((r) => r.externalId),
      ['另一工段'],
    )
    await f.json('DELETE', grantPath + '/' + grant.id)
    assert.deepEqual((await f.json('GET', restricted)).rows, [])

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    f.closePeers(() => browser.close())
    const c = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    assert.equal(
      (
        await c.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await c.newPage()
    page.setDefaultTimeout(12000)
    const url =
      f.base +
      '/#business?team=' +
      team.id +
      '&section=dashboards&board=' +
      resourceId('equipment-board')
    await page.goto(url)
    const range = page.getByRole('radiogroup', { name: '时间范围' }),
      card = page.locator('[data-widget="' + resourceId('warm-items') + '"]')
    await range.getByRole('radio', { checked: true }).waitFor()
    await card.getByRole('link', { name: '来源发生时间 · 3' }).waitFor()
    await page.getByText('不随时间范围变化', { exact: true }).waitFor()
    await range.getByRole('radio', { checked: true }).focus()
    await page.keyboard.press('ArrowLeft')
    const two = card.getByRole('link', { name: '来源发生时间 · 2' })
    await two.waitFor()
    assert.ok(
      await range
        .getByRole('radio', { name: /24/, checked: true })
        .evaluate((el) => el === el.ownerDocument.activeElement),
    )
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await range.screenshot({
        animations: 'disabled',
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-business-range-desktop.png'),
      })
    }
    const pinned = await two.getAttribute('href')
    const query = new URLSearchParams(pinned.split('?')[1])
    assert.equal(query.get('range'), '24h')
    assert.ok(query.get('rangeAt'))
    await two.click()
    const ledger = page.locator('[data-business-ledger]')
    await ledger.locator('tr[data-record]').first().waitFor()
    assert.deepEqual(
      (await ledger.locator('tbody tr td:first-child').allTextContents()).sort(),
      ['当日设备', '另一工段'].sort(),
    )
    await ledger
      .locator('[data-missing-times]')
      .filter({ hasText: /1 条记录/ })
      .waitFor()
    await f.ctx.businessRecords.commitPage(
      owner,
      team.id,
      b.id,
      b.ruleId,
      { kind: 'platform' },
      {
        batchKey: 'newer-daily',
        cursor: 'one',
        nextCursor: 'two',
        readings: [pageInput('补到的日内设备', hours(-8), hours(-8))],
        gaps: [],
        coverage: null,
      },
    )
    await page.reload()
    await ledger.locator('tr[data-record]').first().waitFor()
    assert.equal(await ledger.locator('tr[data-record]').count(), 2)
    await ledger.getByRole('button', { name: '返回看板' }).click()
    await two.waitFor()
    await page.getByRole('button', { name: '手动刷新', exact: true }).click()
    await card.getByRole('link', { name: '来源发生时间 · 3' }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    const select = page.getByRole('combobox', { name: '时间范围' })
    await select.selectOption('7d')
    await card.getByRole('link', { name: '来源发生时间 · 4' }).waitFor()
    assert.equal(await range.isVisible(), false)
    if (process.env.TELOA_UI_EVIDENCE)
      await select.screenshot({
        animations: 'disabled',
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-business-range-narrow.png'),
      })
  },
)
