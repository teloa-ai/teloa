import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

test(
  'checking an uncertain text submission preserves edits and never sends another message',
  { timeout: 100000 },
  async (t) => {
    const reply = Promise.withResolvers()
    t.after(() => reply.resolve())
    const f = await pairedEnvironments(t, () => reply.promise)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#conversation=' + f.conversation.id, {
      waitUntil: 'domcontentloaded',
    })
    // A fresh browser shows the local account notice above the composer until the owner closes it.
    await page.locator('[data-conversation-place] details[open] > summary').click()
    const editor = page.locator('[data-composer-input][contenteditable=true]')
    const send = page.getByRole('button', { name: '发送消息', exact: true })
    const review = page.locator('[data-submission-review]')
    const check = review.getByRole('button', { name: '核对发送回执', exact: true })
    const keep = review.getByRole('button', { name: '保留当前草稿', exact: true })
    await editor.waitFor()
    const layout = page.locator('[data-conversation-content]')
    await layout.and(page.locator('[data-content-phase="hero"]')).waitFor()
    const submissions = []
    const endpoint = f.base + f.root + '/messages'
    let delivery = 'accepted'
    await page.route(endpoint, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      submissions.push(route.request().postDataJSON())
      if (delivery === 'received-no-reply') {
        const response = await route.fetch()
        assert.ok(response.ok())
        await response.dispose()
      }
      if (delivery === 'accepted') return route.continue()
      await route.abort('failed')
    })
    const history = async () =>
      (await f.json('GET', f.root + '/messages')).messages
        .filter((message) => message.role === 'user')
        .map((message) => message.body)
    async function lose(text, mode) {
      delivery = mode
      await editor.fill(text)
      const lost = page.waitForEvent('requestfailed', {
        predicate: (r) => r.url() === endpoint && r.method() === 'POST',
      })
      await send.click()
      await lost
      delivery = 'accepted'
      // The browser reports the failed HTTP request before React presents the unknown receipt.
      await check.waitFor()
    }
    const firstMessage = '整理本周的读书笔记'
    const releaseHistory = Promise.withResolvers()
    t.after(() => releaseHistory.resolve())
    const historyRead = (url) =>
      url.pathname === f.root + '/messages' && url.searchParams.has('after')
    await page.route(historyRead, async (route) => {
      const response = await route.fetch()
      assert.ok(response.ok())
      const { messages } = await response.json()
      if (messages.some((message) => message.role === 'user' && message.body === firstMessage))
        await releaseHistory.promise
      await route.fulfill({ response })
    })
    await lose(firstMessage, 'received-no-reply')
    await editor.fill('这段新文字尚未发送')
    const receiptUrl = f.base + f.root + '/message-requests/' + submissions[0].requestId
    const pressed = await pressMouseOn(page, send)
    await Promise.all([
      page.waitForResponse(
        (response) => response.url() === receiptUrl && response.status() === 200,
      ),
      (async () => {
        try {
          releaseHistory.resolve()
          await layout.and(page.locator('[data-content-phase="active"]')).waitFor()
          await page.waitForFunction(
            ({ x, y }) => {
              const { document } = globalThis
              const button = document.querySelector('button[aria-label="发送消息"]')
              return button && !button.contains(document.elementFromPoint(x, y))
            },
            { x: pressed.clientX, y: pressed.clientY },
          )
        } finally {
          await page.mouse.up()
        }
      })(),
    ])
    reply.resolve()
    await page.unroute(historyRead)
    await review.waitFor({ state: 'hidden' })
    assert.equal(await editor.innerText(), '这段新文字尚未发送')
    assert.equal(submissions.length, 1)
    assert.deepEqual(await history(), ['整理本周的读书笔记'])
    await lose('写一份下周阅读清单', 'not-delivered')
    await check.waitFor()
    const screenshots = process.env.TELOA_UI_EVIDENCE
    if (screenshots) {
      await mkdir(screenshots, { recursive: true })
      for (const width of [1366, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
        await review.screenshot({
          path: resolve(screenshots, 'current-submission-receipt-' + width + '.png'),
        })
        const parentWidth = await review.evaluate((el) => el.parentElement.clientWidth)
        await writeFile(
          resolve(screenshots, 'submission-width-' + width + '.json'),
          JSON.stringify({ parentWidth }),
        )
      }
    }
    await editor.fill('保留这次修改')
    const missingUrl = f.base + f.root + '/message-requests/' + submissions[1].requestId
    await page.route(
      missingUrl,
      (route) =>
        route.fulfill({
          status: 404,
          json: { error: 'conversation_not_found' },
        }),
      { times: 1 },
    )
    await Promise.all([check.click(), page.waitForResponse(missingUrl)])
    await check.waitFor()
    assert.equal(await keep.count(), 0)
    await Promise.all([check.click(), page.waitForResponse(missingUrl)])
    await keep.waitFor()
    await send.click()
    assert.equal(submissions.length, 2)
    assert.deepEqual(await history(), ['整理本周的读书笔记'])
    await keep.click()
    await review.waitFor({ state: 'hidden' })
    assert.equal(await editor.innerText(), '保留这次修改')
    await Promise.all([
      send.click(),
      page.waitForResponse(
        (r) => r.url() === endpoint && r.request().method() === 'POST' && r.ok(),
      ),
    ])
    assert.notEqual(submissions[1].requestId, submissions[2].requestId)
    assert.deepEqual(await history(), ['整理本周的读书笔记', '保留这次修改'])
    await lose('继续发送同一份提纲', 'not-delivered')
    const original = submissions[3].requestId
    const originalUrl = f.base + f.root + '/message-requests/' + original
    await Promise.all([check.click(), page.waitForResponse(originalUrl)])
    await keep.click()
    await Promise.all([
      send.click(),
      page.waitForResponse(
        (r) => r.url() === endpoint && r.request().method() === 'POST' && r.ok(),
      ),
    ])
    assert.equal(submissions[4].requestId, original)
    assert.deepEqual(await history(), ['整理本周的读书笔记', '保留这次修改', '继续发送同一份提纲'])
    await context.setOffline(true)
    try {
      await review.getByText('网络不可用', { exact: false }).waitFor()
      assert.equal(submissions.length, 5)
    } finally {
      await context.setOffline(false)
    }
    await review.waitFor({ state: 'hidden' })
  },
)

