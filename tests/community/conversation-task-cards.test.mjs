import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'the original task card and the full long parameters stay bound to one confirmed approval across tabs',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const chat = (await f.json('POST', '/conversations')).id,
      root = '/conversations/' + chat
    const grant = await f.json('POST', '/api/tool-grants', {
      environmentId: f.pairing.binding.environmentId,
      tool: 'local-fixture',
      action: 'review',
      target: 'test-report',
      account: 'owner',
    })
    const parameters = {
      summary: 'Synthetic review',
      description: 'Sample text. '.repeat(6000) + 'Distinct final line.',
    }
    const input = { requestId: randomUUID(), grantId: grant.id, title: '复核合成报告', parameters }
    const [item, again] = await Promise.all([
      f.json('POST', root + '/work', input),
      f.json('POST', root + '/work', input),
    ])
    assert.equal(item.operationId, again.operationId)
    const history = await f.json('GET', root + '/messages'),
      source = history.messages.find((m) => m.role === 'user' && m.executionId === item.executionId)
    assert.ok(source)
    const cards = await f.json(
      'GET',
      root + '/task-cards?from=' + source.cursor + '&through=' + source.cursor,
    )
    assert.deepEqual(
      cards.items.map((v) => [v.id, v.messageId, v.state]),
      [[item.taskId, source.id, 'waiting-approval']],
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: 'zh-CN',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const first = await context.newPage(),
      second = await context.newPage()
    for (const page of [first, second]) {
      page.setDefaultTimeout(12000)
      await page.goto(f.base + '/#conversation=' + chat)
    }
    const pane = first.locator('[data-approval-key="' + item.approvalId + '"]')
    await pane.getByText('参数预览（已截断）', { exact: false }).waitFor()
    assert.equal(await pane.locator('details').getAttribute('open'), null)
    await pane.getByText('完整参数', { exact: true }).click()
    assert.deepEqual(JSON.parse(await pane.locator('details pre').innerText()), parameters)
    await pane.getByText('SHA-256 ' + item.digest, { exact: true }).waitFor()
    const path = '/api/approvals/' + item.approvalId + '/decisions'
    const rejected = await f.api('POST', path, { decision: 'approved', digest: '0'.repeat(64) })
    assert.equal(rejected.status, 409)
    assert.equal((await f.json('GET', '/api/approvals/' + item.approvalId)).approval, 'pending')
    const decided = first.waitForRequest(
      (req) => req.method() === 'POST' && req.url() === f.base + path,
    )
    await pane.getByRole('button', { name: '允许一次', exact: true }).click()
    const decision = (await decided).postDataJSON()
    assert.deepEqual(decision, { decision: 'approved', digest: item.digest })
    const remote = second.locator('[data-work-operation="' + item.operationId + '"]')
    await remote.locator('summary').click()
    await remote.getByText(/approved/).waitFor()
    await second.reload()
    const card = second.locator('[data-object-id="' + item.taskId + '"]')
    await card.getByRole('button').waitFor()
    assert.equal(await card.count(), 1)
    assert.equal((await f.json('GET', root + '/work')).work.length, 1)
    if (process.env.TELOA_UI_EVIDENCE) {
      for (const [name, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await second.setViewportSize({ width, height })
        await card.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-conversation-task-card-' + name + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await card.getByRole('button').click()
    await second.waitForURL(
      (url) => url.hash.startsWith('#tasks?') && url.hash.includes(item.taskId),
    )
    await second.getByRole('heading', { name: '复核合成报告', exact: true }).waitFor()
  },
)

test(
  'card pages cover every distinct assignment for the original messages and exclude a different conversation',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      employee = await f.staff('合成分页团队')
    const { id } = await f.open(employee)
    const { reply: source } = await f.send(id, '核对多项委托')
    const route = '/conversations/' + id,
      add = route + '/messages/' + source.id + '/tasks'
    const expected = new Set()
    for (let i = 0; i < 65; i++) {
      const receipt = await f.json('POST', add, {
        requestId: randomUUID(),
        title: 'Synthetic task ' + i,
        goal: 'Check the selected note',
        criteria: 'Return a short note',
      })
      expected.add(receipt.taskId)
    }
    const path = route + '/task-cards?from=' + source.cursor + '&through=' + source.cursor
    const first = await f.json('GET', path),
      second = await f.json('GET', path + '&after=' + first.next)
    assert.equal(first.items.length, 64)
    assert.equal(first.next, first.items.at(-1).id + '.' + source.id)
    assert.equal(second.items.length, 1)
    assert.equal(second.next, null)
    assert.deepEqual(new Set([...first.items, ...second.items].map((card) => card.id)), expected)
    const other = (await f.json('POST', '/conversations')).id
    assert.deepEqual(
      (
        await f.json(
          'GET',
          '/conversations/' + other + '/task-cards?from=1&through=' + source.cursor,
        )
      ).items,
      [],
    )
  },
)
