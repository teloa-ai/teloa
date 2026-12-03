import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

async function serveWorkbench(t, f) {
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await launchLoopbackFirefox()
  t.after(() => browser.close())
  return browser
}

async function ownerPage(browser, base, width) {
  const page = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width, height: 880 },
    reducedMotion: 'reduce',
  })
  assert.ok(
    (
      await page.request.post(base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  return page
}

test(
  'conversation feedback retains its own draft and retries only the text the owner confirmed',
  { timeout: 100000 },
  async (t) => {
    const privateText = '这是合成的对话正文，只在这个部署里可见'
    const f = await pairedEnvironments(t, () => privateText)
    const first = f.conversation.id
    const second = (await f.json('POST', '/conversations', { requestId: randomUUID() })).id
    await f.json('POST', f.root + '/messages', { requestId: randomUUID(), text: '合成工作内容' })
    const messages = await until(
      () => f.json('GET', f.root + '/messages'),
      (history) => history.messages.some((m) => m.body === privateText),
      'confirmed private answer',
    )
    const reply = messages.messages.find((m) => m.body === privateText)
    const release = await f.json('GET', '/api/deployment/release')
    assert.equal(release.manualFeedback, true)
    const browser = await serveWorkbench(t, f)
    for (const [label, width] of [
      ['desktop', 1366],
      ['narrow', 390],
    ]) {
      const page = await ownerPage(browser, f.base, width)
      const attempts = []
      const complete = Promise.withResolvers()
      const form = page.getByRole('dialog')
      const field = form.getByRole('textbox', { name: '内容' })
      const editor = page.locator('[data-composer-input][contenteditable="true"]')
      const header = page.getByRole('button', { name: '会话选项' })
      const like = page
        .locator('[data-message-id="' + reply.id + '"]')
        .getByRole('button', { name: '好的回答' })
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'POST',
      }
      await page.route('https://feedback.teloa.ai/**', async (route) => {
        const request = route.request()
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
        assert.equal(request.url(), 'https://feedback.teloa.ai/v1/feedback')
        assert.equal(request.method(), 'POST')
        assert.equal(request.headers().cookie, undefined)
        assert.equal(request.headers().referer, undefined)
        attempts.push(request.postDataJSON())
        if (attempts.length === 1) return route.fulfill({ status: 503, headers })
        await complete.promise
        await route.fulfill({
          json: { stored: true, receiptId: 'TF-' + randomUUID(), notification: 'pending' },
          headers,
        })
      })
      async function openConversation(id) {
        await page.goto(f.base + '/#conversation=' + id)
        await page
          .locator('[data-teloa-conversation-options][data-conversation-id="' + id + '"]')
          .waitFor()
      }
      async function openMenuFeedback() {
        await header.click()
        await page.getByRole('menuitem', { name: '反馈', exact: true }).click()
        await field.waitFor()
      }
      await openConversation(first)
      await like.focus()
      await like.press('Enter')
      const text = '希望反馈表单的说明更清楚。'
      await field.fill(text)
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await form.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-conversation-feedback-' + label + '.png',
          ),
          animations: 'disabled',
        })
      }
      await page.keyboard.press('Escape')
      await until(
        () => like.evaluate((el) => el === el.ownerDocument.activeElement),
        Boolean,
        'focus returned to the original reply',
      )
      await openConversation(second)
      await openMenuFeedback()
      assert.equal(await field.inputValue(), '')
      await field.fill('第二段对话的另一份草稿')
      await page.keyboard.press('Escape')
      await until(
        () => header.evaluate((el) => el === el.ownerDocument.activeElement),
        Boolean,
        'keyboard focus returned to the conversation menu',
      )
      await openConversation(first)
      await editor.fill('/feedback')
      await editor.press('Enter')
      assert.equal(await field.inputValue(), text)
      assert.deepEqual(attempts, [])
      const send = form.getByRole('button', { name: '确认发送' })
      await send.click()
      await form.getByRole('alert').waitFor()
      assert.equal(await field.inputValue(), text)
      await send.click()
      await until(
        async () => attempts.length,
        (n) => n === 2,
        'second explicit feedback attempt',
      )
      await openConversation(second)
      await openMenuFeedback()
      assert.equal(await field.inputValue(), '第二段对话的另一份草稿')
      complete.resolve()
      await page.keyboard.press('Escape')
      await openConversation(first)
      await page
        .locator('[data-message-id="' + reply.id + '"]')
        .getByRole('button', { name: '有问题的回答' })
        .click()
      await form.getByRole('status').getByText(/TF-/).waitFor()
      await form.getByRole('button', { name: '完成', exact: true }).click()
      assert.deepEqual(attempts[1], attempts[0])
      assert.deepEqual(Object.keys(attempts[0]).sort(), [
        'appVersion',
        'category',
        'email',
        'message',
        'requestId',
      ])
      assert.deepEqual(
        { ...attempts[0], requestId: '' },
        { appVersion: release.version, category: 'bug', email: '', message: text, requestId: '' },
      )
      assert.equal(
        (await f.json('GET', f.root + '/messages')).messages.length,
        messages.messages.length,
      )
      await openMenuFeedback()
      assert.equal(await field.inputValue(), '')
      await page.close()
    }
  },
)

