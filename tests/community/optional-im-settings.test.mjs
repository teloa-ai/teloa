import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { observeCopySelection } from './observe-copy-selection.mjs'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test(
  'the retained messaging settings read only when ready and preserve the approved channel, recipient and group',
  { timeout: 90000 },
  async (t) => {
    const bundle = await buildBrowserFixture(
      'tests/community/optional-settings/im-fixture.tsx',
      'ImSettings',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const [width, screen] of [
      [1366, 'desktop'],
      [390, 'narrow'],
    ]) {
      const p = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width, height: 880 },
        reducedMotion: 'reduce',
      })
      const requests = [],
        errors = []
      p.on('pageerror', (e) => errors.push(e.message))
      await p.route(/^https?:/, (r) => {
        requests.push(r.request().url())
        return r.abort()
      })
      const fixtureUrl = 'http://workbench.test/settings'
      await p.route(fixtureUrl, (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><style>body{margin:0;font:14px system-ui}</style><div id="root"></div></html>',
        }),
      )
      await p.goto(fixtureUrl)
      assert.equal(await p.evaluate(() => globalThis.isSecureContext), false)
      await p.addStyleTag({ content: bundle.css })
      await p.addScriptTag({ content: bundle.code })
      const show = (state) => p.evaluate((s) => globalThis.imSettingsFixture.show(s), state)
      const calls = () => p.evaluate(() => [...globalThis.imSettingsFixture.calls])
      await show('loading')
      await p.getByText('正在读取 IM 通道状态…').waitFor()
      await show('unavailable')
      await p.getByText('消息通道暂未就绪，请重试。').waitFor()
      assert.equal(await p.evaluate(() => globalThis.imSettingsFixture.reads()), 0)
      assert.equal(await p.getByRole('button', { name: '生成配对码' }).count(), 0)
      await p.getByRole('button', { name: '重试' }).click()
      await show('ready')
      const prompt = p.getByText('上一次 IM 通道操作的结果还没有确认。', { exact: false })
      await prompt.waitFor()
      await p.getByRole('button', { name: '重试', exact: true }).click()
      await prompt.waitFor({ state: 'hidden' })
      const form = p.locator('form').filter({ has: p.getByRole('heading', { name: '添加渠道' }) })
      await form.getByRole('combobox').selectOption('lark')
      await form.getByRole('link', { name: 'open.larksuite.com/app' }).waitFor()
      assert.equal(await form.locator('input[type=password]').count(), 3)
      await p
        .getByRole('combobox', { name: '默认对话对象' })
        .locator('option[value="role:duty"]')
        .waitFor({ state: 'attached' })
      if (process.env.TELOA_UI_EVIDENCE) {
        const dir = resolve(process.env.TELOA_UI_EVIDENCE)
        await mkdir(dir, { recursive: true })
        await p.evaluate(() => globalThis.document.fonts.ready.then(() => {}))
        await p.screenshot({
          path: resolve(dir, 'current-messaging-' + screen + '.png'),
          animations: 'disabled',
        })
      }
      await form.locator('[name=LARK_APP_ID]').fill('sample-id')
      await form.locator('[name=LARK_APP_SECRET]').fill('synthetic-demo-value')
      await form.getByRole('button', { name: '保存', exact: true }).click()
      await p.waitForFunction(
        () => globalThis.document.querySelector('[name=LARK_APP_SECRET]').value === '',
      )
      assert.ok(!(await p.locator('body').innerText()).includes('synthetic-demo-value'))
      await p.getByRole('combobox', { name: '默认对话对象' }).selectOption('role:duty')
      await p.waitForFunction(() =>
        globalThis.imSettingsFixture.calls.includes('change:telegram:sample-user'),
      )
      const group = p
        .locator('details')
        .filter({ has: p.getByText('群绑定（可选）', { exact: true }) })
      await group.locator('summary').press('Enter')
      await group.getByRole('textbox', { name: 'IM 群 ID' }).fill('sample-room')
      await group.getByRole('combobox', { name: '协作群' }).selectOption('review')
      await group.getByRole('button', { name: '绑定', exact: true }).click()
      await group.getByText('Telegram · sample-room').waitFor()
      await group.getByRole('button', { name: '解绑', exact: true }).click()
      await group.getByText('还没有绑定群。').waitFor()
      await p.getByRole('button', { name: '删除', exact: true }).click()
      await p.getByRole('button', { name: '取消', exact: true }).click()
      await p.getByRole('button', { name: '生成配对码' }).click()
      const code = p.getByText('403121', { exact: true })
      await code.waitFor()
      await p.evaluate(() =>
        Object.defineProperty(globalThis.navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async () => {
              throw new Error('unavailable')
            },
          },
        }),
      )
      const copy = p.getByRole('button', { name: '复制并隐藏' })
      await copy.click()
      await p.getByText(/无法复制配对码/).waitFor()
      assert.ok(await code.isVisible())
      if (screen === 'narrow') {
        await p.evaluate(() => delete navigator.clipboard)
        await observeCopySelection(p)
        assert.equal(await p.evaluate(() => typeof navigator.clipboard), 'undefined')
      } else {
        await p.evaluate(() =>
          Object.defineProperty(globalThis.navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: async (value) => {
                globalThis.copiedSelection = value
              },
            },
          }),
        )
      }
      await copy.click()
      await code.waitFor({ state: 'hidden' })
      await p.getByText('已复制。配对码不再显示，需要时请重新生成。').waitFor()
      assert.equal(await p.evaluate(() => globalThis.copiedSelection), '403121')
      assert.deepEqual(await calls(), [
        'retry-status',
        'recover',
        'save:lark:LARK_APP_ID,LARK_APP_SECRET',
        'change:telegram:sample-user',
        'bind:telegram:sample-room:review',
        'unlink:telegram:sample-room',
        'pair:telegram',
      ])
      await p.evaluate(() => globalThis.imSettingsFixture.show('ready', false))
      await form.getByRole('combobox').selectOption('lark')
      await form.getByRole('link', { name: 'open.larksuite.com/app' }).waitFor()
      assert.equal(await p.getByRole('heading', { name: '已知限制' }).count(), 0)
      assert.equal(await p.getByText(/首次保存 Lark 渠道需要下载/).count(), 0)
      assert.deepEqual(requests, [])
      assert.deepEqual(errors, [])
      await p.close()
    }
  },
)
