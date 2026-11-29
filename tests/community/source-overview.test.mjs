import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { inventoryPackage, recordSource, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'source rows count current records and distinguish observations from successful empty or repeated reads',
  { timeout: 90000 },
  async (t) => {
    const { ctx, base, json } = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const period = { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' }
    const initial = {
      eventKey: 'reading-1',
      revision: '1',
      order: '1',
      record: { id: 'meter-1', tag: '一号表', temp: 25, when: period.from },
    }
    const changed = {
      ...initial,
      eventKey: 'reading-2',
      revision: '2',
      order: '2',
      record: { ...initial.record, temp: 30 },
    }
    const withdrawn = {
      ...initial,
      eventKey: 'withdrawal',
      revision: '3',
      order: '3',
      record: { ...initial.record, withdrawn: true },
    }
    const first = [
      initial,
      { ...initial, eventKey: 'second-meter', record: { ...initial.record, id: 'meter-2' } },
    ]
    const pages = [first, [], [initial], [changed], [withdrawn]]
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://fixture.invalid')
      const index = Number(url.searchParams.get('cursor') ?? 0)
      const items = url.pathname === '/empty' ? [] : pages[index]
      if (!items || req.method !== 'GET') return res.writeHead(404).end()
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          format: 'teloa.changes/v1',
          batchKey: String(index),
          nextCursor: String(index + 1),
          hasMore: false,
          coverage: period,
          gaps: index === 1 ? [{ reason: 'incomplete-range', period }] : [],
          items,
        }),
      )
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise((done) => server.close(done)))
    const remote = 'http://127.0.0.1:' + server.address().port
    const team = await recordTeam(json, '设备巡检', inventoryPackage())
    const other = await recordTeam(json, '独立复核', inventoryPackage())
    const path = (team) => '/api/teams/' + team.id + '/sources'
    const list = async (team) => (await json('GET', path(team))).sources
    const sync = (team, source) =>
      json('POST', path(team) + '/' + source.id + '/rules/' + source.ruleId + '/sync')
    assert.deepEqual(await list(team), [])
    const active = await recordSource(json, team, '机房设备', remote + '/meters')
    const empty = await recordSource(json, team, '备用设备', remote + '/empty')
    const independent = await recordSource(json, other, '机房设备', remote + '/meters')
    const row = async (source) => (await list(team)).find((r) => r.id === source.id)
    assert.deepEqual(
      (await list(team)).map((r) => [r.currentRecordCount, r.lastReceivedAt, r.lastSuccess]),
      [
        [0, null, null],
        [0, null, null],
      ],
    )
    // Two distinct receptions can share the same wall-clock time. Only the fact position orders them.
    await ctx.database.pool.query(
      "ALTER TABLE business_source_facts ALTER COLUMN observed_at SET DEFAULT TIMESTAMPTZ '2026-06-10T12:00:02Z'",
    )
    const firstPage = await sync(team, active)
    assert.equal(firstPage.factIds.length, 2)
    const received = await row(active)
    assert.equal(received.currentRecordCount, 2)
    assert.equal(received.recordTypeTitle, '设备读数')
    assert.equal(received.lastReceivedAt, '2026-06-10T12:00:02.000Z')
    await sync(team, empty)
    assert.equal((await row(empty)).lastReceivedAt, null)
    await sync(other, independent)
    const otherRows = await list(other)
    assert.deepEqual(
      otherRows.map((r) => [r.id, r.currentRecordCount]),
      [[independent.id, 2]],
    )
    for (const expectedIds of [[], [firstPage.factIds[0]]]) {
      // Make a newly recorded successful check distinguishable even if the system clock repeats.
      const previousSuccess = '2000-01-01T00:00:00.000Z'
      await ctx.database.pool.query('UPDATE business_sync_rules SET last_success=$1 WHERE id=$2', [
        previousSuccess,
        active.ruleId,
      ])
      const poll = await sync(team, active)
      assert.deepEqual(poll.factIds, expectedIds)
      const current = await row(active)
      assert.equal(current.currentRecordCount, 2)
      assert.equal(current.lastReceivedAt, received.lastReceivedAt)
      assert.equal(current.cursor, poll.cursor)
      assert.ok(Number.isFinite(Date.parse(current.lastSuccess)))
      assert.notEqual(current.lastSuccess, previousSuccess)
    }
    const change = await sync(team, active)
    assert.equal(change.factIds.length, 1)
    assert.ok(!firstPage.factIds.includes(change.factIds[0]))
    const corrected = await row(active)
    assert.equal(corrected.currentRecordCount, 2)
    assert.equal(corrected.lastReceivedAt, received.lastReceivedAt)
    await ctx.database.pool.query(
      "ALTER TABLE business_source_facts ALTER COLUMN observed_at SET DEFAULT TIMESTAMPTZ '2026-06-10T12:00:01Z'",
    )
    const withdrawal = await sync(team, active)
    assert.equal(withdrawal.factIds.length, 1)
    assert.notEqual(withdrawal.factIds[0], change.factIds[0])
    const final = await row(active)
    assert.equal(final.currentRecordCount, 1)
    assert.equal(final.lastReceivedAt, '2026-06-10T12:00:01.000Z')
    assert.deepEqual(await list(other), otherRows)

    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 860 } })
    await page.request.post(base + '/api/session/login', { data: { password: 'synthetic owner' } })
    await page.goto(
      base + '/#business?' + new URLSearchParams({ team: team.id, section: 'sources' }),
    )
    const overview = page.getByRole('region', { name: '当前业务的数据来源概览' })
    const occupied = overview.getByRole('button', { name: /机房设备/ })
    await occupied.getByText('1 个对象 · 设备读数').waitFor()
    assert.equal(await occupied.locator('time').getAttribute('datetime'), final.lastReceivedAt)
    const standby = overview.getByRole('button', { name: /备用设备/ })
    await standby.getByText('尚未收到记录').waitFor()
    const dir = process.env.TELOA_SOURCE_OVERVIEW_SCREEN
    if (dir) await mkdir(dir, { recursive: true })
    for (const [size, width, height] of [
      ['desktop', 1366, 860],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      const columnsFit = await occupied.evaluate((button) => {
        const [name, received] = Array.from(button.children, (label) =>
          label.getBoundingClientRect(),
        )
        return (
          name.right <= received.left && name.top < received.bottom && received.top < name.bottom
        )
      })
      assert.ok(columnsFit, size + ' keeps the source and the receipt in separate columns')
      if (dir)
        await overview.screenshot({
          path: resolve(dir, 'current-source-overview-' + size + '.png'),
          animations: 'disabled',
        })
    }
    await standby.focus()
    await standby.press('Enter')
    const detail = page.getByRole('region', { name: '备用设备', exact: true })
    await detail.getByText('最近成功同步').waitFor()
    assert.equal(
      await detail.locator('dd time').getAttribute('datetime'),
      (await row(empty)).lastSuccess,
    )
    await occupied.click()
    await page
      .getByRole('region', { name: '机房设备', exact: true })
      .getByText(/缺口 · incomplete-range/)
      .waitFor()
  },
)