test('a deployment with manual feedback disabled keeps conversations and local diagnostics available', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false, manualFeedback: false })
  const { id } = await f.json('POST', '/conversations/assistant')
  const message = randomUUID()
  await f.ctx.database.pool.query(
    "INSERT INTO conversation_messages(id,conversation_id,role,body) VALUES($1,$2,'assistant',$3)",
    [message, id, '已保存的离线回复'],
  )
  assert.equal((await f.json('GET', '/api/deployment/release')).manualFeedback, false)
  const browser = await serveWorkbench(t, f)
  const page = await ownerPage(browser, f.base, 390)
  const external = []
  await page.route('https://feedback.teloa.ai/**', (route) => {
    external.push(route.request().url())
    return route.abort()
  })
  await page.goto(f.base + '/#conversation=' + id)
  const row = page.locator('[data-message-id="' + message + '"]')
  await row.getByText('已保存的离线回复').waitFor()
  assert.equal(await row.getByRole('button', { name: '好的回答' }).count(), 0)
  await page.getByRole('button', { name: '会话选项' }).click()
  const menu = page.getByRole('menu')
  await menu.getByRole('menuitem', { name: /诊断/ }).waitFor()
  assert.equal(await menu.getByRole('menuitem', { name: '反馈', exact: true }).count(), 0)
  const received = page.waitForEvent('download')
  await menu.getByRole('menuitem', { name: /诊断/ }).click()
  const file = await received
  assert.equal(file.suggestedFilename(), 'teloa-conversation-diagnostic-' + id + '.ndjson')
  const diagnostic = await readFile(await file.path(), 'utf8')
  assert.equal(JSON.parse(diagnostic.split('\n')[0]).conversationId, id)
  assert.equal(diagnostic.includes('已保存的离线回复'), false)
  const editor = page.locator('[data-composer-input][contenteditable="true"]')
  await page.getByRole('button', { name: '添加文件或调用指令', exact: true }).click()
  const commands = page.getByRole('listbox', { name: '触发候选建议' })
  await commands.getByRole('option', { name: /文件/ }).waitFor()
  assert.equal(await commands.getByRole('option', { name: /反馈/ }).count(), 0)
  await editor.press('Escape')
  await editor.fill('/feedback')
  await editor.press('Enter')
  await page.getByRole('status').getByText('当前部署暂未提供手动反馈。').waitFor()
  assert.equal(await editor.innerText(), '/feedback')
  assert.equal((await f.json('GET', '/conversations/' + id + '/messages')).messages.length, 1)
  await page.goto(f.base + '/#settings?section=teloa-about')
  await page.getByRole('link', { name: 'support@teloa.ai', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '提交反馈', exact: true }).count(), 0)
  assert.deepEqual(external, [])
})

