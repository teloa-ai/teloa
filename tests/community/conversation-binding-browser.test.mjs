import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'

test(
  'the original composer binding strip retries only the selected conversation and preserves history and draft',
  { timeout: 90000 },
  async (t) => {
    const { ctx, base, json, conversation, root, turns, personal, container } =
      await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const other = await json('POST', '/conversations', { requestId: randomUUID() })
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await page.goto(base + '/#conversation=' + conversation.id)
    const input = page.locator('[data-composer-input]')
    const picker = (id) => page.locator('[data-conversation-place="' + id + '"]')
    const strip = page.locator('[data-conversation-binding]')
    await picker(conversation.id).waitFor()
    await input.fill('合成历史消息')
    await input.press('Enter')
    await page.getByRole('log').getByText('合成历史消息', { exact: true }).waitFor()
    await page
      .getByRole('log')
      .getByText(/^(personal|container) default$/)
      .waitFor()
    await input.fill('保留的工作草稿')
    const mutations = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith(root + '/') && request.method() !== 'GET')
        mutations.push(request.method() + ' ' + new URL(request.url()).pathname)
    })
    const replies = Array.from({ length: 3 }, () => Promise.withResolvers())
    t.after(() => replies.forEach((reply) => reply.resolve({ status: 503 })))
    let pauseBackground = false
    const backgroundStarted = Promise.withResolvers(),
      releaseBackground = Promise.withResolvers()
    t.after(() => releaseBackground.resolve())
    // Background reads can occur while Firefox is locating the button. Only the user's
    // activation advances the simulated service to its next response, including a keyboard click.
    await page.addInitScript(() => {
      const doc = globalThis.document
      let attempts = 0
      doc.addEventListener(
        'click',
        (event) => {
          if (event.isTrusted && event.target.closest?.('[data-conversation-binding] button'))
            doc.documentElement.dataset.bindingRetry = String(++attempts)
        },
        true,
      )
    })
    await page.route(
      (url) => url.pathname === root + '/context',
      async (route) => {
        assert.equal(route.request().method(), 'GET')
        const attempt = await page.evaluate(() =>
          Number(globalThis.document.documentElement.dataset.bindingRetry ?? 0),
        )
        if (attempt === replies.length) return route.continue()
        assert.ok(replies[attempt], 'unexpected retry activation')
        if (attempt === 0 && pauseBackground) {
          backgroundStarted.resolve()
          await releaseBackground.promise
        }
        await route.fulfill(await replies[attempt].promise)
      },
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await strip.getByText('正在确认工作会话绑定…').waitFor()
    assert.equal(await strip.getAttribute('role'), 'status')
    await page.getByRole('log').getByText('合成历史消息', { exact: true }).waitFor()
    assert.equal(await input.getAttribute('contenteditable'), 'false')
    assert.equal(await input.innerText(), '保留的工作草稿')

    replies[0].resolve({ status: 503, json: { error: 'synthetic_outage' } })
    const retry = strip.getByRole('button', { name: '重试绑定' })
    await retry.waitFor()
    await strip.getByText('暂时无法读取团队和执行环境。').waitFor()
    assert.equal(await strip.getAttribute('role'), 'alert')
    assert.ok(!(await strip.innerText()).includes('synthetic_outage'))
    for (const [width, height] of [
      [1360, 900],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      // A layout change can replace the alert. Scroll and hit-test the same live button in one frame.
      await page.waitForFunction(
        (width) => {
          if (globalThis.innerWidth !== width) return false
          const buttons = globalThis.document.querySelectorAll(
            '[data-conversation-binding][role="alert"] button',
          )
          if (buttons.length !== 1) return false
          const button = buttons[0]
          button.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
          const box = button.getBoundingClientRect()
          const hit = button.ownerDocument.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          )
          return (
            box.width > 0 &&
            box.height > 0 &&
            box.left >= 0 &&
            box.right <= width &&
            button.contains(hit)
          )
        },
        width,
        { timeout: 10000 },
      )
      await retry.waitFor()
      if (process.env.TELOA_TEST_CAPTURE_DIR) {
        await mkdir(process.env.TELOA_TEST_CAPTURE_DIR, { recursive: true })
        await strip.screenshot({
          path: resolve(process.env.TELOA_TEST_CAPTURE_DIR, 'binding-' + width + '.png'),
        })
      }
    }
    const selected = await json('GET', root + '/context')
    const unusedNode = selected.environmentId === personal.id ? container : personal
    const background = page.waitForResponse(
      (response) => response.url() === base + root + '/context' && response.status() === 503,
    )
    await retry.focus()
    pauseBackground = true
    try {
      await unusedNode.stop()
      await backgroundStarted.promise
      assert.equal(
        await strip.getAttribute('role'),
        'alert',
        'keep the last binding failure visible while an automatic read is pending',
      )
      assert.equal(await retry.evaluate((b) => b === b.ownerDocument.activeElement), true)
    } finally {
      pauseBackground = false
      releaseBackground.resolve()
    }
    await background
    assert.equal(await page.locator('html').getAttribute('data-binding-retry'), null)
    await retry.press('Enter')
    await strip.getByText('正在确认工作会话绑定…').waitFor()
    replies[1].resolve({ status: 200, json: { revision: 'incomplete' } })
    await retry.waitFor()
    assert.equal(await input.getAttribute('contenteditable'), 'false')

    // A reply for the abandoned conversation must never change the new conversation.
    await retry.click()
    await strip.getByText('正在确认工作会话绑定…').waitFor()
    await page.evaluate((id) => {
      globalThis.location.hash = 'conversation=' + id
    }, other.id)
    await picker(other.id).waitFor()
    replies[2].resolve({ status: 404, json: { error: 'conversation_not_found' } })
    assert.equal(await strip.count(), 0)
    await page.evaluate((id) => {
      globalThis.location.hash = 'conversation=' + id
    }, conversation.id)
    await strip.getByText('会话暂不可用').waitFor()
    const expected = await json('GET', root + '/context')
    const [reopened] = await Promise.all([
      page.waitForResponse(
        (response) => response.url() === base + root + '/context' && response.ok(),
      ),
      retry.click(),
    ])
    const actual = await reopened.json()
    assert.equal(await page.locator('html').getAttribute('data-binding-retry'), '3')
    assert.equal(actual.environmentId, expected.environmentId)
    assert.equal(actual.teamId, expected.teamId)
    assert.deepEqual(actual.directory, expected.directory)
    assert.equal(actual.revision, expected.revision)
    await picker(conversation.id).waitFor()
    assert.equal(await strip.count(), 0)
    assert.equal(await input.getAttribute('contenteditable'), 'true')
    assert.equal(await input.innerText(), '保留的工作草稿')
    assert.deepEqual(mutations, [])
    assert.equal(turns.length, 1)
    assert.deepEqual(errors, [])
  },
)
