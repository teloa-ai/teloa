import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test('the original recovery dock restores only text into an empty composer and respects the active conversation', async (t) => {
  const fixture = await buildBrowserFixture(
    'tests/community/optional-settings/resource-recovery-fixture.tsx',
    'ResourceRecoveryReview',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  for (const width of [1366, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      locale: 'zh-CN',
      timezoneId: 'UTC',
    })
    const requests = []
    page.on('request', (request) => requests.push(request.url()))
    page.on('websocket', (socket) => requests.push(socket.url()))
    await page.setContent('<html lang="zh-CN"><div id="root"></div></html>')
    await page.addStyleTag({ content: fixture.css + '\n#root{max-width:720px;margin:auto}' })
    await page.addScriptTag({ content: fixture.code })
    const summary = page.locator('summary')
    await summary.press('Enter')
    const recent = page.getByRole('region', { name: '资料失败 · 第 2 轮' })
    const restore = recent.getByRole('button', { name: '恢复到输入框' })
    const copy = recent.getByRole('button', { name: '复制文字' })
    const draft = page.getByRole('textbox', { name: '对话草稿' })
    const manualCopy = '复制未成功，可选中原文手动复制。'
    assert.ok(await restore.first().isDisabled())
    assert.ok(await copy.last().isDisabled())
    assert.equal(await draft.inputValue(), '已写的草稿')
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await summary.evaluate((el) => el.blur())
      await page.mouse.move(0, 0)
      await page.locator('details').screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-resource-recovery-' + width + '.png'),
      })
    }
    await page.evaluate(() => {
      globalThis.recoveryWrites = []
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => {
            globalThis.recoveryWrites.push(text)
            throw Error('denied')
          },
        },
      })
    })
    await copy.first().click()
    await page.getByRole('alert').getByText(manualCopy).waitFor()
    const original = '核对两份记录\n保留这一行。'
    assert.equal(await recent.locator('pre').first().textContent(), original)
    assert.deepEqual(await page.evaluate(() => globalThis.recoveryWrites), [original])
    await draft.fill('')
    await page.evaluate(() => globalThis.recoveryReview.setAttached(true))
    assert.ok(await restore.first().isDisabled())
    await page.evaluate(() => globalThis.recoveryReview.setAttached(false))
    await restore.first().press('Enter')
    await page
      .getByRole('status')
      .getByText('文字已恢复。原请求还有非文本内容', { exact: false })
      .waitFor()
    assert.equal(await draft.inputValue(), original)
    assert.ok(await restore.first().isDisabled())
    await page.getByRole('button', { name: '更早记录' }).click()
    const older = page.getByRole('region', { name: '资料失败 · 第 1 轮' })
    await older.getByText('先核对旧版本').waitFor()
    assert.match(await summary.textContent(), /2$/)
    await page.evaluate(() => {
      navigator.clipboard.writeText = async (text) => {
        globalThis.recoveryWrites.push(text)
      }
    })
    await older.getByRole('button', { name: '复制文字' }).click()
    await page.getByRole('status').getByText('原请求文字已复制', { exact: false }).waitFor()
    assert.deepEqual(await page.evaluate(() => globalThis.recoveryWrites), [
      original,
      '先核对旧版本',
    ])
    await page.getByRole('button', { name: '刷新' }).click()
    await older.waitFor({ state: 'detached' })
    await page.evaluate(() => globalThis.recoveryReview.setBusy(true))
    assert.ok(await page.getByRole('button', { name: '更早记录' }).isDisabled())
    await page.evaluate(() => {
      globalThis.recoveryReview.setBusy(false)
      globalThis.recoveryReview.setFailed(true)
    })
    await recent.waitFor({ state: 'detached' })
    await summary.press('Enter')
    await page.getByRole('button', { name: '刷新' }).click()
    await summary.press('Enter')
    await recent.getByText('资料版本已撤回').waitFor()
    await page.evaluate(() => {
      navigator.clipboard.writeText = () =>
        new Promise((resolve) => {
          globalThis.finishRecoveryCopy = resolve
        })
    })
    await copy.first().click()
    await page.evaluate(() => globalThis.recoveryReview.setScope('other'))
    await summary.waitFor({ state: 'detached' })
    await page.evaluate(() => {
      globalThis.finishRecoveryCopy()
      globalThis.recoveryReview.setScope('original')
    })
    await summary.press('Enter')
    assert.equal(await page.getByRole('status').count(), 0)
    assert.equal(await draft.inputValue(), original)
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined })
      globalThis.document.execCommand = (command) => {
        const input = globalThis.document.activeElement
        if (command !== 'copy' || !input.matches('textarea[readonly]')) return false
        globalThis.recoveryWrites.push(input.value.slice(input.selectionStart, input.selectionEnd))
        return true
      }
    })
    await copy.first().press('Space')
    await page.getByRole('status').getByText('原请求文字已复制', { exact: false }).waitFor()
    assert.equal(await copy.first().evaluate((el) => el.ownerDocument.activeElement === el), true)
    assert.equal(await page.evaluate(() => globalThis.recoveryWrites.at(-1)), original)
    assert.equal(await page.locator('textarea[readonly]').count(), 0)
    assert.deepEqual(await page.evaluate(() => globalThis.recoveryReview.calls), [
      'older',
      'refresh',
      'refresh',
    ])
    assert.deepEqual(requests, [])
    await page.close()
  }
})
