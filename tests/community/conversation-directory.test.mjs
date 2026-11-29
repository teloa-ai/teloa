import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

const path = '/api/work/conversations'

test('a renewed event subscription preserves a bookmarked conversation search and its original result', async (t) => {
  const f = await pairedEnvironments(t, () => 'Sample folder reconciliation note')
  const item = await f.json('POST', '/conversations', {})
  const message = await send(f, item.id, 'Find the sample folder')
  await f.personal.stop()
  await f.container.stop()
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await launchLoopbackFirefox()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  const login = await page.request.post(f.base + '/api/session/login', {
    data: { password: 'synthetic owner' },
  })
  assert.ok(login.ok())
  const streams = new Set()
  page.on('response', (reply) => {
    const url = new URL(reply.url())
    if (url.pathname === '/workbench/events' && reply.ok())
      streams.add(url.searchParams.get('subscription'))
  })
  const subscribed = page.waitForResponse(
    (reply) =>
      reply.url() === f.base + '/workbench/subscriptions' &&
      reply.request().method() === 'POST' &&
      reply.request().postDataJSON().conversations.includes(f.conversation.id),
  )
  const term = 'reconciliation'
  const hash = '#conversations?query=' + term
  await openWorkbenchPage(page, f.base + '/' + hash, 'signed-in')
  const subscription = await (await subscribed).json()
  await until(() => streams.has(subscription.subscriptionId), Boolean, 'the original event stream')
  const row = page.locator('[data-session-id="' + item.id + '"]')
  await row.getByText(/Sample folder reconciliation note/).waitFor()
  assert.equal(new URL(page.url()).hash, hash)
  const resume = f.holdNextResponse('POST', '/conversations/assistant')
  try {
    const closed = await page.request.delete(
      f.base + '/workbench/subscriptions/' + subscription.subscriptionId,
    )
    assert.deepEqual(await closed.json(), { released: true })
    assert.equal(await resume.received, 200)
    const history = page.waitForResponse(
      (r) => new URL(r.url()).pathname === f.root + '/messages' && r.ok(),
    )
    resume.release()
    await history
    assert.equal(new URL(page.url()).hash, hash)
  } finally {
    resume.release()
  }
  await page.reload({ waitUntil: 'domcontentloaded' })
  const search = page.getByRole('textbox', { name: '搜索对话目录' })
  await row.getByText(/Sample folder reconciliation note/).waitFor()
  assert.equal(await search.inputValue(), term)
  await row.locator(':scope > button').press('Enter')
  await page.waitForURL((url) => url.hash === '#conversation=' + item.id + '&message=' + message.id)
  await page.locator('[data-message-id="' + message.id + '"]').waitFor()
  assert.equal(f.turns.length, 1, 'restoring the search did not run the Agent again')
})

