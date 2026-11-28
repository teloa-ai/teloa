import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

test(
  'Firefox updates the original process header in place, keeps uncertain child calls neutral and reopens scoped history offline',
  { timeout: 120000 },
  async (t) => {
    const ready = Promise.withResolvers(),
      settle = Promise.withResolvers(),
      finish = Promise.withResolvers()
    const write = { id: 1, group: 1, name: 'write', category: 'write', state: 'started' }
    // Release the scripted turn before the fixture waits for its Node to stop.
    t.after(() => {
      settle.resolve()
      finish.resolve()
    })
    const f = await pairedEnvironments(t, async (turn) => {
      if (turn.text === '另一段对话') {
        for (let id = 1; id <= 26; id++) {
          const read = { ...write, id, name: 'read', category: 'read' }
          turn.onToolActivity(read)
          turn.onToolActivity({ ...read, state: 'succeeded' })
        }
        return '另一段答复。'
      }
      turn.onToolActivity(write)
      ready.resolve()
      await settle.promise
      turn.onToolActivity({ ...write, state: 'succeeded' })
      const root = { id: 2, group: 2, name: 'run_code', category: 'code', state: 'started' }
      const child = { id: 3, group: 2, parent: 2, name: 'edit', category: 'edit', state: 'started' }
      turn.onToolActivity(root)
      turn.onToolActivity(child)
      turn.onToolActivity({ ...child, state: 'failed' })
      turn.onToolActivity({ ...root, state: 'succeeded' })
      await finish.promise
      return '本轮核对完毕。'
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const other = await f.json('POST', '/conversations', {})
    const otherPath = '/conversations/' + other.id
    const otherRun = await f.json('POST', otherPath + '/messages', {
      requestId: randomUUID(),
      text: '另一段对话',
    })
    const otherHistory = await until(
      () => f.json('GET', otherPath + '/messages'),
      (value) => value.messages.some((m) => m.id === otherRun.replyMessageId),
      'other conversation reply',
    )
    const otherCursor = otherHistory.messages.find((m) => m.id === otherRun.inputMessageId).cursor
    const otherReceipts = await f.json(
      'GET',
      otherPath +
        '/tool-activity?' +
        new URLSearchParams({ from: otherCursor, through: otherCursor }),
    )
    const run = await f.json('POST', f.root + '/messages', {
      requestId: randomUUID(),
      text: '核对合成文件。',
    })
    await ready.promise
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(16000)
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const url = f.base + '/#conversation=' + f.conversation.id
    await openWorkbenchPage(page, url, 'signed-in')
    const group = (n) => page.locator('[data-chat-group-key="' + run.executionId + ':' + n + '"]')
    const button = group(1).getByRole('button')
    await group(1).getByRole('button', { name: '正在写入文件', exact: true }).waitFor()
    assert.equal(
      await button.locator('[data-shimmer-text]').getAttribute('data-shimmer-text'),
      '正在写入文件',
    )
    await button.focus()
    await button.press('Enter')
    await group(1).locator('[data-tool-call="1"]').getByText('进行中', { exact: true }).waitFor()
    await button.press('Space')
    assert.equal(await button.getAttribute('aria-expanded'), 'false')
    settle.resolve()
    await group(1).getByRole('button', { name: '已写入文件', exact: true }).waitFor()
    const mixed = group(2).getByRole('button', { name: '已调用工具', exact: true })
    await mixed.click()
    await group(2)
      .locator('[data-tool-call="3"][data-tool-parent="2"]')
      .getByText('失败', { exact: true })
      .waitFor()
    assert.equal(await group(2).getByRole('button', { name: '修改了文件', exact: true }).count(), 0)
    finish.resolve()
    await page.getByText('本轮核对完毕。', { exact: true }).waitFor()
    const shot = process.env.TELOA_UI_EVIDENCE
    for (const [name, width, height] of [
      ['desktop', 1366, 900],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await group(2).locator('[data-tool-call="3"]').waitFor()
      const bounds = await group(2).boundingBox()
      assert.ok(bounds && bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= width)
      if (shot) {
        await mkdir(shot, { recursive: true })
        await group(2).screenshot({
          path: join(shot, 'current-tool-process-' + name + '.png'),
          animations: 'disabled',
        })
      }
    }
    await f.personal.stop()
    let wrong = true
    await page.route('**' + f.root + '/tool-activity?*', (route) =>
      wrong
        ? route.fulfill({ json: { ...otherReceipts, conversationId: f.conversation.id } })
        : route.continue(),
    )
    const [wrongResponse] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === f.root + '/tool-activity',
      ),
      page.reload({ waitUntil: 'domcontentloaded' }),
    ])
    assert.equal((await wrongResponse.json()).items[0].executionId, otherRun.executionId)
    const error = page.locator('[data-tool-activity-error]')
    await error.waitFor()
    assert.equal(await page.locator('[data-chat-group-key]').count(), 0)
    const receiptUrl = new URL(wrongResponse.url())
    const checking = f.holdSuccessfulResponses('GET', receiptUrl.pathname + receiptUrl.search)
    wrong = false
    try {
      await page.evaluate(() => globalThis.document.dispatchEvent(new Event('visibilitychange')))
      await t.waitFor(() => assert.ok(checking.count() > 0), { timeout: 16000 })
      const retry = error.getByRole('button', { name: '重试' })
      assert.ok(
        await retry.isVisible(),
        'unverified calls remain hidden with a retry while the next read is pending',
      )
      await retry.click()
      await t.waitFor(() => assert.ok(checking.count() >= 2), { timeout: 16000 })
    } finally {
      checking.release()
    }
    await group(1).getByRole('button', { name: '已写入文件', exact: true }).waitFor()
    await group(2).getByRole('button', { name: '已调用工具', exact: true }).click()
    await group(2).locator('[data-tool-call="3"]').getByText('失败', { exact: true }).waitFor()
    assert.equal(f.turns.length, 2)
    await page.goto(f.base + '/#conversation=' + other.id)
    const long = page.locator('[data-chat-group-key="' + otherRun.executionId + ':1"]')
    await long.getByRole('button', { name: '已读取文件', exact: true }).press('Enter')
    const scroll = long.locator('[data-step-process-body]')
    await long.locator('[data-scroll-down=true]').waitFor()
    assert.equal(await scroll.locator('[data-tool-call]').count(), 26)
    assert.equal(await scroll.evaluate((node) => node.scrollTop), 0)
    await scroll.evaluate((node) => node.scrollTo(0, node.scrollHeight))
    await long.locator('[data-scroll-up=true]:not([data-scroll-down])').waitFor()
    await long.getByRole('button', { name: '已读取文件', exact: true }).press('Space')
    await scroll.waitFor({ state: 'hidden' })
  },
)
