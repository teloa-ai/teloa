import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'

test(
  'a Node source file keeps its viewer and wrapping per tab, copies only code and quotes the second occurrence by byte offset',
  { timeout: 85000 },
  async (t) => {
    const { ctx, base, json, root, personal, conversation, turns } = await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const excerpt = '相同文本🙂'
    const source = [
      '// 合成示例',
      'const first = "' + excerpt + '"',
      'const second = "' + excerpt + '"',
      'const label = "<p>样本</p>"',
      '',
    ].join('\r\n')
    await writeFile(join(personal.directory, 'sample.ts'), source)
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(value) {
            globalThis.copiedSource = value
          },
        },
      })
    })
    const issues = []
    page.on('pageerror', (error) => issues.push(error.message))
    assert.ok(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await openWorkbenchPage(page, base + '/#conversation=' + conversation.id, 'signed-in')
    await page.getByRole('button', { name: '工具侧栏', exact: true }).click()
    await page.getByRole('button', { name: '工作区文件', exact: true }).click()
    const panel = page.getByRole('complementary', { name: '工具侧栏' })
    await panel.getByRole('button', { name: 'sample.ts', exact: true }).click()
    const preview = panel.locator('[data-code-preview]'),
      code = preview.locator('pre code')
    await code.locator('.line span').first().waitFor()
    for (const [scheme, expected] of [
      ['dark', 'rgb(250, 162, 193)'],
      ['light', 'rgb(214, 51, 108)'],
    ]) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.waitForFunction((color) => {
        const token = globalThis.document.querySelector(
          '[data-code-preview] code span[style*="--shiki-token-keyword"]',
        )
        return token && globalThis.getComputedStyle(token).color === color
      }, expected)
    }
    assert.equal(await preview.locator('[data-line-numbers]').count(), 1)
    assert.equal(await preview.locator('code p').count(), 0)
    const wrap = panel.getByRole('button', { name: '自动换行', exact: true })
    assert.equal(await wrap.getAttribute('aria-pressed'), 'true')
    await wrap.click()
    await preview.locator('[data-code-wrap=false]').waitFor()
    await preview.getByRole('button', { name: '复制', exact: true }).click()
    await page.waitForFunction(() => typeof globalThis.copiedSource === 'string')
    assert.equal(await page.evaluate(() => globalThis.copiedSource), source)
    await panel.getByRole('button', { name: '打开方式', exact: true }).click()
    await page.getByRole('menuitem', { name: '纯文本', exact: true }).click()
    assert.match(await panel.locator('pre[data-file-plain]').textContent(), /const second/u)
    await panel.getByRole('tab', { name: '文件', exact: true }).click()
    await panel.getByRole('tab', { name: 'sample.ts', exact: true }).click()
    await panel.locator('pre[data-file-plain]').waitFor()
    assert.equal(await wrap.getAttribute('aria-pressed'), 'false')
    await panel.getByRole('button', { name: '打开方式', exact: true }).click()
    await page.getByRole('menuitem', { name: '代码', exact: true }).click()
    await code.locator('.line span').first().waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [view, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.mouse.move(0, 0)
        await preview.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-source-preview-' + view + '.png'),
        })
      }
    }
    await page.setViewportSize({ width: 1366, height: 900 })
    await code.evaluate((element, quote) => {
      const walker = globalThis.document.createTreeWalker(element, globalThis.NodeFilter.SHOW_TEXT)
      const start = element.textContent.lastIndexOf(quote)
      if (start < 0) throw Error('missing repeated text')
      const end = start + quote.length
      let offset = 0
      const range = new globalThis.Range()
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const next = offset + node.textContent.length
        if (offset <= start && start < next) range.setStart(node, start - offset)
        if (offset < end && end <= next) {
          range.setEnd(node, end - offset)
          break
        }
        offset = next
      }
      const selection = globalThis.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      element.dispatchEvent(new globalThis.PointerEvent('pointerup', { bubbles: true }))
    }, excerpt)
    await panel.getByRole('button', { name: '问一下', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '私人侧聊' })
    const field = dialog.getByLabel('选中要使用的原文')
    const picked = await field.evaluate((e) => [
      e.selectionStart,
      e.value.slice(e.selectionStart, e.selectionEnd),
    ])
    assert.deepEqual(picked, [source.replaceAll('\r\n', '\n').lastIndexOf(excerpt), excerpt])
    await dialog.getByRole('button', { name: '问一下', exact: true }).click()
    await dialog.getByRole('blockquote').getByText(excerpt, { exact: true }).waitFor()
    const side = (await json('GET', root + '/side-chats')).chats[0]
    assert.equal(
      side.source.offset,
      Buffer.byteLength(source.slice(0, source.lastIndexOf(excerpt))),
    )
    assert.equal(turns.length, 0)
    assert.deepEqual(issues, [])
  },
)