async function send(f, target, text) {
  const root = '/conversations/' + target + '/messages'
  const { executionId } = await f.json('POST', root, { requestId: randomUUID(), text })
  const history = await until(
    () => f.json('GET', root),
    (page) => page.messages.some((m) => m.role === 'assistant' && m.executionId === executionId),
    'confirmed reply',
  )
  return history.messages.find((m) => m.role === 'assistant' && m.executionId === executionId)
}
test(
  'offline searches only return the owner’s synchronized dialogues and the exact matching message',
  { timeout: 90000 },
  async (t) => {
    const f = await pairedEnvironments(t, () => '独立回执 · amber_% · 已核对')
    const create = { requestId: randomUUID() }
    const [first, retried] = await Promise.all([
      f.json('POST', '/conversations', create),
      f.json('POST', '/conversations', create),
    ])
    assert.deepEqual(first, retried)
    await send(f, first.id, '排班安排')
    await send(f, f.conversation.id, '本周待办')
    await f.personal.stop()
    await f.container.stop()
    const privateId = randomUUID()
    await f.ctx.database.pool.query(
      `INSERT INTO conversations(id,owner_id,workspace_id,is_side)
    SELECT $1,owner_id,workspace_id,true FROM conversations WHERE id=$2`,
      [privateId, first.id],
    )
    await f.ctx.database.pool.query(
      "INSERT INTO conversation_messages(id,conversation_id,role,body) VALUES($1,$2,'assistant',$3)",
      [randomUUID(), privateId, 'amber_% private side'],
    )
    const search = path + '?query=' + encodeURIComponent('AMBER_%') + '&limit=1'
    const page = await f.json('GET', search)
    assert.equal(page.total, 2)
    assert.equal(page.items.length, 1)
    const tail = await f.json('GET', search + '&cursor=' + encodeURIComponent(page.next))
    assert.equal(tail.next, null)
    assert.deepEqual(
      new Set([page.items[0].id, tail.items[0].id]),
      new Set([first.id, f.conversation.id]),
    )
    for (const item of [page.items[0], tail.items[0]]) {
      assert.equal(item.match.snippet, '独立回执 · amber_% · 已核对')
      const messages = (await f.json('GET', '/conversations/' + item.id + '/messages')).messages
      assert.equal(messages.find((m) => m.id === item.match.messageId)?.body, item.match.snippet)
    }
    assert.deepEqual((await f.json('GET', path + '?query=amberX')).items, [])
    assert.equal(
      (await f.api('GET', path + '?query=other&cursor=' + encodeURIComponent(page.next))).status,
      400,
    )
    assert.equal((await f.api('GET', path + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?query=%00')).status, 400)
    assert.deepEqual(
      (await f.json('GET', '/conversations')).conversations.map((c) => c.id).sort(),
      [first.id, f.conversation.id].sort(),
    )
    assert.deepEqual(await f.json('POST', '/conversations', create), first)
    const events = await f.ctx.database.pool.query(
      "SELECT count(*)::int AS n FROM workbench_changes WHERE change->>'kind'='conversationDirectoryChanged'",
    )
    assert.equal(events.rows[0].n, 1)
  },
)

test(
  'Firefox finds a confirmed reply offline, restores its deep link and recovers one creation after a lost acknowledgement',
  { timeout: 110000 },
  async (t) => {
    const f = await pairedEnvironments(t, () => '保存后的目录验收片段·六月')
    const item = await f.json('POST', '/conversations', {})
    const messages = await send(f, item.id, '六月工作安排')
    const target = messages.id
    await f.personal.stop()
    await f.container.stop()
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: 'zh-CN',
      colorScheme: 'light',
      reducedMotion: 'reduce',
    })
    await context.addInitScript(() =>
      Object.defineProperty(navigator, 'platform', { value: 'Win32' }),
    )
    await context.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    let releasePrimary
    const loadingPrimary = new Promise((resolve) => {
      releasePrimary = resolve
    })
    await page.route('**/conversations/assistant', async (route) => {
      await loadingPrimary
      return route.continue()
    })
    await openWorkbenchPage(page, f.base + '/#conversation=' + f.conversation.id, 'signed-in')
    const directory = page.locator('[data-teloa-pane=directory]'),
      search = directory.getByRole('textbox', { name: '搜索对话目录' }),
      result = directory.locator('[data-session-id="' + item.id + '"]')
    await directory.waitFor()
    page.setDefaultTimeout(12000)
    await page.keyboard.press('Control+Alt+KeyK')
    releasePrimary()
    await until(
      () => search.evaluate((el) => el.ownerDocument.activeElement === el),
      Boolean,
      'search shortcut focuses directory',
    )
    let recovering = false
    const requested = Promise.withResolvers(),
      deliver = Promise.withResolvers()
    await page.route('**/api/work/conversations?*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('query') !== '目录验收')
        return route.continue()
      if (!recovering)
        return route.fulfill({ status: 503, json: { error: 'temporary_directory_failure' } })
      requested.resolve()
      await deliver.promise
      return route.continue()
    })
    const retry = directory.getByRole('button', { name: '重试', exact: true })
    try {
      await search.fill('目录验收')
      await directory.getByRole('alert').waitFor()
      assert.equal(await search.inputValue(), '目录验收')
      recovering = true
      await retry.press('Enter')
      await requested.promise
      assert.ok(await retry.isVisible(), 'keep the recovery control until results arrive')
      assert.equal(await retry.evaluate((el) => el === el.ownerDocument.activeElement), true)
    } finally {
      deliver.resolve()
    }
    await result.getByText(/保存后的目录验收片段/).waitFor()
    await result.locator(':scope > button').click()
    await page.waitForURL((url) => url.hash === '#conversation=' + item.id + '&message=' + target)
    const hit = page.locator('[data-message-id="' + target + '"]')
    await until(
      () => hit.evaluate((el) => el === el.ownerDocument.activeElement),
      Boolean,
      'focus on the matching message',
    )
    assert.equal(await search.inputValue(), '目录验收')
    await search.focus()
    await result.locator(':scope > button').click()
    await until(
      () => hit.evaluate((el) => el === el.ownerDocument.activeElement),
      Boolean,
      'reselect the same matched platform message',
    )
    const reloadOriginal = async () => {
      const [history] = await Promise.all([
        page.waitForResponse(
          (reply) => new URL(reply.url()).pathname === '/conversations/' + item.id + '/messages',
          { timeout: 30000 },
        ),
        page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }),
      ])
      assert.equal(history.status(), 200)
      assert.ok((await history.json()).messages.some((message) => message.id === target))
    }
    await reloadOriginal()
    await until(
      () => hit.evaluate((el) => el === el.ownerDocument.activeElement),
      Boolean,
      'reloaded platform message link',
    )
    await search.fill('目录验收')
    await result.getByText(/保存后的目录验收片段/).waitFor()
    if (process.env.TELOA_UI_EVIDENCE)
      await directory.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-conversation-directory.png'),
        animations: 'disabled',
      })
    const initial = (await f.json('GET', '/conversations')).conversations.length
    let accepted,
      lost = true
    await page.route('**/conversations', async (route) => {
      if (lost && route.request().method() === 'POST') {
        lost = false
        const res = await route.fetch()
        assert.ok(res.ok())
        accepted = await res.json()
        return route.abort('connectionreset')
      }
      return route.continue()
    })
    await page.keyboard.press('Control+Alt+KeyN')
    await page.getByRole('alert').waitFor()
    await reloadOriginal()
    await search.waitFor()
    await page.keyboard.press('Control+Alt+KeyN')
    await page.waitForURL((url) => url.hash === '#conversation=' + accepted.id)
    assert.equal((await f.json('GET', '/conversations')).conversations.length, initial + 1)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(f.base + '/#home')
    await page.locator('[data-composer-input]').waitFor()
    await page.keyboard.press('Control+Alt+KeyK')
    await until(() => search.isVisible(), Boolean, 'narrow screen opens the directory')
    await until(
      () => search.evaluate((el) => el === el.ownerDocument.activeElement),
      Boolean,
      'mobile directory focus',
    )
    await search.fill('目录验收')
    await result.getByText(/保存后的目录验收片段/).waitFor()
    if (process.env.TELOA_UI_EVIDENCE)
      await directory.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-conversation-directory-narrow.png'),
        animations: 'disabled',
      })
    await result.locator(':scope > button').click()
    await hit.waitFor()
    assert.equal(await directory.isVisible(), false)
    await page.keyboard.press('Control+Alt+KeyK')
    const types = directory.getByRole('group', { name: '会话目录' })
    const tabs = types.getByRole('button')
    await tabs.nth(0).focus()
    assert.deepEqual(await tabs.allTextContents(), ['对话', '员工', '群'])
    await page.keyboard.press('ArrowRight')
    assert.equal(await tabs.nth(1).getAttribute('aria-pressed'), 'true')
    assert.ok(await tabs.nth(1).evaluate((button) => button === button.ownerDocument.activeElement))
    await page.keyboard.press('End')
    const groupTypes = page.locator('[data-directory-types="group"]')
    await groupTypes.getByRole('button').nth(2).waitFor()
    assert.deepEqual(await groupTypes.getByRole('button').allTextContents(), ['对话', '员工', '群'])
    assert.ok(
      await groupTypes
        .getByRole('button')
        .nth(2)
        .evaluate((button) => button === button.ownerDocument.activeElement),
    )
    const primaryReply = Promise.withResolvers()
    await page.route('**/conversations/assistant', async (route) => {
      await primaryReply.promise
      await route.continue()
    })
    try {
      await Promise.all([
        page.waitForRequest('**/conversations/assistant'),
        page.keyboard.press('Home'),
      ])
      await tabs.nth(0).waitFor()
      assert.equal(await tabs.nth(0).getAttribute('aria-pressed'), 'true')
      assert.ok(
        await tabs.nth(0).evaluate((button) => button === button.ownerDocument.activeElement),
      )
      assert.equal(new URL(page.url()).hash, '#conversation=' + item.id)
      await page.keyboard.press('ArrowLeft')
      await groupTypes.getByRole('button', { name: '群', exact: true }).waitFor()
      await page.keyboard.press('ArrowLeft')
      const employees = types.getByRole('button', { name: '员工', exact: true })
      await until(
        () => employees.evaluate((button) => button === button.ownerDocument.activeElement),
        Boolean,
        'return from groups to the employee directory on the original conversation',
      )
      assert.equal(await employees.getAttribute('aria-pressed'), 'true')
      assert.equal(new URL(page.url()).hash, '#conversation=' + item.id)
    } finally {
      primaryReply.resolve()
    }

    const filters = directory.getByRole('button', { name: '筛选与管理对话', exact: true })
    await filters.click()
    const settings = directory.getByRole('dialog', { name: '筛选与管理对话' })
    const archived = settings.getByRole('radio', { name: '已归档' })
    const readArchive = (response) => {
      const url = new URL(response.url())
      return (
        url.pathname === path &&
        url.searchParams.get('kind') === 'employee' &&
        url.searchParams.get('state') === 'archived' &&
        response.ok()
      )
    }
    await Promise.all([page.waitForResponse(readArchive), archived.check()])
    await Promise.all([
      page.waitForResponse(readArchive),
      settings.getByRole('button', { name: '刷新工作会话' }).click(),
    ])
    assert.ok(await archived.isChecked())
    await settings.getByRole('button', { name: '关闭会话目录' }).click()
    await directory.waitFor({ state: 'hidden' })
    const reopen = page.getByRole('button', { name: '会话目录', exact: true })
    await until(
      () => reopen.evaluate((button) => button === button.ownerDocument.activeElement),
      Boolean,
      'closing the directory returns focus to its visible toggle',
    )
    await page.keyboard.press('Enter')
    await filters.click()
    assert.ok(await archived.isChecked())
    assert.equal(new URL(page.url()).hash, '#conversation=' + item.id)
  },
)

