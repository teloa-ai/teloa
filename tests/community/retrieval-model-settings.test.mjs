import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test(
  'embedding settings keep the keyword-only route available and scope preparation to the confirmed provider',
  { timeout: 95000 },
  async (t) => {
    const fixture = await buildBrowserFixture(
      'tests/community/optional-settings/retrieval-model-fixture.tsx',
      'RetrievalModelFixture',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const [width, label] of [
      [1366, 'desktop'],
      [390, 'narrow'],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height: 880 },
        locale: 'zh-CN',
        reducedMotion: 'reduce',
      })
      const requests = [],
        errors = []
      page.on('request', (r) => requests.push(r.url()))
      page.on('pageerror', (e) => errors.push(e.message))
      await page.setContent(
        '<html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;font:14px system-ui}button,input,select{font:inherit}#root{max-width:650px}</style><div id="root"></div></html>',
      )
      await page.addStyleTag({ content: fixture.css })
      await page.addScriptTag({ content: fixture.code })
      const ui = page.getByRole('region', { name: '检索模型', exact: true }),
        ask = page.getByRole('button', { name: '准备检索模型' }),
        confirm = page.getByRole('button', { name: '确认下载并准备' })
      await ui.getByRole('status').filter({ hasText: '关键词' }).waitFor()
      assert.equal(await ui.getByRole('link').getAttribute('href'), '#materials')
      assert.equal(await ask.count(), 0)
      assert.equal(await page.evaluate(() => globalThis.retrievalModel.first.reads()), 0)
      await page.evaluate(() => {
        globalThis.retrievalModel.first.failure(true)
        globalThis.retrievalModel.render('first')
      })
      await ui.getByRole('alert').waitFor()
      await page.evaluate(() => globalThis.retrievalModel.first.failure(false))
      await ui.getByRole('alert').getByRole('button').click()
      await ask.click()
      const panel = page.locator('[data-retrieval-model]'),
        dialog = panel.getByRole('region', { name: '确认准备本地检索模型' })
      assert.equal(
        await dialog
          .getByRole('heading')
          .evaluate((el) => el === globalThis.document.activeElement),
        true,
      )
      await dialog.getByText('下载详情', { exact: true }).click()
      await dialog.getByText('/models/example', { exact: true }).waitFor()
      await dialog.getByRole('radio', { name: /国内镜像/ }).check()
      const output = process.env.TELOA_UI_EVIDENCE
      if (output) {
        await mkdir(output, { recursive: true })
        await page.mouse.move(0, 0)
        await panel.screenshot({
          path: resolve(output, 'current-retrieval-preparation-' + label + '.png'),
          animations: 'disabled',
        })
      }
      await page.evaluate(() => globalThis.retrievalModel.first.changeArtifact())
      await confirm.click()
      await panel.getByRole('alert').filter({ hasText: '不匹配' }).waitFor()
      assert.deepEqual(await page.evaluate(() => globalThis.retrievalModel.writes), [])
      await ui.getByRole('button', { name: '刷新', exact: true }).click()
      await ask.click()
      assert.equal(await dialog.getByRole('radio', { name: /官方/ }).isChecked(), true)
      await dialog.getByRole('radio', { name: /国内镜像/ }).check()
      await confirm.click()
      await panel.getByRole('progressbar').waitFor()
      await panel.getByRole('button', { name: '取消准备' }).click()
      await panel.getByText(/已取消，可重新准备/).waitFor()
      const picker = panel.getByRole('combobox', { name: '检索模型' })
      await picker.selectOption('embeddinggemma-2')
      await panel.getByText(/安装并启动 Ollama 0.40.0/).waitFor()
      assert.equal(
        await panel.getByRole('link').getAttribute('href'),
        'https://ollama.com/download',
      )
      await page.evaluate(() => globalThis.retrievalModel.first.ready())
      await panel.getByRole('button', { name: '刷新状态' }).click()
      await panel.getByRole('button', { name: '使用此模型' }).click()
      await panel.getByText('当前使用', { exact: true }).waitFor()
      await picker.selectOption('qwen3-embedding-0.6b')
      await ask.click()
      await page.evaluate(() => globalThis.retrievalModel.first.hold())
      await confirm.click()
      await page.waitForFunction(() => globalThis.retrievalModel.first.waiting())
      await page.evaluate(() => globalThis.retrievalModel.render('second'))
      await ask.waitFor()
      await page.evaluate(() => globalThis.retrievalModel.first.release())
      await page.waitForFunction(() => !globalThis.retrievalModel.first.waiting())
      assert.deepEqual(await page.evaluate(() => globalThis.retrievalModel.writes), [
        'first/prepare/qwen3-embedding-0.6b/hf-mirror/' + 'c'.repeat(64),
        'first/cancel/qwen3-embedding-0.6b',
        'first/select/embeddinggemma-2',
      ])
      assert.deepEqual(errors, [])
      assert.deepEqual(requests, [])
      await page.close()
    }
  },
)

test(
  'release model settings open the ordinary material library without an embedding download or service',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const requests = []
    page.on('request', (r) => requests.push(new URL(r.url())))
    await page.goto(f.base + '/#settings?section=models')
    const settings = page.getByRole('region', { name: '检索模型', exact: true })
    await settings.getByRole('status').filter({ hasText: '关键词' }).waitFor()
    assert.equal(await settings.getByRole('button').count(), 0)
    await page.reload()
    await settings.getByRole('link', { name: '资料库', exact: true }).click()
    await page.getByRole('heading', { name: '资料库', exact: true }).waitFor()
    assert.equal(new URL(page.url()).hash, '#materials')
    assert.ok(requests.every((url) => url.origin === new URL(f.base).origin))
    assert.ok(
      !requests.some((url) =>
        /api\/(?:pull|ps|tags)|LocalRetrievalModelPanel|retrieval-model\//.test(url.pathname),
      ),
    )
  },
)
