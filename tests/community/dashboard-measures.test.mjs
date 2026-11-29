import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { inventoryPackage, recordTeam, recordSource } from './business-fixture.mjs'

function measuredEquipment() {
  const pkg = JSON.parse(inventoryPackage().document)
  const type = pkg.resources.find((r) => r.kind === 'record-type')
  for (const [key, title, fieldType] of [
    ['reading', '净读数', 'number'],
    ['wide', '大读数', 'number'],
    ['labels', '分类', 'list'],
    ['day', '日期', 'datetime'],
  ])
    type.definition.fields.push({ key, title, type: fieldType, required: false })
  const base = pkg.resources.find((r) => r.kind === 'business-view')
  const board = pkg.resources.find((r) => r.kind === 'dashboard'),
    ref = board.dependencies[0]
  const sum = { id: 'net', label: '净读数合计', aggregation: 'sum', field: 'reading' }
  base.definition.measures = [sum]
  board.definition.cards = [{ title: '设备净读数', view: ref.name, display: 'number' }]
  const statistics = [
    sum,
    ...[
      ['avg', '平均读数'],
      ['min', '最低读数'],
      ['max', '最高读数'],
    ].map(([aggregation, label]) => ({ id: aggregation, aggregation, label, field: 'reading' })),
  ]
  for (const [key, title, display, measures, dimension] of [
    ['by-label', '分类统计', 'bar', statistics, { field: 'labels' }],
    ['share', '分类占比', 'pie', [sum], { field: 'labels' }],
    ['by-day', '每日净读数', 'line', [sum], { field: 'day', bucket: 'day' }],
    [
      'wide-total',
      '大读数汇总',
      'number',
      [{ ...sum, id: 'wide', label: '大读数合计', field: 'wide' }],
    ],
    ['population', '样本数量', 'number', [{ id: 'rows', label: '匹配数量', aggregation: 'count' }]],
  ]) {
    const view = structuredClone(base)
    view.key = key
    view.title = title
    view.definition.measures = measures
    if (dimension) view.definition.dimension = dimension
    pkg.resources.push(view)
    board.dependencies.push({ ...ref, name: key, resource: { ...ref.resource, key } })
    board.definition.cards.push({ title, view: key, display })
  }
  pkg.resources.push({
    kind: 'employee-template',
    source: pkg.source,
    version: pkg.version,
    key: 'checker',
    title: '核对员',
    description: '核对设备',
    dependencies: [],
    definition: { duties: '核对读数', scope: '设备', needsModel: false },
  })
  return pkg
}

test('team package preview validates quantitative field types, unique measures and chart shape', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const preview = (p) =>
    f.api('POST', '/api/team-preparations/preview', {
      source: { kind: 'file', document: JSON.stringify(p) },
      target: { mode: 'new-team', name: '预检' },
    })
  const pkg = measuredEquipment()
  assert.equal((await preview(pkg)).status, 200)
  const sum = pkg.resources.find((r) => r.key === 'warm-items').definition.measures[0]
  for (const measures of [
    [{ ...sum, field: 'code' }],
    [{ ...sum, field: 'absent' }],
    [{ ...sum, aggregation: 'median' }],
    [{ id: 'n', label: '计数', aggregation: 'count', field: 'reading' }],
    [sum, { ...sum, aggregation: 'max' }],
    [],
    Array.from({ length: 5 }, (_, i) => ({ ...sum, id: 'm' + i })),
  ]) {
    const changed = structuredClone(pkg)
    changed.resources.find((r) => r.key === 'warm-items').definition.measures = measures
    assert.equal((await preview(changed)).status, 422, JSON.stringify(measures))
  }
  for (const display of ['number', 'pie']) {
    const changed = structuredClone(pkg)
    changed.resources.find((r) => r.kind === 'dashboard').definition.cards[1].display = display
    assert.equal((await preview(changed)).status, 422)
  }
  const team = await recordTeam(f.json, '已有设备定义', inventoryPackage())
  const view = structuredClone(pkg.resources.find((r) => r.key === 'warm-items'))
  view.key = 'external-record-measure'
  const ref = { kind: view.kind, source: view.source, key: view.key, version: view.version }
  const addView = () =>
    f.api('POST', '/api/team-preparations/preview', {
      source: { kind: 'file', document: JSON.stringify({ ...pkg, resources: [view] }) },
      target: { mode: 'add-resources', teamId: team.id, selected: [ref] },
    })
  assert.equal((await addView()).status, 422)
  view.definition.measures[0].field = 'temperature'
  const available = await addView()
  assert.equal(available.status, 200)
  assert.deepEqual((await available.json()).missing, [])
})

