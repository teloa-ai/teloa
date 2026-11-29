import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { inventoryPackage, recordTeam, recordSource } from './business-fixture.mjs'

function equipmentCharts() {
  const pkg = JSON.parse(inventoryPackage().document)
  const type = pkg.resources.find((r) => r.kind === 'record-type')
  for (const [key, title, fieldType] of [
    ['site', '工段', 'text'],
    ['tags', '标签', 'list'],
    ['inspected', '检查日', 'datetime'],
    ['checked', '已检查', 'boolean'],
  ])
    type.definition.fields.push({ key, title, type: fieldType, required: false })
  const template = pkg.resources.find((r) => r.kind === 'business-view')
  const board = pkg.resources.find((r) => r.kind === 'dashboard')
  const dependency = board.dependencies[0]
  board.dependencies = []
  board.definition.cards = []
  board.definition.timeRange = { options: ['all', '7d'], default: 'all' }
  for (const [key, title, display, dimension] of [
    ['by-site', '设备分布', 'bar', { field: 'site' }],
    ['by-tags', '标签分布', 'pie', { field: 'tags', limit: 2 }],
    ['by-day', '巡检趋势', 'line', { field: 'inspected', bucket: 'day' }],
    ['by-check', '检查状态', 'table', { field: 'checked' }],
    ['by-hour', '每小时读数', 'line', { field: 'inspected', bucket: 'hour' }],
    ['by-week', '每周读数', 'bar', { field: 'inspected', bucket: 'week' }],
    ['by-month', '每月读数', 'line', { field: 'inspected', bucket: 'month' }],
    ['by-temperature', '温度分布', 'table', { field: 'temperature' }],
  ]) {
    const view = structuredClone(template)
    view.key = key
    view.title = title
    view.definition.dimension = dimension
    view.definition.timeField = 'source'
    pkg.resources.push(view)
    board.dependencies.push({ ...dependency, name: key, resource: { ...dependency.resource, key } })
    board.definition.cards.push({ view: key, title, display })
  }
  pkg.resources.push({
    kind: 'employee-template',
    source: pkg.source,
    version: pkg.version,
    key: 'viewer',
    title: '巡检员',
    description: '核对自己可见的设备',
    dependencies: [],
    definition: { duties: '核对设备', scope: '设备', needsModel: false },
  })
  return pkg
}

test('a team must declare a usable dimension for each distribution and trend', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const pkg = equipmentCharts()
  const preview = (p) =>
    f.api('POST', '/api/team-preparations/preview', {
      source: { kind: 'file', document: JSON.stringify(p) },
      target: { mode: 'new-team', name: '分组校验' },
    })
  assert.equal((await preview(pkg)).status, 200)
  for (const dimension of [
    { field: 'absent' },
    { field: 'site', bucket: 'day' },
    { field: 'inspected' },
    { field: 'site', limit: 51 },
  ]) {
    const changed = structuredClone(pkg)
    changed.resources.find((r) => r.key === 'by-site').definition.dimension = dimension
    assert.equal((await preview(changed)).status, 422)
  }
  for (const [card, display] of [
    [0, 'line'],
    [2, 'pie'],
  ]) {
    const changed = structuredClone(pkg)
    changed.resources.find((r) => r.kind === 'dashboard').definition.cards[card].display = display
    assert.equal((await preview(changed)).status, 422)
  }
})