test(
  'the original composer command menu selects local actions and keeps the draft in its own conversation',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const { id } = await f.json('POST', '/conversations/assistant')
    const browser = await serveWorkbench(t, f)
    for (const width of [1366, 390]) {
      const page = await ownerPage(browser, f.base, width)
      await page.goto(f.base + '/#conversation=' + id, { waitUntil: 'domcontentloaded' })
      const editor = page.locator('[data-composer-input][contenteditable="true"]')
      const launcher = page.getByRole('button', { name: '添加文件或调用指令', exact: true })
      const list = page.getByRole('listbox', { name: '触发候选建议' })
      const form = page
        .getByRole('dialog')
        .filter({ has: page.getByRole('textbox', { name: '内容' }) })
      await editor.fill('还没发送的草稿')
      await launcher.click()
      await list.getByRole('option', { name: /文件/ }).waitFor()
      const sideHistory = list.getByRole('option', { name: '侧聊记录', exact: true })
      await sideHistory.waitFor()
      const geometry = await page.waitForFunction(() => {
        const menu = globalThis.document.querySelector('[data-trigger-menu]')
        if (!menu || !menu.style.getPropertyValue('--native-menu-left')) return false
        const b = menu.getBoundingClientRect()
        return (
          b.width > 0 &&
          b.left >= 0 &&
          b.right <= globalThis.innerWidth + 1 &&
          b.top >= 0 &&
          b.bottom <= globalThis.innerHeight + 1
        )
      })
      await geometry.dispose()
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await page.locator('[data-trigger-menu]').screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-composer-commands-' + (width === 390 ? 'narrow' : 'desktop') + '.png',
          ),
          animations: 'disabled',
        })
        await writeFile(
          resolve(process.env.TELOA_UI_EVIDENCE, 'composer-commands-' + width + '.json'),
          JSON.stringify({
            card: await editor.locator('xpath=ancestor::*[@data-composer-card][1]').boundingBox(),
            options: await list.getByRole('option').allTextContents(),
            menu: await page.locator('[data-trigger-menu]').boundingBox(),
          }),
        )
      }
      await sideHistory.click()
      const history = page.getByRole('dialog', { name: '侧聊记录' })
      await history.getByText('这段对话还没有侧聊。').waitFor()
      await page.keyboard.press('Escape')
      await history.waitFor({ state: 'hidden' })
      assert.equal(await editor.innerText(), '还没发送的草稿')
      await launcher.click()
      await list.waitFor()
      await launcher.click()
      await list.waitFor({ state: 'hidden' })
      assert.equal(await editor.innerText(), '还没发送的草稿')
      await launcher.focus()
      await launcher.press('Enter')
      for (const name of [/目标/, /计划/, /反馈/]) {
        await editor.press('ArrowDown')
        await list.getByRole('option', { name, selected: true }).waitFor()
      }
      assert.equal(
        await editor.evaluate(
          (e) =>
            e.ownerDocument.activeElement === e &&
            !!e.ownerDocument.getElementById(e.getAttribute('aria-activedescendant')),
        ),
        true,
      )
      await editor.press('Enter')
      await form.waitFor()
      await form.getByRole('button', { name: '关闭' }).click()
      assert.equal(await editor.innerText(), '还没发送的草稿')
      await editor.fill('/feed')
      await list.getByRole('option', { name: /反馈/ }).waitFor()
      await editor.evaluate((e) =>
        e.dispatchEvent(
          new globalThis.KeyboardEvent('keydown', {
            key: 'Enter',
            isComposing: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      )
      assert.equal(await form.count(), 0)
      assert.equal(await editor.innerText(), '/feed')
      await editor.press('Escape')
      await list.waitFor({ state: 'hidden' })
      assert.equal(await editor.innerText(), '/feed')
      await editor.fill('/fee')
      await list.getByRole('option', { name: /反馈/ }).click()
      await form.waitFor()
      await form.getByRole('button', { name: '关闭' }).click()
      await page.locator('[data-composer-placeholder]').waitFor()
      assert.equal(await editor.textContent(), '')
      await editor.fill('/fil')
      await list.getByRole('option', { name: /文件/ }).waitFor()
      const picking = page.waitForEvent('filechooser')
      await editor.press('Tab')
      const chooser = await picking
      assert.equal(await chooser.element().getAttribute('data-conversation-file-picker'), 'true')
      await chooser.setFiles([])
      await list.waitFor({ state: 'hidden' })
      await page.locator('[data-composer-placeholder]').waitFor()
      assert.equal(await editor.textContent(), '')
      assert.equal((await f.json('GET', '/conversations/' + id + '/messages')).messages.length, 0)
      await page.close()
    }
  },
)
