import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test(
  'the retained web access form keeps edits within its owner and reconciles the saved revision',
  { timeout: 90000 },
  async (t) => {
    const bundle = await buildBrowserFixture(
      'tests/community/optional-settings/web-access-fixture.tsx',
      'WebAccess',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const [screen, width] of [
      ['desktop', 1366],
      ['narrow', 390],
    ]) {
      const p = await browser.newPage({
        viewport: { width, height: 880 },
        locale: 'zh-CN',
        reducedMotion: 'reduce',
      })
      await p.route('http://127.0.0.1/form', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;font:14px system-ui}</style><div id="root"></div></html>',
        }),
      )
      await p.goto('http://127.0.0.1/form')
      const requests = []
      p.on('request', (r) => requests.push(r.url()))
      await p.addStyleTag({ content: bundle.css })
      await p.addScriptTag({ content: bundle.code })
      const show = (scope) => p.evaluate((s) => globalThis.webAccessFixture.show(s), scope)
      const status = () => p.evaluate(() => globalThis.webAccessFixture.result())
      await show('owner')
      const panel = p.getByRole('region', { name: '网页搜索与读取策略' })
      await panel.getByText('source.example', { exact: true }).waitFor()
      if (process.env.TELOA_UI_EVIDENCE) {
        const dir = resolve(process.env.TELOA_UI_EVIDENCE)
        await mkdir(dir, { recursive: true })
        await panel.screenshot({ path: resolve(dir, 'current-web-access-' + screen + '.png') })
      }
      const input = panel.getByRole('textbox', { name: '禁止直接读取的网站' })
      const add = panel.getByRole('button', { name: '添加' })
      await input.fill('https://example.invalid/path')
      await add.click()
      await panel.getByRole('alert').filter({ hasText: '请只填域名' }).waitFor()
      await input.fill('restricted.example')
      await add.click()
      await panel.getByText('restricted.example', { exact: true }).waitFor()
      await panel.getByRole('checkbox').check()
      await input.fill('unfinished')
      await show('away')
      await panel.waitFor({ state: 'detached' })
      await show('other')
      await panel.getByText('source.example', { exact: true }).waitFor()
      assert.equal(await input.inputValue(), '')
      assert.equal(await panel.getByText('restricted.example', { exact: true }).count(), 0)
      await show('owner')
      await panel.getByText('restricted.example', { exact: true }).waitFor()
      assert.equal(await input.inputValue(), 'unfinished')
      await p.evaluate(() => globalThis.webAccessFixture.advance())
      const save = panel.getByRole('button', { name: '保存', exact: true })
      await save.click()
      await panel.getByRole('alert').filter({ hasText: '版本已过期' }).waitFor()
      assert.equal(await input.inputValue(), 'unfinished')
      await panel
        .getByRole('listitem')
        .filter({ hasText: 'source.example' })
        .getByRole('button')
        .click()
      await p.evaluate(() => globalThis.webAccessFixture.loseReply())
      await save.click()
      await panel.getByRole('button', { name: '重试' }).waitFor()
      assert.ok(await save.isDisabled())
      await show('away')
      await panel.waitFor({ state: 'detached' })
      await show('owner')
      await panel.getByRole('button', { name: '重试' }).click()
      await p.waitForFunction(
        () =>
          globalThis.webAccessFixture.result().recovered === 1 &&
          globalThis.document.querySelector('input[placeholder="example.com"]')?.value === '',
      )
      const result = await status()
      assert.deepEqual(result.stored, {
        enabled: true,
        blocked: ['restricted.example'],
        version: 5,
      })
      assert.deepEqual(
        result.sent.map((r) => r.expectedVersion),
        [3, 4],
      )
      assert.equal(new Set(result.sent.map((r) => r.requestId)).size, 2)
      await show('away')
      await panel.waitFor({ state: 'detached' })
      await p.evaluate(() => globalThis.webAccessFixture.replaceBlocked())
      await show('owner')
      await panel.getByText('changed.example', { exact: true }).waitFor()
      assert.equal(await panel.getByText('restricted.example', { exact: true }).count(), 0)
      assert.deepEqual(requests, [])
      await p.close()
    }
  },
)
