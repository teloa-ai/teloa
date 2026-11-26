import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test('the inline employee reference and signed reply each use the visible name of their own source', async (t) => {
  const fixture = await buildBrowserFixture(
    'tests/community/fixtures/employee-mention-review.tsx',
    'EmployeeMentionReview',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  for (const width of [1366, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'zh-CN' })
    const requests = []
    page.on('request', (request) => requests.push(request.url()))
    page.on('websocket', (socket) => requests.push(socket.url()))
    await page.setContent('<html lang="zh-CN"><body><div id="root"></div></body></html>')
    await page.addStyleTag({
      content:
        fixture.css + '\n#sample,#reply-sample{box-sizing:border-box;width:320px;padding:8px}',
    })
    await page.addScriptTag({ content: fixture.code })
    const sample = page.locator('#sample')
    const chip = sample.locator('[data-ref-chip="session"]')
    await sample.getByText('@值班分析员', { exact: true }).waitFor()
    assert.equal(await chip.getAttribute('title'), '@值班分析员')
    assert.equal(await chip.evaluate((element) => element.tagName), 'SPAN')
    assert.equal(await sample.locator('button, a, [tabindex]').count(), 0)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await sample.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-employee-mention-' + width + '.png'),
      })
    }
    await chip.click()
    for (const [state, label] of [
      ['previous', '@历史值班员'],
      ['unavailable', '@AI 员工'],
      ['differentEmployee', '@AI 员工'],
      ['current', '@值班分析员'],
      ['withdrawn', '@AI 员工'],
    ]) {
      await page.evaluate((state) => globalThis.reviewMention(state), state)
      await sample.getByText(label, { exact: true }).waitFor()
      assert.equal(await chip.getAttribute('title'), label)
    }
    assert.equal(await sample.textContent(), '请 @AI 员工 核对交接记录。@同事')
    assert.ok(!(await sample.innerHTML()).includes('employee-private-id'))
    const conversationId = 'conversation-one'
    const reply = { id: 'answer-one', executionId: 'run-one', role: 'assistant' }
    const author = {
      conversationId,
      messageId: reply.id,
      executionId: reply.executionId,
      name: '值班分析员',
    }
    const signed = { conversationId, reply, author }
    const show = (props) => page.evaluate((data) => globalThis.reviewReply(data), props)
    const answer = page.locator('#reply-sample')
    const signature = answer.getByText(author.name, { exact: true })
    await show(signed)
    await signature.waitFor()
    if (process.env.TELOA_UI_EVIDENCE)
      await answer.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-employee-reply-' + width + '.png'),
      })
    for (const changed of [
      { conversationId: 'conversation-two' },
      { reply: { ...reply, id: 'answer-two' } },
      { reply: { ...reply, executionId: 'run-two' } },
      { reply: { ...reply, role: 'user' } },
      { reply: undefined },
      { author: undefined },
      { author: { ...author, name: ' ' } },
    ]) {
      await show({ ...signed, ...changed })
      await signature.waitFor({ state: 'hidden' })
      assert.equal(await answer.textContent(), '已核对交接记录。')
      await show(signed)
      await signature.waitFor()
    }
    assert.deepEqual(requests, [])
    await page.close()
  }
})
