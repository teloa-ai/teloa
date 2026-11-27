import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test('the attention drawer only takes decisions for the selected approval and reopens a settled request read-only', async (t) => {
  const f = await protocolFixture(t)
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const grant = await f.json('POST', '/api/tool-grants', {
    environmentId: f.pairing.binding.environmentId,
    tool: 'inventory',
    action: 'review',
    target: 'sample-report',
    account: 'owner',
  })
  async function submit(title) {
    const chat = await f.json('POST', '/conversations')
    return f.json('POST', '/conversations/' + chat.id + '/work', {
      requestId: randomUUID(),
      grantId: grant.id,
      title,
      parameters: { title },
    })
  }
  const pending = await submit('Check the first inventory note'),
    other = await submit('Check the second inventory note')
  await f.json('POST', '/api/approvals/' + other.approvalId + '/decisions', {
    decision: 'rejected',
    digest: other.digest,
  })
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
  const login = await page.request.post(f.base + '/api/session/login', {
    data: { password: 'synthetic owner' },
  })
  assert.ok(login.ok())
  const decisions = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/decisions'))
      decisions.push(request.url())
  })
  const path = f.base + '/api/approvals/' + pending.approvalId
  await page.route(path, (route) => route.fulfill({ json: other }))
  await openWorkbenchPage(page, f.base + '/#attention?item=' + pending.approvalId, 'signed-in')
  const notice = page.getByRole('dialog')
  const wrong = notice.locator('[data-approval-key="' + other.approvalId + '"]')
  await Promise.race([notice.getByRole('alert').waitFor(), wrong.waitFor()])
  assert.equal(await wrong.count(), 0, 'the other request must never become actionable here')
  assert.equal(await notice.getByText('完整参数', { exact: true }).count(), 0)
  await page.unroute(path)
  await notice.getByRole('button', { name: '重试', exact: true }).press('Enter')
  const original = notice.locator('[data-approval-key="' + pending.approvalId + '"]')
  await original.getByRole('button', { name: '允许一次', exact: true }).waitFor()
  assert.deepEqual(JSON.parse(await original.locator('pre').innerText()), pending.parameters)
  await page.goto(f.base + '/#attention?item=' + other.approvalId, {
    waitUntil: 'domcontentloaded',
  })
  await notice.getByText('已拒绝', { exact: true }).waitFor()
  await notice.getByText('完整参数', { exact: true }).press('Enter')
  assert.deepEqual(JSON.parse(await notice.locator('pre').innerText()), other.parameters)
  await notice.getByText('SHA-256 ' + other.digest, { exact: true }).waitFor()
  assert.equal(await notice.getByRole('button', { name: '允许一次', exact: true }).count(), 0)
  assert.deepEqual(decisions, [])
  assert.equal((await f.json('GET', '/api/approvals/' + pending.approvalId)).approval, 'pending')
})
