import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'
import './optional-settings/browser-stop-cases.ts'

test(
  'conditional browser status only rechecks a readable environment and the right pane shows evidence for its current target',
  { timeout: 90000 },
  async (t) => {
    const fixture = await buildBrowserFixture(
      'tests/community/optional-settings/inspection-fixture.tsx',
      'InspectionFixture',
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
      const errors = [],
        requests = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('request', (r) => requests.push(r.url()))
      page.on('websocket', (ws) => requests.push(ws.url()))
      await page.setContent(
        '<html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;font:14px system-ui}#root{max-width:760px}#detail{width:min(380px,100vw);height:220px}</style><div id="root"></div></html>',
      )
      await page.addStyleTag({ content: fixture.css })
      await page.addScriptTag({ content: fixture.code })
      const pane = page.locator('#detail'),
        notice = page.locator('#notice').getByRole('alert')
      const title = page.locator('#tab-title')
      await title.getByText('任务详情', { exact: true }).waitFor()
      await page.evaluate(() => globalThis.inspection.rename('甲', '调查任务'))
      await title.getByText('调查任务', { exact: true }).waitFor()
      await page.evaluate(() => globalThis.inspection.rename('甲', 'Investigation task'))
      await title.getByText('Investigation task', { exact: true }).waitFor()
      await page.evaluate(() => globalThis.inspection.render('员工', true, false, '员工详情'))
      await title.getByText('员工详情', { exact: true }).waitFor()
      await page.evaluate(() => globalThis.inspection.rename('员工', '值班员工'))
      await title.getByText('值班员工', { exact: true }).waitFor()
      await page.evaluate(() => globalThis.inspection.render('空间', true, false, '空间详情'))
      await title.getByText('空间详情', { exact: true }).waitFor()
      await page.evaluate(() => globalThis.inspection.rename('空间', '测试空间'))
      await title.getByText('测试空间', { exact: true }).waitFor()
      await page.evaluate(() => {
        globalThis.inspection.rename('员工', '其他页的员工')
        globalThis.inspection.rename('空间')
      })
      await title.getByText('空间详情', { exact: true }).waitFor()
      await page.evaluate(() => globalThis.inspection.render('甲'))
      await title.getByText('Investigation task', { exact: true }).waitFor()
      await pane.getByText('甲报告', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => globalThis.inspection.reads()), 0)
      assert.equal(await notice.count(), 0)
      await page.evaluate(() => globalThis.inspection.status('unconfirmed', true))
      await notice.getByText(/页面可能仍在运行/).waitFor()
      await page.evaluate(() => globalThis.inspection.status('bad reply', true, false))
      await notice.getByRole('button', { name: '重新检查' }).click()
      await notice.getByText(/无法读取浏览器关闭状态/).waitFor()
      await page.evaluate(() => globalThis.inspection.status('isolated', true))
      await notice.getByText(/当前会话的浏览器操作已暂停/).waitFor()
      const evidence = pane.getByRole('button', { name: '依据' })
      await evidence.focus()
      await evidence.press('Enter')
      await pane.getByText('甲依据', { exact: true }).waitFor()
      assert.equal(await evidence.getAttribute('aria-current'), 'page')
      const directory = process.env.TELOA_UI_EVIDENCE
      if (directory) {
        await evidence.evaluate((button) => button.blur())
        await page.mouse.move(0, 0)
        await page.evaluate(() => globalThis.document.fonts.ready.then(() => {}))
        await mkdir(directory, { recursive: true })
        for (const [name, box] of [
          ['browser-stop', notice],
          ['detail-tab', pane],
        ]) {
          await box.screenshot({
            path: resolve(directory, 'current-' + name + '-' + label + '.png'),
            animations: 'disabled',
          })
        }
      }
      await page.evaluate(() => globalThis.inspection.render('乙'))
      await pane.getByText('乙报告', { exact: true }).waitFor()
      await evidence.click()
      await page.evaluate(() => globalThis.inspection.render('乙', false))
      await pane.getByText('乙报告', { exact: true }).waitFor()
      assert.equal(await pane.getByRole('navigation').count(), 0)
      await page.evaluate(() => globalThis.inspection.render('乙', false, true))
      await pane
        .getByRole('status')
        .getByText(/这个页签的目标已不可用/)
        .waitFor()
      await page.evaluate(() => globalThis.inspection.status('unconfirmed', false))
      await notice.waitFor({ state: 'hidden' })
      assert.equal(await page.evaluate(() => globalThis.inspection.reads()), 3)
      assert.deepEqual(requests, [])
      assert.deepEqual(errors, [])
      await page.close()
    }
  },
)
