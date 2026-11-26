import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test('conditional settings keep one pending action per binding and open only a supplied local document', async (t) => {
  const fixture = await buildBrowserFixture(
    'tests/community/optional-settings/local-settings-controls.tsx',
    'LocalSettingsReview',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  for (const width of [1366, 390]) {
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width, height: 844 } })
    const network = []
    page.on('request', (r) => network.push(r.url()))
    page.on('websocket', (ws) => network.push(ws.url()))
    await page.setContent('<html lang="zh-CN"><body><div id="root"></div></body></html>')
    await page.addStyleTag({ content: fixture.css + '\n#sample{width:min(460px,100%)}' })
    await page.addScriptTag({ content: fixture.code })
    const row = page.getByRole('switch', { name: '开发者工具' })
    const open = page.getByRole('button', { name: '打开配置文件', exact: true })
    const calls = () => page.evaluate(() => globalThis.localSettingsReview.calls)
    const settle = (value) =>
      page.evaluate((ok) => globalThis.localSettingsReview.settle(ok), value)
    const bind = (...args) =>
      page.evaluate((args) => globalThis.localSettingsReview.bind(...args), args)
    await open.waitFor()
    assert.equal(await row.getAttribute('aria-checked'), 'false')
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await page.locator('#sample').screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-local-settings-' + width + '.png'),
      })
    }
    await row.evaluate((el) => {
      el.click()
      el.click()
    })
    assert.deepEqual(await calls(), ['first:set:true'])
    assert.ok(await row.isDisabled())
    assert.equal(await row.getAttribute('aria-checked'), 'false')
    await settle(false)
    await page.getByRole('alert').waitFor()
    assert.ok(!(await page.locator('#sample').textContent()).includes('private-fixture-diagnostic'))
    await row.press('Space')
    await settle(true)
    await page.getByRole('switch', { checked: true }).waitFor()
    await open.press('Enter')
    assert.ok(await page.locator('#sample button:disabled').count())
    await bind('second', false, true)
    await open.waitFor({ state: 'hidden' })
    await settle(false)
    assert.equal(await page.getByRole('alert').count(), 0)
    await bind('second', true, false)
    await row.waitFor({ state: 'hidden' })
    assert.equal(await open.count(), 0)
    await bind('second', true, true)
    await open.click()
    await settle(false)
    await page
      .getByRole('alert')
      .getByText(/暂时无法直接打开配置文件/)
      .waitFor()
    await open.click()
    await settle(true)
    await page.getByRole('alert').waitFor({ state: 'hidden' })
    assert.deepEqual(await calls(), [
      'first:set:true',
      'first:set:true',
      'first:document',
      'second:document',
      'second:document',
    ])
    assert.deepEqual(network, [])
    await page.close()
  }
})
