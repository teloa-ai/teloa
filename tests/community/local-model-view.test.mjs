import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test(
  'retained model setup shows the fixed address, license and digest before accepting a catalog operation',
  { timeout: 70000 },
  async (t) => {
    const bundle = await buildBrowserFixture(
      'tests/community/optional-settings/local-model-view-fixture.tsx',
      'LocalModelFixture',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const [width, label] of [
      [1366, 'desktop'],
      [390, 'narrow'],
    ]) {
      const page = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width, height: 880 },
        reducedMotion: 'reduce',
      })
      const calls = []
      page.on('request', (r) => calls.push(r.url()))
      await page.setContent(
        '<html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;font:14px system-ui}button,input,select{font:inherit}#root{max-width:650px}</style><div id="root"></div></html>',
      )
      await page.addStyleTag({ content: bundle.css })
      await page.addScriptTag({ content: bundle.code })
      const panel = page.getByRole('region', { name: '本地模型', exact: true })
      await panel.getByRole('button', { name: '下载', exact: true }).click()
      const review = page.getByRole('region', { name: '确认模型操作' }),
        confirm = review.getByRole('button', { name: '确认下载', exact: true })
      assert.equal(await review.evaluate((el) => el === globalThis.document.activeElement), true)
      assert.ok(await confirm.isDisabled())
      await review.getByText('校验信息', { exact: true }).click()
      await review.getByText('sha256:' + 'a'.repeat(64)).waitFor()
      await review.getByRole('checkbox').check()
      assert.ok(await confirm.isEnabled())
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await page.mouse.move(0, 0)
        await panel.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-local-model-review-' + label + '.png',
          ),
          animations: 'disabled',
        })
      }
      await review.press('Escape')
      await review.waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate(() => globalThis.localModelViewCalls), [])
      await panel.getByRole('button', { name: '下载', exact: true }).click()
      assert.ok(await confirm.isDisabled())
      await review.getByRole('checkbox').check()
      await confirm.click()
      assert.deepEqual(await page.evaluate(() => globalThis.localModelViewCalls), ['pull'])
      assert.deepEqual(calls, [])
      await page.close()
    }
  },
)
