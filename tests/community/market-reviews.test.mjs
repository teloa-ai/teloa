import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'vite'
import { firefox } from 'playwright'

async function fixtureBundle() {
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    esbuild: { jsx: 'automatic' },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: resolve('tests/community/market-reviews/fixture.tsx'),
        name: 'ReviewFixture',
        formats: ['iife'],
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  })
  const { output } = Array.isArray(bundle) ? bundle[0] : bundle
  return {
    code: output.find((r) => r.type === 'chunk').code,
    css: output
      .filter((r) => r.type === 'asset' && r.fileName.endsWith('.css'))
      .map((r) => r.source)
      .join('\n'),
  }
}

test(
  'retained market reviews render only when enabled and recheck the author before publishing or deleting',
  { timeout: 90000 },
  async (t) => {
    const { code, css } = await fixtureBundle()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    const requests = [],
      errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      requests.push(route.request().url())
      return route.abort()
    })
    await page.setContent(
      '<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>',
    )
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: code })
    const panel = page.locator('[data-teloa-reviews]'),
      control = (key) => panel.locator('[data-teloa-focus="' + key + '"]')
    const calls = () => page.evaluate(() => [...globalThis.reviewFixture.calls])
    async function show(mode) {
      await page.evaluate((m) => globalThis.reviewFixture.show(m), mode)
      await page.locator('[data-review-mode="' + mode + '"]').waitFor({ state: 'attached' })
    }
    for (const mode of ['absent', 'disabled', 'failed']) {
      await show(mode)
      assert.equal(await panel.count(), 0)
    }
    await show('enabled')
    await panel.locator('summary').waitFor()
    assert.deepEqual(await calls(), [])
    await panel.locator('summary').press('Enter')
    const draft = panel.getByRole('textbox')
    await draft.waitFor()
    assert.match(await panel.locator('summary').innerText(), /4\.5.*2/)
    assert.equal(await panel.locator('ul[aria-label] li').count(), 5)
    assert.equal(await panel.locator('bdi').getByText('@example-reader').count(), 1)
    const body = panel.getByText('<b>正文</b> · https://example.invalid', { exact: true })
    await body.waitFor()
    assert.equal(await body.locator('a,b').count(), 0)
    async function picture(name) {
      if (!process.env.TELOA_UI_EVIDENCE) return
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await panel.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, name),
        animations: 'disabled',
      })
    }
    await picture('current-market-reviews.png')
    await page.setViewportSize({ width: 390, height: 844 })
    await draft.fill('合成评价正文')
    await control('submit').click()
    await control('confirm-publish').waitFor()
    await picture('current-market-reviews-mobile.png')
    assert.ok(await draft.isDisabled())
    assert.deepEqual(await page.evaluate(() => globalThis.reviewFixture.published), [])
    // Keep the same visible name but change its identity provider during confirmation.
    await page.evaluate(() =>
      globalThis.reviewFixture.setAccount({
        linked: true,
        nickname: 'sample-reader',
        provider: 'github',
        moderation: 'pre',
      }),
    )
    await control('confirm-publish').click()
    await control('submit').waitFor()
    assert.deepEqual(await page.evaluate(() => globalThis.reviewFixture.published), [])
    await control('submit').click()
    await control('confirm-publish').click()
    const remove = panel.getByRole('button', { name: '删除我的评价', exact: true })
    await remove.waitFor()
    assert.deepEqual(await page.evaluate(() => globalThis.reviewFixture.published), [
      { rating: 5, body: '合成评价正文' },
    ])
    await remove.click()
    await page.evaluate(() =>
      globalThis.reviewFixture.setAccount({
        linked: true,
        nickname: 'sample-reader',
        provider: 'email',
        moderation: 'pre',
      }),
    )
    await control('confirm-delete').click()
    await remove.waitFor({ state: 'hidden' })
    assert.ok(!(await calls()).some((x) => x.startsWith('remove:')))
    await show('absent')
    await page.evaluate(() =>
      globalThis.reviewFixture.setAccount({
        linked: true,
        nickname: 'sample-reader',
        provider: 'github',
        moderation: 'pre',
      }),
    )
    await show('enabled')
    await panel.locator('summary').press('Enter')
    await remove.click()
    await control('confirm-delete').click()
    await remove.waitFor({ state: 'hidden' })
    assert.equal((await calls()).filter((x) => x === 'remove:synthetic.workbench').length, 1)
    await panel.getByRole('button', { name: '断开', exact: true }).click()
    await control('connect').click()
    await control('cancel-connect').click()
    assert.equal((await calls()).filter((x) => x === 'cancelLink').length, 1)
    assert.deepEqual(requests, [])
    assert.deepEqual(errors, [])
  },
)
