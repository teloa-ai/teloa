import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { observeCopySelection } from './observe-copy-selection.mjs'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'
import {
  deriveTrajectoryTimeline,
  trajectoryTimelineFocusIndexes,
} from '../../packages/teloa/workbench/src/client/conversation/trajectory/timeline.ts'
import { trajectoryTranslation } from '../../packages/teloa/workbench/src/client/conversation/trajectory/locales.ts'

test('recorded and sequence timelines keep missing times, gaps and a partially overlapping interval distinct', () => {
  const records = [
    { index: 1, kind: 'user', text: 'one', startedAt: 1000, timeSeconds: 0.2 },
    { index: 2, kind: 'message', text: 'two', startedAt: 1300, timeSeconds: 0.5 },
    { index: 3, kind: 'tool', text: 'three', startedAt: 1500, timeSeconds: 0.1 },
    { index: 4, kind: 'message', text: 'pending', timeSeconds: null },
  ]
  const turns = [{ turn: 1, groups: [{ title: 'example', cells: records }] }]
  assert.equal(deriveTrajectoryTimeline(turns, 'sequence').spans.length, 4)
  const duration = deriveTrajectoryTimeline(turns, 'duration')
  const actual = deriveTrajectoryTimeline(turns, 'actual')
  assert.equal(actual.spans.length, 3)
  assert.equal(duration.spans.length, 3)
  assert.ok(actual.end - actual.start > duration.end - duration.start)
  const inside = trajectoryTimelineFocusIndexes(turns, { start: 1501, end: 1599 }, 'actual')
  assert.deepEqual([...inside].sort(), [2, 3])
  assert.equal(trajectoryTranslation('en')('unit.milliseconds', { value: '200' }), '200 ms')
})

test(
  'the retained trace inspects and searches the current execution, loads older records, and drops withdrawn detail',
  { timeout: 90000 },
  async (t) => {
    const bundle = await buildBrowserFixture(
      'tests/community/optional-settings/trajectory-fixture.tsx',
      'TraceFixture',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const [label, width] of [
      ['desktop', 1366],
      ['narrow', 390],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height: 880 },
        locale: 'zh-CN',
        reducedMotion: 'reduce',
      })
      page.setDefaultTimeout(8000)
      const errors = [],
        net = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('request', (r) => net.push(r.url()))
      page.on('websocket', (ws) => net.push(ws.url()))
      await page.setContent(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;font:14px system-ui}#root{width:100vw;height:620px}</style><div id="root"></div></html>',
      )
      await page.addStyleTag({ content: bundle.css })
      await page.addScriptTag({ content: bundle.code })
      const toolbar = page.getByRole('toolbar', { name: '轨迹工具栏' }),
        query = toolbar.getByRole('searchbox')
      await toolbar.waitFor()
      const tool = page.locator('tr[data-record-index="12"]')
      await tool.waitFor()
      const child = page.locator('tr[data-record-index="13"]')
      await child.waitFor()
      await toolbar.getByRole('button', { name: '收起所有子调用' }).click()
      await child.waitFor({ state: 'hidden' })
      await tool.waitFor()
      const summaryRow = page.locator('tr[data-collapsed-summary="tool"]')
      await summaryRow.focus()
      await page.keyboard.press('Enter')
      await child.waitFor()
      const historical = page.locator('tr[data-record-index="9"]')
      if (!(await historical.count()))
        await page.getByRole('button', { name: '加载更早的历史', exact: true }).first().click()
      await historical.waitFor()
      assert.equal((await page.evaluate(() => globalThis.traceFixture.reads())).loads, 1)
      const duration = toolbar.getByRole('button', { name: '使用实际时长' })
      await duration.click()
      assert.equal(await duration.getAttribute('aria-pressed'), 'true')
      await query.fill('木兰')
      await tool.waitFor()
      await page.locator('tr[data-record-index="10"]').waitFor({ state: 'hidden' })
      await page.evaluate(() => globalThis.traceFixture.render('甲组', false))
      await tool.waitFor({ state: 'hidden' })
      await query.fill('')
      await tool.click()
      const detail = page.getByRole('complementary', { name: '事件详情' })
      await detail.waitFor()
      await detail.getByRole('button', { name: '关闭详情' }).click()
      const fold = toolbar.getByRole('button', { name: '收起所有调用' })
      await fold.click()
      assert.equal(
        await toolbar.getByRole('button', { name: '展开所有调用' }).getAttribute('aria-pressed'),
        'true',
      )
      await toolbar.getByRole('button', { name: '展开所有调用' }).click()
      await tool.click()
      await detail.waitFor()
      await page.evaluate(() => globalThis.traceFixture.render('乙组', false))
      await page.getByText('乙组的值班问题', { exact: true }).first().waitFor()
      assert.equal(await page.getByText('甲组的值班问题', { exact: true }).count(), 0)
      assert.equal(await detail.count(), 0)
      const directory = process.env.TELOA_UI_EVIDENCE
      if (directory) {
        await mkdir(directory, { recursive: true })
        await page.evaluate(() => globalThis.document.fonts.ready.then(() => {}))
        await page.locator('#root').screenshot({
          path: resolve(directory, 'current-trajectory-records-' + label + '.png'),
          animations: 'disabled',
        })
      }
      await page.evaluate(() => globalThis.traceFixture.render('空执行', false, true))
      await page.locator('tr[data-record-index]').waitFor({ state: 'hidden' })
      if (directory)
        await page.locator('#root').screenshot({
          path: resolve(directory, 'current-trajectory-empty-' + label + '.png'),
          animations: 'disabled',
        })
      await page.evaluate(() => globalThis.traceFixture.render('长执行', false))
      await page.locator('tr[data-record-index]').first().waitFor()
      const visible = await page.locator('tr[data-record-index]').count()
      assert.ok(visible > 0 && visible < 180)
      await query.fill('合成事项 177')
      await page.locator('tr[data-record-index="177"]').waitFor()
      assert.equal(await page.locator('tr[data-record-index]').count(), 1)
      await page.evaluate(() => globalThis.traceFixture.render('结构化结果', false))
      await tool.click()
      const field = detail.getByText('"本周安排"', { exact: true })
      await field.hover()
      await observeCopySelection(page)
      await detail.locator('[data-json-copy-button]:visible').click()
      assert.equal(await page.evaluate(() => globalThis.copiedSelection), '本周安排')
      assert.equal((await page.evaluate(() => globalThis.traceFixture.reads())).images, 0)
      assert.deepEqual(
        net.filter((url) => !url.startsWith('data:')),
        [],
      )
      assert.deepEqual(errors, [])
      await page.close()
    }
  },
)
