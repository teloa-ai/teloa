import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test('the reviewed delivery preserves its fixed text, provenance and clipboard result across versions', async (t) => {
  const bundle = await buildBrowserFixture(
    'tests/community/fixtures/reviewed-delivery.tsx',
    'ReviewedDeliverySample',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const text = '## 样品交接\n\n- 已核对三份合成样品。\n- 保留原标签。'
  const digest = createHash('sha256').update(text).digest('hex')
  const first = { id: 'sample-1', text, deliverySha256: digest, edits: 2 }
  for (const width of [1366, 390]) {
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width, height: 844 } })
    const requests = []
    page.on('request', (request) => requests.push(request.url()))
    page.on('websocket', (socket) => requests.push(socket.url()))
    await page.setContent('<html lang="zh-CN"><body><div id="root"></div></body></html>')
    await page.addStyleTag({ content: bundle.css + '\n#sample{width:min(440px,100%)}' })
    await page.addScriptTag({ content: bundle.code })
    const show = (delivery) =>
      page.evaluate((value) => globalThis.showReviewedDelivery(value), delivery)
    const card = page.getByRole('region', { name: '复核后交付' })
    await show(first)
    await card.getByRole('heading', { name: '样品交接' }).waitFor()
    await card.getByText('复核记录', { exact: true }).press('Enter')
    await card.getByText(/按复核编辑计划修改 2 处/).waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await card.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-reviewed-delivery-' + width + '.png'),
      })
    }
    await page.evaluate(() => {
      const writes = []
      Object.assign(globalThis, { writes })
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => {
            writes.push(text)
          },
        },
      })
    })
    const copy = card.getByRole('button', { name: '复制交付全文' })
    await copy.press('Enter')
    await card.getByText('已复制', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => globalThis.writes), [text])
    assert.equal(await card.getByRole('alert').count(), 0)
    await show({
      ...first,
      id: 'sample-2',
      text: '另一版正文 ![外部图片](https://example.invalid/pixel.png)',
      edits: 0,
    })
    await card.getByRole('alert').waitFor()
    assert.equal(await card.getByText('已复制', { exact: true }).count(), 0)
    assert.equal(await card.locator('img').count(), 0)
    await card.getByText('复核记录', { exact: true }).click()
    await card.getByText(/复核确认无需修改/).waitFor()
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => {
        throw Error('denied')
      }
    })
    await copy.click()
    await card.getByText('复制失败', { exact: true }).waitFor()
    await show({ ...first, id: 'sample-3', deliverySha256: null, edits: null })
    await card.getByRole('heading', { name: '样品交接' }).waitFor()
    assert.equal(await card.getByRole('alert').count(), 0)
    await page.evaluate(() => {
      navigator.clipboard.writeText = () =>
        new Promise((resolve) => {
          globalThis.finishReviewCopy = resolve
        })
    })
    await copy.press('Enter')
    await page.waitForFunction(() => typeof globalThis.finishReviewCopy === 'function')
    await show({
      ...first,
      id: 'sample-4',
      text: '最后一版正文',
      deliverySha256: 'invalid',
      edits: -1,
    })
    await card.getByText('最后一版正文', { exact: true }).waitFor()
    await page.evaluate(() => globalThis.finishReviewCopy())
    assert.equal(await card.getByText('已复制', { exact: true }).count(), 0)
    assert.equal(await card.getByRole('alert').count(), 0)
    await show(null)
    await card.waitFor({ state: 'detached' })
    assert.deepEqual(requests, [])
    await page.close()
  }
})