test(
  'switching conversations releases stalled history and work reads and shows the selected reply',
  { timeout: 90000 },
  async (t) => {
    const f = await pairedEnvironments(t, () => 'Confirmed sample reply')
    const other = await f.json('POST', '/conversations', {})
    const firstReply = await send(f, f.conversation.id, 'Read the original conversation')
    const reply = await send(f, other.id, 'Read the second conversation')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const history = f.holdSuccessfulResponses('GET', f.root + '/messages?after=0')
    const work = f.holdSuccessfulResponses('GET', f.root + '/work')
    try {
      await openWorkbenchPage(page, f.base + '/#conversation=' + f.conversation.id, 'signed-in')
      assert.deepEqual(await Promise.all([history.received, work.received]), [200, 200])
      // Follow a bookmark within the same document, keeping both original responses stalled.
      await page.evaluate((id) => {
        globalThis.location.hash = 'conversation=' + id
      }, other.id)
      await until(
        () => history.wasCancelled() && work.wasCancelled(),
        Boolean,
        'old conversation reads closed by the browser',
        6000,
      )
      await page.locator('[data-message-id="' + reply.id + '"]').waitFor()
      assert.equal(await page.locator('[data-message-id="' + firstReply.id + '"]').count(), 0)
    } finally {
      history.release()
      work.release()
    }
    await page.evaluate((id) => {
      globalThis.location.hash = 'conversation=' + id
    }, f.conversation.id)
    await page.locator('[data-message-id="' + firstReply.id + '"]').waitFor()
    assert.equal(await page.locator('[data-message-id="' + reply.id + '"]').count(), 0)
    assert.equal(f.turns.length, 2)
  },
)