test(
  'another request with the same text cannot acknowledge a draft',
  { timeout: 100000 },
  async (t) => {
    const f = await pairedEnvironments(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const text = '同一份问题'
    const earlier = { requestId: crypto.randomUUID(), text }
    const endpoint = f.base + f.root + '/messages'
    const previousRun = await f.json('POST', f.root + '/messages', earlier)
    const previousReceipt = await f.json('GET', f.root + '/message-requests/' + earlier.requestId)
    const retry = await f.json('POST', f.root + '/messages', earlier)
    for (const receipt of [previousRun, previousReceipt, retry]) {
      assert.equal(receipt.conversationId, f.conversation.id)
      assert.equal(receipt.requestId, earlier.requestId)
      assert.equal(receipt.executionId, previousRun.executionId)
    }
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#conversation=' + f.conversation.id)
    // A fresh browser shows the local account notice above the composer until the owner closes it.
    await page.locator('[data-conversation-place] details[open] > summary').click()
    const editor = page.locator('[data-composer-input][contenteditable=true]')
    const review = page.locator('[data-submission-review]')
    const check = review.getByRole('button', { name: '核对发送回执', exact: true })
    const submissions = []
    await page.route(endpoint, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      submissions.push(route.request().postDataJSON())
      return route.fulfill({ json: previousRun })
    })
    await editor.fill(text)
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await check.waitFor()
    assert.equal(await editor.innerText(), text)
    assert.equal(submissions.length, 1)
    const current = submissions[0]
    assert.notEqual(current.requestId, earlier.requestId)
    const url = f.base + f.root + '/message-requests/' + current.requestId
    await editor.fill('后来写的文字')
    for (const receipt of [
      previousReceipt,
      { ...previousReceipt, requestId: current.requestId, conversationId: crypto.randomUUID() },
    ]) {
      await page.route(url, (route) => route.fulfill({ json: receipt }), { times: 1 })
      await Promise.all([page.waitForResponse(url), check.click()])
      await check.waitFor()
      assert.equal(await editor.innerText(), '后来写的文字')
    }
    await Promise.all([page.waitForResponse(url), check.click()])
    await review.getByRole('button', { name: '保留当前草稿', exact: true }).click()
    await review.waitFor({ state: 'hidden' })
    assert.equal(await editor.innerText(), '后来写的文字')
    assert.equal(submissions.length, 1)
    const history = await f.json('GET', f.root + '/messages')
    assert.deepEqual(
      history.messages.filter((message) => message.role === 'user').map((message) => message.id),
      [previousRun.inputMessageId],
    )
  },
)