test(
  'group totals, UTC gaps and fixed drilldowns in Firefox use all and only the visible rows',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const owner = await f.json('GET', '/api/session')
    const team = await recordTeam(f.json, '设备分组', {
      kind: 'file',
      document: JSON.stringify(equipmentCharts()),
    })
    const root = '/api/teams/' + team.id,
      id = (key) => team.resources.find((r) => r.resource.key === key).id
    const boardPath = root + '/dashboards/' + id('equipment-board')
    const a = await recordSource(f.json, team, '工段一'),
      b = await recordSource(f.json, team, '工段二')
    const at = '2026-09-20T12:00:00.000Z'
    const reading = (externalId, fields, revision = '1') => ({
      externalId,
      eventKey: 'reading',
      revision,
      order: revision,
      occurredAt: at,
      withdrawn: false,
      fields: { code: externalId, temperature: 25, ...fields },
    })
    const equipment = Array.from({ length: 64 }, (_, i) =>
      reading('设备-' + i, {
        ...(i < 63 ? { site: i < 58 ? '甲' : '乙', checked: i % 2 === 0 } : {}),
        tags: i < 62 ? ['巡视', '工段甲', '巡视'] : i === 62 ? ['复核'] : [],
        inspected:
          i < 40
            ? '2026-09-17T01:00:00+02:00'
            : i < 62
              ? '2026-09-17T03:00:00+02:00'
              : i === 62
                ? at
                : '2026-09-20T12:00:00',
      }),
    )
    const commit = (feed, batchKey, cursor, nextCursor, readings, gaps = []) =>
      f.ctx.businessRecords.commitPage(
        owner,
        team.id,
        feed.id,
        feed.ruleId,
        { kind: 'platform' },
        {
          batchKey,
          cursor,
          nextCursor,
          readings,
          gaps,
          coverage: { from: '2026-09-01T00:00:00Z', to: '2026-10-01T00:00:00Z' },
        },
      )
    await commit(
      a,
      'a-1',
      null,
      'one',
      [...equipment, reading('过滤温度', { temperature: 48, site: '过滤值' })],
      [
        {
          period: { from: '2026-09-18T00:00:00Z', to: '2026-09-18T23:59:59Z' },
          reason: 'history-expired',
        },
      ],
    )
    await commit(b, 'b-1', null, 'one', [
      reading('另一来源', { site: '甲', checked: false, inspected: at, tags: ['巡视', '工段乙'] }),
    ])
    const query = new URLSearchParams({ range: '7d', rangeAt: at })
    const read = (extra = {}) =>
      f.json(
        'GET',
        boardPath + '?' + new URLSearchParams({ ...Object.fromEntries(query), ...extra }),
      )
    const board = await read()
    const [site, tags, day, checked] = board.cards.map((c) => c.view)
    assert.equal(site.count, 65)
    const asPairs = (v) => v.groups.rows.map(({ value, count }) => [value, count])
    assert.deepEqual(asPairs(site), [
      ['甲', 59],
      ['乙', 5],
    ])
    assert.equal(site.groups.missing, 1)
    assert.deepEqual(asPairs(tags), [
      ['巡视', 63],
      ['工段甲', 62],
    ])
    assert.deepEqual([tags.groups.total, tags.groups.missing, tags.groups.membership], [4, 1, true])
    assert.deepEqual(asPairs(day), [
      ['2026-09-16T00:00:00Z', 40],
      ['2026-09-17T00:00:00Z', 22],
      ['2026-09-20T00:00:00Z', 2],
    ])
    assert.equal(day.groups.missing, 1)
    assert.deepEqual(asPairs(checked), [
      [false, 32],
      [true, 32],
    ])
    assert.deepEqual(asPairs(board.cards[4].view), [
      ['2026-09-16T23:00:00Z', 40],
      ['2026-09-17T01:00:00Z', 22],
      ['2026-09-20T12:00:00Z', 2],
    ])
    assert.deepEqual(asPairs(board.cards[5].view), [['2026-09-14T00:00:00Z', 64]])
    assert.deepEqual(asPairs(board.cards[6].view), [['2026-09-01T00:00:00Z', 64]])
    assert.deepEqual(asPairs(board.cards[7].view), [[25, 65]])
    const settingsPath = root + '/resources/' + board.id + '/presentation/preview'
    const originalCards = team.resources.find((r) => r.id === board.id).resource.definition.cards
    const previewChart = (display) =>
      f.api('POST', settingsPath, {
        expectedRevision: 0,
        settings: {
          kind: 'dashboard',
          cards: originalCards.map((c, i) => (i === 0 ? { ...c, display } : c)),
        },
      })
    assert.equal((await previewChart('pie')).status, 200)
    assert.equal((await previewChart('line')).status, 422)
    assert.equal((await read()).cards[0].display, 'bar')
    const drill = (view, key, extra = {}) =>
      root +
      '/views/' +
      view.viewId +
      '?' +
      new URLSearchParams({
        ...Object.fromEntries(query),
        through: board.through,
        viewRevision: String(view.viewRevision),
        typeRevision: String(view.typeRevision),
        group: key,
        ...extra,
      })
    const key = site.groups.rows[0].key
    assert.match(key, /^[a-f0-9]{64}$/)
    const first = await f.json('GET', drill(site, key))
    const second = await f.json('GET', drill(site, key, { before: first.nextBefore }))
    assert.equal(first.count, 59)
    assert.equal(first.rows.length, 50)
    assert.equal(second.rows.length, 9)
    assert.equal(new Set([...first.rows, ...second.rows].map((row) => row.factId)).size, 59)
    assert.equal(first.selectedGroup.value, '甲')
    assert.deepEqual(
      (await f.json('GET', drill(day, 'missing'))).rows.map((r) => r.externalId),
      ['设备-63'],
    )
    assert.equal((await f.json('GET', drill(tags, tags.groups.rows[0].key))).count, 63)
    assert.equal((await f.api('GET', boardPath + '?group=' + key)).status, 400)
    assert.equal((await f.api('GET', drill(site, 'wrong'))).status, 400)
    assert.equal(
      (await f.api('GET', root + '/record-types/' + id('equipment') + '?group=' + key)).status,
      400,
    )

    const staff = team.employees[0].id,
      grants = root + '/employees/' + staff + '/record-grants'
    const grant = await f.json('POST', grants, {
      recordTypeId: id('equipment'),
      sourceId: b.id,
      evidence: false,
    })
    const restricted = await read({ asEmployee: staff })
    assert.deepEqual(asPairs(restricted.cards[0].view), [['甲', 1]])
    assert.equal(restricted.cards[0].view.groups.missing, 0)
    assert.equal((await f.json('GET', drill(site, key, { asEmployee: staff }))).count, 1)
    await f.json('DELETE', grants + '/' + grant.id)
    const revoked = await f.json('GET', drill(site, key, { asEmployee: staff }))
    assert.deepEqual(revoked.rows, [])
    assert.equal(revoked.selectedGroup, undefined)
    assert.deepEqual((await read({ asEmployee: staff })).cards[0].view.groups.rows, [])

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    f.closePeers(() => browser.close())
    const c = await browser.newContext({
      locale: 'zh-CN',
      timezoneId: 'America/New_York',
      viewport: { width: 1366, height: 900 },
    })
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
    await page.goto(
      f.base + '/#business?team=' + team.id + '&section=dashboards&board=' + board.id + '&' + query,
    )
    const card = page.locator('[data-widget="' + site.viewId + '"]')
    const distribution = card.getByRole('table', { name: '设备分布' }),
      selected = distribution.getByRole('link', { name: '甲 · 59' })
    await selected.waitFor()
    assert.equal(await card.locator('[data-typed-bars] li').count(), 2)
    const trend = page.locator('[data-widget="' + day.viewId + '"]')
    assert.equal(await trend.locator('[data-typed-trend] polyline').count(), 1)
    assert.equal(await trend.locator('[data-typed-trend] circle').count(), 1)
    await trend.getByRole('rowheader', { name: /9月16日/ }).waitFor()
    assert.equal(await page.locator('[data-typed-view="pie"] svg circle').count(), 2)
    async function sample(viewport) {
      if (!process.env.TELOA_UI_EVIDENCE) return
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await card.locator('[data-typed-view]').screenshot({
        animations: 'disabled',
        path: resolve(
          process.env.TELOA_UI_EVIDENCE,
          'current-business-groups-' + viewport + '.png',
        ),
      })
    }
    await sample('desktop')
    await selected.focus()
    await page.keyboard.press('Enter')
    const ledger = page.locator('[data-business-ledger]')
    await ledger.locator('[data-selected-group]').filter({ hasText: '甲' }).waitFor()
    assert.equal(await ledger.locator('tbody tr[data-record]').count(), 50)
    const saved = page.url()
    await commit(a, 'a-2', 'one', 'two', [
      {
        ...equipment[0],
        eventKey: 'moved-section',
        order: '2',
        revision: '2',
        fields: { ...equipment[0].fields, site: '乙' },
      },
    ])
    await page.reload()
    await ledger.locator('[data-view-count]').filter({ hasText: '59' }).waitFor()
    assert.equal(page.url(), saved)
    await ledger.getByRole('button', { name: '返回看板' }).click()
    await selected.waitFor()
    await page.getByRole('button', { name: '手动刷新', exact: true }).click()
    // Manual refresh also moves the live range forward. The all-time option keeps this synthetic history visible.
    await page.getByRole('radio', { name: '全部时间' }).click()
    await distribution.getByRole('link', { name: '甲 · 58' }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await card.evaluate((el) => el.getBoundingClientRect().width <= 390))
    await sample('narrow')
    await distribution.getByRole('link', { name: '未提供工段 · 1' }).click()
    await ledger.getByText('设备-63', { exact: true }).first().waitFor()
    assert.equal(await ledger.locator('tr[data-record]').count(), 1)
  },
)
