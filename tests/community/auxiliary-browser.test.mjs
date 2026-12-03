import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { textProvider } from './auxiliary-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

const nextStep = '请核对本周计划里的下一项，列出负责人、预计完成时间和仍需确认的依赖。'

async function firstGlyph(locator) {
  return locator.evaluate((el) => {
    const doc = el.ownerDocument
    const walker = doc.createTreeWalker(el, doc.defaultView.NodeFilter.SHOW_TEXT)
    const node = walker.nextNode()
    const range = doc.createRange()
    range.setStart(node, 0)
    range.setEnd(node, 1)
    const glyph = range.getBoundingClientRect()
    const scroll = el.closest('[data-input-scroll]').getBoundingClientRect()
    return { x: glyph.left - scroll.left, y: glyph.top - scroll.top }
  })
}

test(
  'Firefox configures the auxiliary model and backoff, accepts a ghost suggestion into the draft and extracts private memory from a selected message',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, base, endpoint, journal, pairing, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const provider = await textProvider(t, (r) => {
      const s = r.body.messages[0].content
      if (s.startsWith('Extract') && r.body.messages[1].content.includes('本周计划已准备。'))
        return { disconnect: true }
      return {
        text: s.startsWith('Suggest')
          ? JSON.stringify([nextStep])
          : s.startsWith('Extract')
            ? '{"title":"合成偏好","body":"每周核对测试计划。"}'
            : '每周测试计划',
      }
    })
    const model = await json('POST', '/api/accounts', {
      kind: 'model',
      name: '测试用本地模型',
      teamId: null,
      settings: {
        provider: 'openai-compatible',
        url: provider.url,
        model: 'offline-local-test',
        secret: { mode: 'none' },
      },
    })
    const node = new TeloaNode(journal, pairing, async () => '本周计划已准备。'),
      abort = new AbortController(),
      ready = Promise.withResolvers()
    const connection = node.connect(endpoint, ready.resolve, abort.signal)
    void connection.catch(() => {})
    let browser
    closePeers(async () => {
      await browser?.close()
      abort.abort()
      await connection.catch(() => {})
      await node.stop()
    })
    await ready.promise
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1420, height: 900 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(12000)
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await page.goto(base)
    const settings = page.getByRole('button', { name: '设置', exact: true })
    await settings.click()
    await page.getByRole('button', { name: '模型', exact: true }).click()
    await page.getByRole('combobox', { name: '工作空间默认模型' }).selectOption(model.id)
    await page.getByRole('spinbutton', { name: '最多重试次数' }).fill('0')
    await page.getByRole('button', { name: '保存修改' }).click()
    await until(
      () => json('GET', '/api/settings/models'),
      (r) => r.revision === 1,
      'actual saved model settings',
    )
    await page.getByRole('button', { name: '关闭设置' }).click()
    const box = page.locator('[data-composer-input]')
    await box.fill('每周核对测试计划。')
    await box.press('Enter')
    await page.getByText('本周计划已准备。', { exact: true }).waitFor()
    const ghost = page.locator('[data-composer-suggestion]')
    await ghost.getByText(nextStep, { exact: true }).waitFor()
    const primaryRoute = new URL(page.url()).hash
    await page
      .locator('aside nav')
      .getByRole('button', { name: /^工作台(?:\s|$)/ })
      .click()
    await page.locator('[data-teloa-home-briefing]').waitFor()
    await page.getByRole('button', { name: '选择模型', exact: true }).waitFor()
    assert.equal(await ghost.count(), 0)
    assert.equal(await page.getByRole('button', { name: '查看完整上下文', exact: true }).count(), 0)
    await page.evaluate((hash) => {
      globalThis.location.hash = hash
    }, primaryRoute)
    await ghost.getByText(nextStep, { exact: true }).waitFor()
    const clearBox = async () => {
      await box.press('ControlOrMeta+a')
      await box.press('Backspace')
    }
    for (const width of [1420, 390]) {
      await page.setViewportSize({ width, height: 900 })
      const before = await firstGlyph(ghost)
      const hint = await ghost.boundingBox()
      const field = await box.boundingBox()
      assert.ok(hint.y + hint.height <= field.y + field.height + 1, 'the field contains the hint')
      if (width === 390)
        assert.ok(hint.height > 40, 'long suggestions wrap inside the narrow editor')
      if (process.env.TELOA_UI_EVIDENCE)
        await page.locator('[data-composer-card]').screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'next-message-suggestion-' + width + '.png'),
        })
      await box.fill('请先检查另一项。')
      await ghost.waitFor({ state: 'hidden' })
      const typed = await firstGlyph(box)
      await clearBox()
      await ghost.getByText(nextStep, { exact: true }).waitFor()
      await box.press('Tab')
      await until(
        () => box.innerText(),
        (text) => text === nextStep,
        'accepted draft',
      )
      await ghost.waitFor({ state: 'hidden' })
      await box.press('!')
      assert.equal(await box.innerText(), nextStep + '!')
      await clearBox()
      await ghost.getByText(nextStep, { exact: true }).waitFor()
      assert.ok(
        Math.abs(typed.x - before.x) <= 1 && Math.abs(typed.y - before.y) <= 1,
        'suggestion and draft first glyphs align: ' + JSON.stringify({ width, before, typed }),
      )
    }
    await page.setViewportSize({ width: 1420, height: 900 })
    await box.press('a')
    await ghost.waitFor({ state: 'hidden' })
    await box.press('Backspace')
    await ghost.waitFor()
    await box.evaluate((el) =>
      el.dispatchEvent(
        new el.ownerDocument.defaultView.CompositionEvent('compositionstart', { bubbles: true }),
      ),
    )
    await ghost.waitFor({ state: 'hidden' })
    await box.evaluate((el) =>
      el.dispatchEvent(
        new el.ownerDocument.defaultView.CompositionEvent('compositionend', {
          bubbles: true,
          data: '研',
        }),
      ),
    )
    // Firefox commits the composed text with an input event after compositionend.
    await page.keyboard.insertText('研')
    assert.ok((await box.innerText()).includes('研'))
    await clearBox()
    await ghost.waitFor()
    await box.press('Shift+Tab')
    assert.equal(await box.evaluate((el) => el.contains(el.ownerDocument.activeElement)), false)
    await page.locator('input[data-conversation-file-picker]').setInputFiles({
      name: '计划.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('计划附件'),
    })
    const remove = page.getByRole('button', { name: '移除文件 计划.txt' })
    await remove.waitFor()
    await ghost.waitFor({ state: 'hidden' })
    await remove.click()
    await ghost.waitFor()
    await box.press('Escape')
    await ghost.waitFor({ state: 'hidden' })
    await box.fill('本人草稿')
    await clearBox()
    assert.equal(await ghost.count(), 0)
    const conversation = await json('POST', '/conversations/assistant')
    const messages = (await json('GET', '/conversations/' + conversation.id + '/messages')).messages
    assert.equal(messages.length, 2)
    await page.getByRole('button', { name: '会话选项', exact: true }).click()
    await page.getByRole('menuitem', { name: '模型调用记录', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: '对话标题' }).waitFor()
    await dialog
      .getByText(/25 → 6/)
      .first()
      .waitFor()
    await page.keyboard.press('Escape')
    await settings.click()
    await page.getByRole('button', { name: '关于你', exact: true }).click()
    await page.getByRole('button', { name: '添加记忆' }).click()
    await dialog.getByRole('combobox', { name: '记忆依据' }).selectOption('message')
    await dialog.getByRole('combobox', { name: '来源消息' }).selectOption(messages[0].id)
    // Refresh the private source between pointerdown and pointerup, after the user picked the message.
    const extract = dialog.getByRole('button', { name: '从依据提炼记忆' })
    const original = await extract.elementHandle()
    const entered = Promise.withResolvers(),
      resume = Promise.withResolvers()
    await page.route('**/api/memories/private/self/message-sources*', async (route) => {
      entered.resolve()
      await resume.promise
      await route.continue().catch(() => {})
    })
    const bounds = await extract.boundingBox()
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await page.mouse.down()
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    try {
      await entered.promise
      assert.ok(await original.evaluate((el) => el.isConnected))
      assert.equal(
        await dialog.getByRole('combobox', { name: '来源消息' }).locator('option').count(),
        1,
      )
      await page.mouse.up()
    } finally {
      resume.resolve()
    }
    await page.getByText('合成偏好', { exact: true }).waitFor()
    const notes = (await json('GET', '/api/memories/private/self')).items
    assert.deepEqual(notes[0].evidence, [
      [{ kind: 'message', messageId: messages[0].id, conversationId: conversation.id }],
    ])
    assert.equal(notes[0].origin, 'extracted')
    await page.getByRole('button', { name: '添加记忆' }).click()
    await dialog.getByRole('combobox', { name: '记忆依据' }).selectOption('message')
    await dialog.getByRole('combobox', { name: '来源消息' }).selectOption(messages[1].id)
    const jobCreated = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith('/api/memories/private/self/extractions'),
    )
    await extract.click()
    const job = await (await jobCreated).json()
    const receipt = await until(
      () => json('GET', '/api/memories/private/self/extractions/' + job.id),
      (entry) => entry.status === 'needs-review',
      'private extraction with a lost model response',
    )
    assert.equal(receipt.reason, 'model_response_unknown')
    const jobStatus = await until(
      () => page.getByRole('status').filter({ hasText: '从依据提炼记忆' }).textContent(),
      (text) => text.includes('待核对'),
      'receipt shown to the owner',
    )
    await page.goto(base + '/#settings?section=teloa-auto-dream')
    const personal = page.locator(
      '[data-memory-history-subject="#settings?section=private-memory"]',
    )
    const day = personal.getByRole('button', { name: /待核对/ })
    await day.click()
    await page.getByText('结果待核对', { exact: true }).waitFor()
    const dayStatus = (await day.getAttribute('aria-label')).split(' · ').slice(2).join(' · ')
    assert.deepEqual(
      { jobStatus, dayStatus },
      { jobStatus: '从依据提炼记忆 · 待核对', dayStatus: '已保存记忆 × 1 · 待核对 × 1' },
    )
    await personal.getByRole('link', { name: '关于你' }).click()
    await page.getByText('合成偏好', { exact: true }).waitFor()
    assert.deepEqual(
      (await json('GET', '/api/memories/private/self')).items.map((item) => item.id),
      [notes[0].id],
    )
    assert.equal(
      provider.requests.filter((r) => r.body.messages[0].content.startsWith('Extract')).length,
      2,
    )
    assert.deepEqual(errors, [])
  },
)
