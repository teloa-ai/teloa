import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { clickAcrossTaskLayouts } from './pointer-fixture.mjs'

test('a conversation without an event stream reconciles a decision made on another device', async (t) => {
  const f = await employeeDialogueFixture(t)
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const { id } = await f.json('POST', '/conversations')
  const grant = await f.json('POST', '/api/tool-grants', {
    environmentId: f.pairing.binding.environmentId,
    tool: 'inventory',
    action: 'review',
    target: 'sample',
    account: 'owner',
  })
  const root = '/conversations/' + id
  const item = await f.json('POST', root + '/work', {
    requestId: randomUUID(),
    grantId: grant.id,
    title: '核对样品',
    parameters: { count: 1 },
  })
  const browser = await launchLoopbackFirefox()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  await page.addInitScript(() => {
    globalThis.EventSource = undefined
    globalThis.attentionReads = 0
    const fetch = globalThis.fetch
    globalThis.fetch = (...args) => {
      if (new URL(args[0], globalThis.location.href).pathname === '/workbench/attention/count')
        globalThis.attentionReads++
      return fetch(...args)
    }
  })
  const fullInboxReads = []
  const decisions = []
  let workReads = 0
  const path = '/api/approvals/' + item.approvalId + '/decisions'
  page.on('request', (r) => {
    if (r.url() === f.base + root + '/work') workReads++
    if (r.url() === f.base + '/workbench/attention') fullInboxReads.push(r.method())
    if (r.url() === f.base + path) decisions.push(r.method())
  })
  assert.ok(
    (
      await page.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  await page.goto(f.base + '/#conversation=' + id, { waitUntil: 'domcontentloaded' })
  const panel = page.locator('[data-approval-key="' + item.approvalId + '"]')
  await panel.getByRole('button', { name: '允许一次', exact: true }).waitFor()
  const [, receipt] = await Promise.all([
    page.waitForResponse(
      async (response) => {
        if (!response.ok() || response.url() !== f.base + root + '/work') return false
        const { work } = await response.json()
        return work.some((w) => w.approvalId === item.approvalId && w.approval === 'rejected')
      },
      { timeout: 15000 },
    ),
    f.json('POST', path, { decision: 'rejected', digest: item.digest }),
  ])
  assert.equal(receipt.approval, 'rejected')
  await panel
    .getByRole('button', { name: '允许一次', exact: true })
    .waitFor({ state: 'detached', timeout: 15000 })
  const { work } = await f.json('GET', root + '/work')
  assert.deepEqual(
    work.map((w) => [w.approvalId, w.approval]),
    [[item.approvalId, 'rejected']],
  )
  const held = f.holdSuccessfulResponses('GET', root + '/work')
  const context = f.holdSuccessfulResponses('GET', root + '/context')
  try {
    const foreground = () =>
      page.evaluate(() =>
        globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange')),
      )
    await foreground()
    await until(
      () => [held.count(), context.count()],
      (counts) => counts.every((count) => count > 0),
      'the slow conversation work and environment reads',
      15000,
    )
    const before = workReads
    const countRead = () =>
      page.waitForResponse((r) => r.url() === f.base + '/workbench/attention/count' && r.ok())
    await Promise.all([countRead(), foreground()])
    await countRead()
    assert.equal(held.count(), 1)
    assert.equal(context.count(), 1)
    assert.equal(context.wasCancelled(), false)
    assert.equal(workReads, before)
    const nextContext = page.waitForRequest((r) => r.url() === f.base + root + '/context')
    context.release()
    const checked = await (await nextContext).response()
    assert.equal(checked?.status(), 200)
  } finally {
    held.release()
    context.release()
  }
  assert.deepEqual(decisions, [])
  assert.deepEqual(fullInboxReads, [])
  const countPath = '/workbench/attention/count'
  const initialCount = await f.json('GET', countPath)
  const slowCount = f.holdSuccessfulResponses('GET', countPath)
  try {
    await page.evaluate(() => globalThis.document.dispatchEvent(new Event('visibilitychange')))
    await t.waitFor(() => assert.equal(slowCount.count(), 1), { timeout: 12000 })
    const extraReads = await page.evaluate(() => {
      const before = globalThis.attentionReads
      for (let i = 0; i < 3; i++) globalThis.document.dispatchEvent(new Event('visibilitychange'))
      return globalThis.attentionReads - before
    })
    assert.equal(extraReads, 0, 'only one count request can occupy a connection')
    await f.json('POST', root + '/work', {
      requestId: randomUUID(),
      grantId: grant.id,
      title: '另一项待核对工作',
      parameters: { count: 2 },
    })
    const { pending } = await f.json('GET', '/workbench/attention')
    assert.equal(pending, initialCount.pending + 1)
    const updated = page.waitForResponse(
      async (response) =>
        response.url() === f.base + countPath &&
        response.ok() &&
        (await response.json()).pending === pending,
    )
    slowCount.release()
    await updated
    await page
      .locator('[data-workbench-navigation]')
      .getByText(String(pending), { exact: true })
      .waitFor()
  } finally {
    slowCount.release()
  }
})

test(
  'the assistant work dock reads all confirmed tasks, retries a missing page and follows the selected conversation',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t)
    const first = (await f.json('POST', '/conversations')).id
    const other = (await f.json('POST', '/conversations')).id
    const empty = (await f.json('POST', '/conversations')).id
    const grant = await f.json('POST', '/api/tool-grants', {
      environmentId: f.pairing.binding.environmentId,
      tool: 'local-fixture',
      action: 'review',
      target: 'test-report',
      account: 'owner',
    })
    const add = (id, title) =>
      f.json('POST', '/conversations/' + id + '/work', {
        grantId: grant.id,
        requestId: randomUUID(),
        title,
        parameters: { summary: title },
      })
    const expected = new Set()
    const titles = Array.from({ length: 65 }, (_, i) => '清点样品 ' + (i + 1))
    for (let start = 0; start < titles.length; start += 8) {
      const receipts = await Promise.all(
        titles.slice(start, start + 8).map((title) => add(first, title)),
      )
      for (const receipt of receipts) expected.add(receipt.taskId)
    }
    assert.equal(expected.size, titles.length)
    const separate = await add(other, '单独清点另一份样品')
    const all = '/conversations/' + first + '/task-cards?scope=conversation'
    assert.equal((await f.api('GET', all, undefined, '')).status, 401)
    assert.equal((await f.api('GET', all + '&asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', all + '&from=1')).status, 400)
    assert.equal((await f.api('GET', all + '&after=invalid')).status, 400)

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    let failSecondPage = true
    let readsOfSecondPage = 0
    let emptyReads = 0
    const writes = []
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/conversations/' + empty + '/task-cards') emptyReads++
      if (req.method() === 'POST' && /\/(work|tasks|decisions)$/.test(new URL(req.url()).pathname))
        writes.push(req.method())
    })
    await page.route('**/conversations/' + first + '/task-cards?*', async (route) => {
      if (new URL(route.request().url()).searchParams.has('after')) {
        readsOfSecondPage++
        if (failSecondPage)
          return route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
      }
      return route.continue()
    })
    const open = (id) =>
      page.goto(f.base + '/#conversation=' + id, { waitUntil: 'domcontentloaded' })
    await open(first)
    const dock = page.getByRole('region', { name: '本会话交办', exact: true })
    await dock.getByRole('alert').waitFor()
    assert.ok(readsOfSecondPage > 0)
    assert.equal(await dock.locator('[data-task-id]').count(), 0)
    const firstPage = await f.json('GET', all)
    const checking = f.holdSuccessfulResponses('GET', all + '&after=' + firstPage.next)
    failSecondPage = false
    try {
      await page.evaluate(() => globalThis.document.dispatchEvent(new Event('visibilitychange')))
      await t.waitFor(() => assert.ok(checking.count() > 0, 'the same card page is being read'), {
        timeout: 12000,
      })
      assert.equal(
        await dock.count(),
        1,
        'refreshing the same conversation must keep one work dock',
      )
      const retry = dock.getByRole('button', { name: '重试', exact: true })
      assert.ok(await retry.isVisible(), 'the last read failed and recovery is still pending')
      await retry.click()
    } finally {
      checking.release()
    }
    await dock.getByText('本会话交办了 65 项工作', { exact: true }).waitFor()
    assert.equal(await dock.count(), 1)
    assert.equal(await dock.locator('[data-task-id]').count(), 0)
    await dock.getByRole('button', { name: '展开', exact: true }).press('Enter')
    assert.equal(await dock.locator('[data-task-id]').count(), 2)
    assert.equal(await dock.getByRole('button', { name: '停止剩余工作' }).count(), 0)
    const refreshed = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return (
        url.pathname === '/conversations/' + first + '/task-cards' &&
        url.searchParams.has('after') &&
        response.ok()
      )
    })
    await dock.locator('button[data-teloa-toolbar-icon]').first().click()
    await refreshed
    if (process.env.TELOA_UI_EVIDENCE) {
      for (const [view, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await dock.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-conversation-work-dock-' + view + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await dock.getByRole('button', { name: '还有 63 条' }).click()
    const links = dock.locator('[data-task-id]')
    assert.deepEqual(
      new Set(await links.evaluateAll((nodes) => nodes.map((node) => node.dataset.taskId))),
      expected,
    )
    const selected = await links.last().getAttribute('data-task-id')
    await links.last().press('Enter')
    await page.waitForURL((url) => url.hash.startsWith('#tasks?') && url.hash.includes(selected))
    await page.getByRole('heading', { name: /^清点样品 / }).waitFor()

    await open(other)
    await dock.getByText('本会话交办了 1 项工作', { exact: true }).waitFor()
    await clickAcrossTaskLayouts(page, dock.getByRole('button', { name: '展开', exact: true }))
    await links.first().waitFor()
    assert.deepEqual(await links.evaluateAll((nodes) => nodes.map((node) => node.dataset.taskId)), [
      separate.taskId,
    ])
    await open(first)
    await dock.getByText('本会话交办了 65 项工作', { exact: true }).waitFor()
    assert.equal(
      await dock.getByRole('button', { name: '展开', exact: true }).getAttribute('aria-expanded'),
      'false',
    )
    const emptyHistory = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/conversations/' + empty + '/messages',
    )
    await open(empty)
    await emptyHistory
    await page.locator('[data-composer-input]').waitFor()
    await dock.waitFor({ state: 'detached' })
    assert.equal(emptyReads, 0)
    assert.deepEqual(writes, [])
  },
)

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
    assert.equal(cards.items[0].employeeName, null)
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
      const [initial] = await Promise.all([
        page.waitForResponse(
          (r) => r.url() === f.base + root + '/work' && r.request().method() === 'GET',
          { timeout: 30000 },
        ),
        page.goto(f.base + '/#conversation=' + chat, { waitUntil: 'domcontentloaded' }),
      ])
      assert.equal(initial.status(), 200)
      const { work } = await initial.json()
      assert.deepEqual(
        work.map(({ approvalId, approval, digest }) => ({ approvalId, approval, digest })),
        [{ approvalId: item.approvalId, approval: 'pending', digest: item.digest }],
      )
    }
    const pane = first.locator('[data-approval-key="' + item.approvalId + '"]')
    await pane.getByText('参数预览（已截断）', { exact: false }).waitFor()
    assert.equal(await pane.locator('details').getAttribute('open'), null)
    await pane.getByText('完整参数', { exact: true }).click()
    assert.deepEqual(JSON.parse(await pane.locator('details pre').innerText()), parameters)
    await pane.getByText('SHA-256 ' + item.digest, { exact: true }).waitFor()
    const remote = second.locator('[data-work-operation="' + item.operationId + '"]')
    await remote.locator(':scope > summary').click()
    await remote.getByText('待审批', { exact: true }).waitFor()
    await remote.getByText('尚未发出执行许可', { exact: true }).waitFor()
    const path = '/api/approvals/' + item.approvalId + '/decisions'
    const rejected = await f.api('POST', path, { decision: 'approved', digest: '0'.repeat(64) })
    assert.equal(rejected.status, 409)
    assert.equal((await f.json('GET', '/api/approvals/' + item.approvalId)).approval, 'pending')
    const pendingWork = await f.json('GET', root + '/work')
    assert.deepEqual(
      pendingWork.work.map(({ approvalId, approval, digest }) => ({
        approvalId,
        approval,
        digest,
      })),
      [{ approvalId: item.approvalId, approval: 'pending', digest: item.digest }],
    )
    const held = Promise.withResolvers(),
      release = Promise.withResolvers()
    await second.route(
      f.base + root + '/work',
      async (route) => {
        held.resolve()
        await release.promise
        await route.fulfill({
          json: pendingWork,
          headers: { 'x-test-revision': 'earlier' },
        })
      },
      { times: 1 },
    )
    let otherWork
    try {
      const otherChat = await f.json('POST', '/conversations')
      otherWork = await f.json('POST', '/conversations/' + otherChat.id + '/work', {
        ...input,
        requestId: randomUUID(),
        title: '核对另一项工作',
        parameters: { reference: 'Only in the other conversation.' },
      })
      await held.promise
      const decided = first.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url() === f.base + path,
      )
      await pane.getByRole('button', { name: '允许一次', exact: true }).click()
      const receipt = await decided
      assert.equal(receipt.status(), 200)
      assert.deepEqual(receipt.request().postDataJSON(), {
        decision: 'approved',
        digest: item.digest,
      })
      const confirmed = await receipt.json()
      assert.deepEqual(
        [confirmed.approvalId, confirmed.approval, confirmed.digest],
        [item.approvalId, 'approved', item.digest],
      )
      await remote.getByText('已批准', { exact: true }).waitFor()
      await remote.getByText('尚未发出执行许可', { exact: true }).waitFor()
      assert.equal(await remote.getByText('已核验', { exact: true }).count(), 0)
      const earlier = second.waitForResponse(
        (r) => r.url() === f.base + root + '/work' && r.headers()['x-test-revision'] === 'earlier',
      )
      release.resolve()
      await (await earlier).finished()
      await second.evaluate(
        () =>
          new Promise((done) =>
            globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done)),
          ),
      )
      assert.equal(await remote.getByText('已批准', { exact: true }).count(), 1)
    } finally {
      release.resolve()
      await second.unrouteAll({ behavior: 'wait' })
    }
    const placement = f.holdSuccessfulResponses('GET', root + '/context')
    const premature = []
    let cardsAfterPlacement
    const observeCard = (request) => {
      if (request.url().startsWith(f.base + root + '/task-cards?')) premature.push(request.url())
    }
    second.on('request', observeCard)
    try {
      await second.reload({ waitUntil: 'domcontentloaded' })
      await second.locator('[data-message-id="' + source.id + '"] [data-message-body]').waitFor()
      await t.waitFor(() => assert.ok(placement.count() > 0))
      assert.deepEqual(
        premature,
        [],
        'the original message is available while the conversation scope is being read',
      )
      cardsAfterPlacement = second.waitForResponse(
        (response) =>
          response.ok() &&
          response.request().method() === 'GET' &&
          response.url() === f.base + root + '/task-cards?scope=conversation',
        { timeout: 30000 },
      )
    } finally {
      second.off('request', observeCard)
      placement.release()
    }
    const reloadedCards = await cardsAfterPlacement
    assert.ok(
      (await reloadedCards.json()).items.some(
        (entry) => entry.id === item.taskId && entry.messageId === source.id,
      ),
    )
    const card = second.locator('[data-object-id="' + item.taskId + '"]')
    await card.getByRole('button').waitFor()
    assert.equal(await card.count(), 1)
    assert.equal((await f.json('GET', root + '/work')).work.length, 1)
    const decisions = []
    second.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/decisions'))
        decisions.push(request.url())
    })
    await second.setViewportSize({ width: 390, height: 844 })
    await remote.locator(':scope > summary').press('Enter')
    await remote.getByText('已批准', { exact: true }).waitFor()
    await remote.getByText('完整参数', { exact: true }).press('Enter')
    assert.deepEqual(JSON.parse(await remote.locator('pre').innerText()), parameters)
    await remote.getByText('SHA-256 ' + item.digest, { exact: true }).waitFor()
    assert.equal(await remote.getByRole('button', { name: '允许一次' }).count(), 0)
    const bounds = await remote.locator('pre').boundingBox()
    assert.ok(bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= 391)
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
    const row = second.locator('[data-execution-id="' + item.executionId + '"]')
    const detail = second.locator('[data-execution-detail="' + item.executionId + '"]')
    const originalPath = f.base + '/api/approvals/' + item.approvalId
    let approvalReads = 0
    const sendWrongApproval = async (route) => {
      if (++approvalReads === 1) {
        // A refresh can discard the first read before the workbench examines its payload.
        const refreshed = second.waitForRequest(
          (request) => request.url() === originalPath && request !== route.request(),
        )
        await second.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await refreshed
      }
      await route.fulfill({ json: otherWork })
    }
    await second.route(originalPath, sendWrongApproval)
    await row.press('Enter')
    await detail.getByRole('alert').waitFor()
    assert.equal(await detail.getByText(otherWork.title, { exact: true }).count(), 0)
    assert.equal(await detail.getByText('完整参数', { exact: true }).count(), 0)
    await second.unroute(originalPath, sendWrongApproval)
    const recoveredApproval = second.waitForResponse(
      (response) => response.ok() && response.url() === originalPath,
    )
    await detail.getByRole('button', { name: '重试', exact: true }).press('Enter')
    assert.equal((await (await recoveredApproval).json()).approvalId, item.approvalId)
    await detail.getByText('完整参数', { exact: true }).press('Enter')
    assert.deepEqual(JSON.parse(await detail.locator('pre').innerText()), parameters)
    await detail.getByText('SHA-256 ' + item.digest, { exact: true }).waitFor()
    await second.route(f.base + root + '/work', (route) =>
      route.fulfill({ json: { work: [otherWork] } }),
    )
    await second.goto(f.base + '/#conversation=' + chat, { waitUntil: 'domcontentloaded' })
    await second.getByText('未能确认请求结果。请先核对原对话。', { exact: true }).waitFor()
    assert.equal(await second.locator('[data-approval-key], [data-work-operation]').count(), 0)
    assert.deepEqual(decisions, [])
    assert.equal(
      (await f.json('GET', '/api/approvals/' + otherWork.approvalId)).approval,
      'pending',
    )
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
    const titles = Array.from({ length: 65 }, (_, index) =>
      index < 2 ? 'Shared synthetic title' : 'Synthetic task ' + index,
    )
    const expected = new Set()
    for (let start = 0; start < titles.length; start += 4) {
      const receipts = await Promise.all(
        titles.slice(start, start + 4).map((title) =>
          f.json('POST', add, {
            requestId: randomUUID(),
            title,
            goal: 'Check the selected note',
            criteria: 'Return a short note',
          }),
        ),
      )
      for (const receipt of receipts) expected.add(receipt.taskId)
    }
    const path = route + '/task-cards?from=' + source.cursor + '&through=' + source.cursor
    const first = await f.json('GET', path),
      second = await f.json('GET', path + '&after=' + first.next)
    assert.equal(first.items.length, 64)
    assert.equal(first.next, first.items.at(-1).id + '.' + source.id)
    assert.equal(second.items.length, 1)
    assert.equal(second.next, null)
    assert.ok(
      [...first.items, ...second.items].every(
        (card) => card.employeeName === employee.employee.name && card.messageId === source.id,
      ),
    )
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

    await employee.stop()
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    t.after(async () => {
      try {
        await page.unrouteAll({ behavior: 'wait' })
      } finally {
        await browser.close()
      }
    })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const list = route + '/task-cards'
    // Replay a prior receipt for the same object before the current one on the final page.
    const overlap = first.items.at(-1)
    const cardRequests = '**' + list + '?*'
    let retryRequested = false
    await page.exposeFunction('requestTaskCardRetry', () => {
      retryRequested = true
    })
    await page.route(cardRequests, (route) => {
      const after = new URL(route.request().url()).searchParams.has('after')
      if (after && !retryRequested)
        return route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
      const result = after ? second : first
      const items = after
        ? [overlap, ...result.items]
        : result.items.map((card) =>
            card.id === overlap.id ? { ...card, title: 'Superseded receipt' } : card,
          )
      return route.fulfill({ json: { ...result, items } })
    })
    const denied = page.waitForResponse(
      (res) => new URL(res.url()).pathname === list && res.status() === 503,
    )
    await page.goto(f.base + '/#conversation=' + id, { waitUntil: 'domcontentloaded' })
    await denied
    const row = page.locator('[data-message-id="' + source.id + '"]')
    await row.waitFor()
    const cards = page.getByRole('log').locator('[data-object-id]')
    const readError = page.locator('[data-employee-task-cards-error]')
    await readError.waitFor()
    assert.equal(await cards.count(), 0)
    const writes = []
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        /\/(tasks|work|messages)$/.test(new URL(request.url()).pathname)
      )
        writes.push(request.url())
    })
    // A background refresh cannot lift the fault before the user activates Retry.
    await page.evaluate(() => {
      globalThis.document.addEventListener(
        'click',
        (event) => {
          if (event.target.closest('[data-employee-task-cards-error] button'))
            void globalThis.requestTaskCardRetry()
        },
        true,
      )
    })
    const lastPage = page.waitForResponse((res) => {
      const url = new URL(res.url())
      return res.ok() && url.pathname === list && url.searchParams.has('after')
    })
    await readError.getByRole('button').press('Enter')
    const lastRead = await lastPage
    assert.equal(retryRequested, true)
    assert.deepEqual(
      (await lastRead.json()).items.map((card) => card.id),
      [overlap.id, second.items[0].id],
    )
    await cards.nth(64).waitFor({ state: 'attached' })
    assert.equal(
      await page
        .getByRole('log')
        .locator('[data-object-id="' + overlap.id + '"]')
        .count(),
      1,
    )
    assert.equal(await cards.count(), expected.size)
    assert.equal(await cards.getByText('Superseded receipt', { exact: true }).count(), 0)
    assert.equal(await cards.getByText('Shared synthetic title', { exact: true }).count(), 2)
    assert.deepEqual(
      new Set(await cards.evaluateAll((items) => items.map((item) => item.dataset.objectId))),
      expected,
    )
    await page.unrouteAll({ behavior: 'wait' })
    const sameNameIds = [...expected].slice(0, 2)
    for (const taskId of sameNameIds) {
      const entry = page.getByRole('log').locator('[data-object-id="' + taskId + '"]')
      await entry.getByRole('button', { name: /Shared synthetic title/ }).press('Enter')
      await page.waitForURL(
        (url) => new URLSearchParams(url.hash.split('?')[1]).get('item') === taskId,
      )
      await page.goBack()
      await entry.waitFor()
    }
    await readError.waitFor({ state: 'hidden' })
    assert.deepEqual(writes, [])
  },
)
