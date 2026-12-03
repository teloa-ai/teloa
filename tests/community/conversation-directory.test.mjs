import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { recordTeam } from './business-fixture.mjs'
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
    const originalLink = '#conversation=' + item.id + '&message=' + target
    await page.keyboard.press('Home')
    assert.equal(await tabs.nth(0).getAttribute('aria-pressed'), 'true')
    assert.ok(await tabs.nth(0).evaluate((button) => button === button.ownerDocument.activeElement))
    assert.equal(new URL(page.url()).hash, originalLink)
    assert.equal(await search.inputValue(), '目录验收')
    await page.keyboard.press('ArrowLeft')
    await groupTypes.getByRole('button', { name: '群', exact: true }).waitFor()
    await page.keyboard.press('ArrowLeft')
    const employees = types.getByRole('button', { name: '员工', exact: true })
    assert.ok(await employees.evaluate((button) => button === button.ownerDocument.activeElement))
    assert.equal(await employees.getAttribute('aria-pressed'), 'true')
    assert.equal(await search.inputValue(), '')
    assert.equal(new URL(page.url()).hash, originalLink)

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
    assert.equal(new URL(page.url()).hash, originalLink)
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

test(
  'desktop directory browsing preserves the open object and the filter owns the overlap with row actions',
  { timeout: 85000 },
  async (t) => {
    const f = await pairedEnvironments(
      t,
      () => '这次评审有两项待办：确认桌面布局，核对移动端的返回路径。',
    )
    await send(f, f.conversation.id, '帮我整理一下设计评审的待办。')
    const team = await recordTeam(f.json, '目录测试团队')
    const group = await f.json('POST', '/api/groups', {
      requestId: randomUUID(),
      name: '设计讨论群',
      employeeIds: [team.employees[0].id],
    })
    for (const title of ['产品周会', '设计稿评审', '发布计划', '资料整理']) {
      const chat = await f.json('POST', '/conversations', {})
      await f.json('POST', path + '/' + chat.id + '/presentation', {
        requestId: randomUUID(),
        expectedRevision: 0,
        change: { kind: 'rename', title },
      })
    }
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      hasTouch: true,
      locale: 'zh-CN',
      colorScheme: 'light',
    })
    await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Win32' }))
    page.setDefaultTimeout(7500)
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const original = '#conversation=' + f.conversation.id
    await openWorkbenchPage(page, f.base + '/' + original, 'signed-in')
    if (process.env.TELOA_UI_EVIDENCE) {
      const environmentNotice = page
        .locator('[data-composer-card] details[open]')
        .filter({ hasText: '此环境与 Teloa 平台在同一台电脑' })
      await environmentNotice.locator('summary').click()
    }
    const directory = page.locator('[data-teloa-pane="directory"]')
    const tabs = directory.locator('[data-directory-types]')
    const trigger = directory.getByRole('button', { name: '筛选与管理对话' })
    await directory.locator('[data-session-id]').first().waitFor()
    await t.test('overlapping actions cannot be hit through the filter', async () => {
      await trigger.click()
      const panel = page.getByRole('dialog', { name: '筛选与管理对话' })
      const hit = await panel.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const doc = el.ownerDocument
        const actions = Array.from(
          doc.querySelectorAll('[data-session-id] button[aria-haspopup="dialog"]'),
        )
        for (const button of actions) {
          const box = button.getBoundingClientRect()
          const x = box.x + box.width / 2,
            y = box.y + box.height / 2
          if (x > rect.left && x < rect.right && y > rect.top && y < rect.bottom) return { x, y }
        }
        return null
      })
      try {
        assert.ok(hit, 'a row action overlaps the open filter')
        await page.mouse.move(hit.x, hit.y)
        assert.equal(
          await panel.evaluate(
            (el, p) => el.contains(el.ownerDocument.elementFromPoint(p.x, p.y)),
            hit,
          ),
          true,
        )
        if (process.env.TELOA_UI_EVIDENCE)
          await page.screenshot({
            path: join(process.env.TELOA_UI_EVIDENCE, 'desktop-directory-filter.png'),
            animations: 'disabled',
          })
        await panel.getByRole('radio', { name: '已归档' }).check()
        await panel.getByRole('radio', { name: '工作会话' }).check()
      } finally {
        await page.keyboard.press('Escape')
      }
      assert.ok(await trigger.evaluate((el) => el === el.ownerDocument.activeElement))
      await trigger.click()
      const employeeTab = tabs.getByRole('button', { name: '员工', exact: true })
      const query = directory.getByRole('textbox')
      await query.click()
      await panel.waitFor({ state: 'hidden' })
      assert.ok(await query.evaluate((el) => el === el.ownerDocument.activeElement))
      await employeeTab.click()
      await tabs.getByRole('button', { name: '对话', exact: true }).click()
    })
    await t.test('only opening a listed object replaces the conversation', async () => {
      const editor = page.locator('[data-composer-input]')
      await editor.fill('留在私人对话的草稿')
      const originalEditor = await editor.elementHandle()
      const originalTabs = await tabs.elementHandle()
      const tabBounds = await tabs.boundingBox()
      let primaryReads = 0
      await page.route('**/conversations/assistant', async (route) => {
        primaryReads++
        await route.continue()
      })
      const gate = Promise.withResolvers(),
        started = Promise.withResolvers()
      await page.route(
        (url) => url.pathname === '/api/groups',
        async (route) => {
          started.resolve()
          await gate.promise
          await route.continue().catch(() => {})
        },
      )
      try {
        await tabs.getByRole('button', { name: '群', exact: true }).click()
        await started.promise
        assert.equal(new URL(page.url()).hash, original)
        assert.ok(await originalEditor.evaluate((el) => el.isConnected))
        assert.ok(await originalTabs.evaluate((el) => el.isConnected))
        await tabs.getByRole('button', { name: '员工', exact: true }).click()
      } finally {
        gate.resolve()
      }
      await directory.getByRole('button', { name: '对话', exact: true }).click()
      await directory.locator('[data-session-id]').first().waitFor()
      assert.equal(
        await directory.getByRole('button', { name: '设计讨论群', exact: true }).count(),
        0,
      )
      await tabs.getByRole('button', { name: '群', exact: true }).click()
      const entry = directory.getByRole('button', { name: '设计讨论群', exact: true })
      await entry.waitFor()
      const groupSearch = directory.getByRole('textbox', { name: '搜索协作群' })
      await groupSearch.fill('设计')
      await tabs.getByRole('button', { name: '员工', exact: true }).click()
      await tabs.getByRole('button', { name: '群', exact: true }).click()
      assert.equal(await groupSearch.inputValue(), '设计')
      await entry.waitFor()
      await directory.getByRole('button', { name: '群目录选项' }).click()
      await Promise.all([
        page.waitForResponse(
          (response) => new URL(response.url()).pathname === '/api/groups' && response.ok(),
        ),
        directory.getByRole('button', { name: '刷新群列表' }).click(),
      ])
      await page.keyboard.press('Escape')
      await groupSearch.fill('')
      assert.deepEqual(await tabs.boundingBox(), tabBounds)
      if (process.env.TELOA_UI_EVIDENCE)
        await page.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'desktop-browse-groups.png'),
          animations: 'disabled',
        })
      assert.equal(await editor.innerText(), '留在私人对话的草稿')
      assert.equal(primaryReads, 0)
      await entry.click()
      await page.waitForURL((url) => url.hash === '#groups?group=' + group.id)
      const title = page.getByRole('heading', { name: '设计讨论群', exact: true })
      await title.waitFor()
      const groupComposer = page.locator('textarea').filter({ visible: true }).first()
      await groupComposer.fill('留在群聊的草稿')
      await tabs.getByRole('button', { name: '对话', exact: true }).click()
      await directory.locator('[data-session-id]').first().waitFor()
      assert.ok(await title.isVisible())
      assert.equal(await groupComposer.inputValue(), '留在群聊的草稿')
      await page.getByRole('button', { name: '会话目录', exact: true }).click()
      await page.keyboard.press('Control+Alt+KeyK')
      const directorySearch = directory.getByRole('textbox')
      await until(
        () => directorySearch.evaluate((el) => el === el.ownerDocument.activeElement),
        Boolean,
        'search the visible directory while reading a group',
      )
      assert.equal(new URL(page.url()).hash, '#groups?group=' + group.id)
      await page.goBack()
      await page.waitForURL((url) => url.hash === original)
      await editor.waitFor()
      assert.equal(await editor.innerText(), '留在私人对话的草稿')
      await page.setViewportSize({ width: 390, height: 844 })
      const directoryButton = page.getByRole('button', { name: '会话目录', exact: true })
      await until(
        () => directoryButton.getAttribute('aria-expanded'),
        (value) => value === 'false',
        'narrow viewport shows the opened conversation',
      )
      await directoryButton.click()
      await tabs.getByRole('button', { name: '群', exact: true }).click()
      await entry.waitFor()
      assert.equal(await directory.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
      if (process.env.TELOA_UI_EVIDENCE)
        await page.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'mobile-browse-groups.png'),
          animations: 'disabled',
        })
      await entry.click()
      await title.waitFor()
      assert.equal(await directory.isVisible(), false)
    })
  },
)