test(
  'fixed, authorized measures distinguish missing, zero, signed and very large readings in the workbench',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const owner = await f.json('GET', '/api/session')
    const team = await recordTeam(f.json, '量化设备', {
      kind: 'file',
      document: JSON.stringify(measuredEquipment()),
    })
    const type = team.resources.find((r) => r.resource.kind === 'record-type').id
    const boardId = team.resources.find((r) => r.resource.kind === 'dashboard').id
    const root = '/api/teams/' + team.id,
      boardPath = root + '/dashboards/' + boardId
    const feed = await recordSource(f.json, team, '南厂'),
      other = await recordSource(f.json, team, '北厂')
    const reading = (externalId, fields, revision = '1') => ({
      externalId,
      eventKey: 'snapshot-' + revision,
      revision,
      order: revision,
      withdrawn: false,
      occurredAt: '2026-09-01T12:00:00Z',
      fields: { code: externalId, temperature: 25, ...fields },
    })
    const commit = (source, cursor, nextCursor, readings) =>
      f.ctx.businessRecords.commitPage(
        owner,
        team.id,
        source.id,
        source.ruleId,
        { kind: 'platform' },
        {
          batchKey: source.id + '-' + nextCursor,
          cursor,
          nextCursor,
          readings,
          gaps: [],
          coverage: { from: '2026-09-01T00:00:00Z', to: '2026-09-30T23:59:59Z' },
        },
      )
    const firstDay = '2026-09-01T12:00:00Z',
      secondDay = '2026-09-02T12:00:00Z',
      thirdDay = '2026-09-03T12:00:00Z'
    const measurements = Array.from({ length: 50 }, (_, i) =>
      reading('泵-' + i, {
        reading: 2.5,
        labels: ['甲', '甲'],
        day: firstDay,
        ...(i < 2 ? { wide: 1e308 } : {}),
      }),
    )
    await commit(feed, null, 'one', [
      ...measurements,
      reading('负数', { reading: -125, labels: ['乙', '共用'], day: thirdDay }),
      reading('零', { reading: 0, labels: ['零'] }),
      reading('无读数', { labels: ['待测'], day: secondDay }),
      reading('无分类', { reading: 10 }),
      reading('过滤行', { temperature: 48, reading: 9000, labels: ['隐藏'] }),
    ])
    await commit(other, null, 'one', [reading('北厂泵', { reading: 90, labels: ['丙'] })])
    const board = await f.json('GET', boardPath)
    const [scalar, grouped, share, trend, wide, population] = board.cards.map((c) => c.view)
    const val = (view) => view.measures.map(({ value, samples }) => [value, samples])
    assert.equal(scalar.count, 55)
    assert.equal(scalar.rows.length, 1)
    assert.deepEqual(val(scalar), [['100', 54]])
    assert.deepEqual(val(population), [['55', 55]])
    const huge = '2' + '0'.repeat(308)
    assert.deepEqual(val(wide), [[huge, 2]])
    assert.deepEqual(
      val(grouped).map(([v, n]) => [Number(v), n]),
      [
        [100, 54],
        [100 / 54, 54],
        [-125, 54],
        [90, 54],
      ],
    )
    const group = (view, value) => view.groups.rows.find((row) => row.value === value)
    assert.deepEqual(
      group(grouped, '甲').values.map((i) => i.value),
      ['125', '2.5', '2.5', '2.5'],
    )
    assert.equal(group(grouped, '甲').count, 50)
    assert.deepEqual(group(share, '零').values, [{ value: '0', samples: 1 }])
    assert.deepEqual(group(share, '待测').values, [{ value: null, samples: 0 }])
    assert.deepEqual(share.groups.missingValues, [{ value: '10', samples: 1 }])
    assert.deepEqual(
      trend.groups.rows.map((r) => r.values[0].value),
      ['125', null, '-125'],
    )
    assert.ok(!group(share, '隐藏'))
    function drill(view, extra = {}) {
      return (
        root +
        '/views/' +
        view.viewId +
        '?' +
        new URLSearchParams({
          through: board.through,
          viewRevision: String(view.viewRevision),
          typeRevision: String(view.typeRevision),
          ...extra,
        })
      )
    }
    const before = await f.json('GET', drill(scalar))
    assert.equal(before.rows.length, 50)
    const next = await f.json('GET', drill(scalar, { before: before.nextBefore }))
    assert.equal(next.rows.length, 5)
    assert.deepEqual(val(next), val(scalar))
    assert.deepEqual(val(await f.json('GET', drill(share, { group: 'missing' }))), [['10', 1]])
    const staff = team.employees[0].id,
      grants = root + '/employees/' + staff + '/record-grants'
    const grant = await f.json('POST', grants, {
      recordTypeId: type,
      sourceId: other.id,
      evidence: false,
    })
    const employee = await f.json('GET', boardPath + '?asEmployee=' + staff)
    assert.deepEqual(val(employee.cards[0].view), [['90', 1]])
    await f.json('DELETE', grants + '/' + grant.id)
    assert.deepEqual(val(await f.json('GET', drill(scalar, { asEmployee: staff }))), [[null, 0]])
    const preview = await f.api('POST', root + '/resources/' + boardId + '/presentation/preview', {
      expectedRevision: 0,
      settings: {
        kind: 'dashboard',
        cards: team.resources
          .find((r) => r.id === boardId)
          .resource.definition.cards.map((c, i) => (i === 1 ? { ...c, display: 'pie' } : c)),
      },
    })
    assert.equal(preview.status, 422)

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    f.closePeers(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    assert.equal(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    await page.goto(f.base + '/#business?team=' + team.id + '&section=dashboards&board=' + boardId)
    const widget = (view) => page.locator('[data-widget="' + view.viewId + '"]')
    const chart = widget(grouped),
      table = chart.getByRole('table', { name: '分类统计' })
    await table.getByRole('rowheader', { name: '甲 · 50' }).waitFor()
    assert.equal(await chart.locator('[data-typed-series]').count(), 4)
    assert.equal(
      await table
        .getByRole('row', { name: /待测/ })
        .locator('[data-measure="avg"] span')
        .innerText(),
      '—',
    )
    assert.equal(
      await table
        .getByRole('row', { name: /零 · 1/ })
        .locator('[data-measure="avg"] span')
        .innerText(),
      '0',
    )
    const negatives = await chart
      .locator('[data-typed-series="net"] li')
      .filter({ hasText: '乙' })
      .locator('i')
      .evaluate((el) => ({ left: el.style.marginLeft, width: el.style.width }))
    assert.equal(negatives.left, '0%')
    assert.ok(parseFloat(negatives.width) > 0)
    assert.equal(await widget(trend).locator('polyline').count(), 0)
    assert.equal(await widget(trend).locator('svg circle').count(), 2)
    assert.equal(await widget(share).locator('svg circle').count(), 2)
    assert.equal(
      (await widget(wide).locator('[data-measure="wide"] strong').innerText()).replaceAll(',', ''),
      huge,
    )
    const sample = async (viewport) => {
      if (!process.env.TELOA_UI_EVIDENCE) return
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      if (viewport === 'desktop')
        await writeFile(
          resolve(process.env.TELOA_UI_EVIDENCE, 'measure-chart.json'),
          JSON.stringify({
            measures: grouped.measures.map(({ id, label, aggregation }) => ({
              id,
              label,
              aggregation,
              fieldType: 'number',
            })),
            rows: grouped.groups.rows.map((r) => ({
              dimension: r.value,
              label: r.value,
              values: r.values.map((v) => (v.value === null ? null : Number(v.value))),
            })),
          }),
        )
      const series = chart.locator('[data-typed-series="net"]')
      await series.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }))
      await page.waitForFunction(() => {
        const el = globalThis.document.querySelector('[data-typed-series="net"]')
        if (!el) return false
        const box = el.getBoundingClientRect(),
          x = box.left + box.width / 2
        return [box.top + 2, box.bottom - 2].every((y) =>
          el.contains(el.ownerDocument.elementFromPoint(x, y)),
        )
      })
      await series.screenshot({
        animations: 'disabled',
        path: resolve(
          process.env.TELOA_UI_EVIDENCE,
          'current-business-measures-' + viewport + '.png',
        ),
      })
    }
    await sample('desktop')
    const link = table.getByRole('link', { name: '甲 · 50' })
    await link.focus()
    await page.keyboard.press('Enter')
    const ledger = page.locator('[data-business-ledger]')
    await ledger.locator('[data-measure="net"] strong').filter({ hasText: '125' }).waitFor()
    assert.equal(await ledger.locator('tr[data-record]').count(), 50)
    await commit(feed, 'one', 'two', [
      reading('泵-0', { reading: -20, labels: ['新'], day: firstDay }, '2'),
    ])
    await page.reload()
    await ledger.locator('[data-measure="net"] strong').filter({ hasText: '125' }).waitFor()
    assert.equal((await f.json('GET', boardPath)).cards[0].view.measures[0].value, '77.5')
    await ledger.getByRole('button', { name: '返回看板' }).click()
    await link.waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await chart.evaluate((el) => el.getBoundingClientRect().width <= 390))
    await sample('narrow')
    await widget(scalar).getByRole('link', { name: '净读数合计 · 100' }).click()
    await ledger.locator('[data-measure="net"] strong').filter({ hasText: '100' }).waitFor()
  },
)
