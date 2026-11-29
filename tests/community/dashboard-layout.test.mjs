import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { teamPackage } from '../../packages/teloa/protocol/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { inventoryPackage, recordTeam, recordSource, publishRecords } from './business-fixture.mjs'

test(
  'dashboard cards keep team-defined desktop placement, narrow reading order and links to the counted record version',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const bundle = JSON.parse(inventoryPackage().document)
    const board = bundle.resources.find((r) => r.kind === 'dashboard')
    const item = (title, display, layout) => ({
      title,
      view: 'warm',
      display,
      ...(layout ? { layout } : {}),
    })
    const cards = [
      item('设备清单', 'list', { x: 0, y: 1, w: 8, h: 1 }),
      item('设备总数', 'count', { x: 0, y: 0, w: 4, h: 1 }),
      item('读数表格', 'table', { x: 4, y: 0, w: 8, h: 1 }),
    ]
    board.definition.cards = cards
    assert.ok(teamPackage.safeParse(bundle).success)
    for (const layout of [
      { x: 10, y: 0, w: 4, h: 1 },
      { x: 0, y: 0, w: 4, h: 1 },
      { x: -1, y: 2, w: 4, h: 1 },
      { x: 0, y: 1, w: 4, h: 0 },
    ]) {
      const edited = structuredClone(bundle)
      edited.resources.find((r) => r.kind === 'dashboard').definition.cards[0].layout = layout
      assert.equal(teamPackage.safeParse(edited).success, false)
    }
    const source = { kind: 'file', document: JSON.stringify(bundle) }
    const a = await recordTeam(f.json, '设备显示甲', source),
      b = await recordTeam(f.json, '设备显示乙', source)
    const boardId = (team) => team.resources.find((r) => r.resource.kind === 'dashboard').id
    const root = (team) => '/api/teams/' + team.id + '/dashboards/' + boardId(team)
    const feed = await recordSource(f.json, a, '设备访问源')
    const facts = await publishRecords(f.ctx, f.json, a, feed, [
      { externalId: 'device-25', fields: { code: '设备甲', temperature: 25 } },
      { externalId: 'device-30', fields: { code: '设备乙', temperature: 30 } },
      { externalId: 'device-48', fields: { code: '无关设备', temperature: 48 } },
    ])
    const boardPage = await f.json('GET', root(a))
    assert.deepEqual(
      boardPage.cards.map((c) => c.layout),
      cards.map((c) => c.layout),
    )
    assert.deepEqual(
      boardPage.cards.map((c) => c.view.knownCount),
      [2, 2, 2],
    )
    assert.ok(boardPage.cards.every((c) => c.view.through === boardPage.through))
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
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
    page.setDefaultTimeout(15000)
    const url = f.base + '/#business?team=' + a.id + '&section=dashboards&board=' + boardId(a)
    await page.goto(url)
    const card = (name) =>
      page
        .locator('article[data-widget]')
        .filter({ has: page.getByRole('heading', { name, exact: true }) })
    const list = card('设备清单'),
      metric = card('设备总数'),
      table = card('读数表格')
    await list.getByRole('list', { name: '设备清单' }).waitFor()
    assert.deepEqual(
      (await list.getByRole('link').allTextContents()).sort(),
      ['设备乙', '设备甲'].sort(),
    )
    assert.equal(await list.getByRole('table').count(), 0)
    assert.deepEqual(await table.getByRole('columnheader').allTextContents(), ['设备编号', '温度'])
    const shape = async (locator) =>
      locator.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return {
          x: box.x,
          y: box.y,
          width: box.width,
          col: globalThis.getComputedStyle(el).gridColumnStart,
        }
      })
    const [l, n, grid] = await Promise.all([shape(list), shape(metric), shape(table)])
    assert.ok(l.y > n.y && grid.x > n.x && Math.abs(grid.y - n.y) < 1)
    assert.ok(l.width > n.width * 1.8)
    assert.equal(grid.col, '5')
    const exact = await list.getByRole('link', { name: '设备甲' }).getAttribute('href')
    assert.ok(exact.includes(facts[0].recordVersionId) && exact.includes(facts[0].id))
    await list.getByRole('link', { name: '设备甲' }).click()
    const edition = page.locator('[data-record-detail="' + facts[0].recordId + '"]')
    await edition.getByRole('heading', { name: '设备甲', exact: true }).waitFor()
    await edition.getByText('device-25 · v1', { exact: true }).waitFor()
    await edition.locator('dd').filter({ hasText: /^25$/ }).waitFor()
    await page.goBack()
    await metric.getByRole('link', { name: '设备总数 · 2' }).focus()
    await page.keyboard.press('Enter')
    await page.locator('tr[data-record]').first().waitFor()
    assert.equal(await page.locator('tr[data-record]').count(), 2)
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('through'),
      boardPage.through,
    )
    await page.goBack()
    await list.getByRole('list').waitFor()
    const dashboardGrid = list.locator('..')
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await dashboardGrid.screenshot({
        animations: 'disabled',
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-business-grid-desktop.png'),
      })
    }
    await page.setViewportSize({ width: 390, height: 844 })
    const narrow = await Promise.all([shape(list), shape(metric), shape(table)])
    assert.ok(narrow[0].y < narrow[1].y && narrow[1].y < narrow[2].y)
    assert.ok(narrow.every((item) => item.col === 'auto'))
    if (process.env.TELOA_UI_EVIDENCE)
      await dashboardGrid.screenshot({
        animations: 'disabled',
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-business-grid-narrow.png'),
      })
    await page.setViewportSize({ width: 1366, height: 900 })
    await page.getByRole('button', { name: '团队显示设置', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: '团队显示设置 · 设备显示甲' })
    await sheet.getByRole('button', { name: '设备看板', exact: true }).click()
    const editor = sheet.getByRole('group', { name: '看板卡片 1', exact: true })
    assert.equal(await editor.getByLabel('指定卡片位置').isChecked(), true)
    assert.equal(await editor.getByLabel('纵向位置').inputValue(), '2')
    await editor.getByLabel('纵向位置').fill('3')
    await sheet.getByRole('button', { name: '核对本次修改' }).click()
    await sheet.getByText(/设备清单.*第 1 列、第 3 行，宽 8 列、高 1 行/).waitFor()
    assert.deepEqual((await f.json('GET', root(a))).cards[0].layout, cards[0].layout)
    await sheet.getByRole('button', { name: '关闭预览' }).click()
    await editor.getByLabel('指定卡片位置').uncheck()
    assert.equal(await editor.getByLabel('纵向位置').count(), 0)
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    const settings = '/api/teams/' + a.id + '/resources/' + boardId(a) + '/presentation'
    const changed = {
      kind: 'dashboard',
      cards: [item('自动排列', 'list'), ...cards.slice(1), item('新增设备数量', 'count')],
    }
    const change = { expectedRevision: 0, settings: changed }
    const review = await f.json('POST', settings + '/preview', change)
    assert.deepEqual(
      (await f.json('GET', root(a))).cards.map((c) => c.layout),
      cards.map((c) => c.layout),
    )
    const command = { ...change, previewDigest: review.previewDigest, requestId: randomUUID() }
    assert.deepEqual(await f.json('PUT', settings, command), await f.json('PUT', settings, command))
    const after = await f.json('GET', root(a))
    assert.ok(!Object.hasOwn(after.cards[0], 'layout'))
    assert.deepEqual(
      (await f.json('GET', root(b))).cards.map((c) => c.layout),
      cards.map((c) => c.layout),
    )
    await page.setViewportSize({ width: 1366, height: 900 })
    await page.reload()
    await card('自动排列').getByRole('list').waitFor()
    const auto = await shape(card('自动排列')),
      placed = await shape(metric)
    assert.ok(auto.y > placed.y)
    const revision = await f.ctx.businessRecords.commitPage(
      await f.json('GET', '/api/session'),
      a.id,
      feed.id,
      feed.ruleId,
      { kind: 'platform' },
      {
        batchKey: 'new-device-reading',
        cursor: 'end',
        nextCursor: 'revised',
        coverage: null,
        gaps: [],
        readings: [
          {
            externalId: 'device-25',
            eventKey: 'updated',
            revision: '2',
            order: '2',
            occurredAt: '2026-02-01T00:00:00Z',
            withdrawn: false,
            fields: { code: '设备甲新版', temperature: 46 },
          },
        ],
      },
    )
    assert.notEqual(revision.factIds[0], facts[0].id)
    assert.equal((await f.json('GET', root(a))).cards[0].view.knownCount, 1)
    await page.goto(new URL(exact, url).href)
    await edition.getByRole('heading', { name: '设备甲', exact: true }).waitFor()
    assert.equal(await edition.locator('dd').filter({ hasText: /^25$/ }).count(), 1)
    for (const [team, count] of [
      [a, 4],
      [b, 3],
    ]) {
      await page.goto(f.base + '/#business?team=' + team.id + '&section=dashboards')
      await page
        .locator('[data-dashboard-card="' + boardId(team) + '"]')
        .getByText(count + ' 个组件', { exact: true })
        .waitFor()
    }
  },
)
