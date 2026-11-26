import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test('the historical capability card shows only the supplied observation and its original destinations', async (t) => {
  const fixture = await buildBrowserFixture(
    'tests/community/fixtures/capability-card-review.tsx',
    'CapabilityCardReview',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  for (const width of [1366, 390]) {
    const page = await browser.newPage({
      locale: 'zh-CN',
      timezoneId: 'UTC',
      viewport: { width, height: 844 },
    })
    const requests = []
    page.on('request', (r) => requests.push(r.url()))
    page.on('websocket', (ws) => requests.push(ws.url()))
    await page.setContent('<html lang="zh-CN"><body><div id="root"></div></body></html>')
    await page.addStyleTag({ content: fixture.css + '\n#sample{width:min(440px,100%)}' })
    await page.addScriptTag({ content: fixture.code })
    const card = page.getByRole('region', { name: '结果中的 Teloa 能力' })
    const show = (state, error = false) =>
      page.evaluate(
        ([state, error]) => globalThis.capabilityCardReview.review(state, error),
        [state, error],
      )
    await card.getByText('整理纪要 · 汇总已选记录', { exact: true }).waitFor()
    await card.getByText('mcp__notes__read', { exact: true }).waitFor()
    await card.getByText(/14:20/).waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await card.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-capability-card-' + width + '.png'),
      })
    }
    await card.getByRole('button', { name: '打开对应工作会话' }).press('Enter')
    await card.getByRole('button', { name: '查看原生工具轨迹' }).click()
    assert.deepEqual(await page.evaluate(() => globalThis.capabilityCardReview.visits), [
      'original-conversation',
      'original-observation',
    ])
    await show('observed', true)
    await card.getByRole('alert').waitFor()
    await show('empty')
    await card.getByText('当前会话未发现已注册的 MCP 工具。').waitFor()
    assert.equal(await card.getByRole('button').count(), 0)
    await show('missing')
    await card.getByText('本次查询尚未提供连接目录。').waitFor()
    await show('pending')
    await card.getByText('正在查询工作能力').waitFor()
    await show('failed')
    await card.getByText('查看失败原因').click()
    await card.getByText('这一次查询已中断。').waitFor()
    await show('unreadable')
    await card.getByText('工作能力查询结果', { exact: true }).waitFor()
    assert.equal(await card.locator('details, button, li').count(), 0)
    assert.deepEqual(requests, [])
    await page.close()
  }
})
