import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { until } from './compose-project.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

const folders = '/api/work/dialogue-folders',
  change = folders + '/changes',
  directory = '/api/work/conversations'
test(
  'folder writes are private, versioned and idempotent; filing never changes a chat, group or task',
  { timeout: 70000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      staff = await f.staff('Team in a folder')
    const assistant = await f.json('POST', '/conversations', { requestId: randomUUID() }),
      employee = await f.open(staff)
    await f.send(employee.id, 'Shared folder marker')
    const group = await f.json('POST', '/api/groups', {
      name: 'Group in folder',
      employeeIds: [staff.employee.id],
      requestId: randomUUID(),
    })
    const messages = '/api/groups/' + group.id + '/messages'
    await f.json('POST', messages, {
      requestId: randomUUID(),
      body: 'Group history retained',
      attachments: [],
    })
    assert.deepEqual(await f.json('GET', folders), { revision: 0, folders: [] })
    const create = {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'create', name: '  Re\u0301vision   notes  ' },
    }
    const [first, same] = await Promise.all([
      f.json('POST', change, create),
      f.json('POST', change, create),
    ])
    assert.deepEqual(first, same)
    assert.equal((await f.json('GET', folders)).folders[0].name, 'Révision notes')
    assert.deepEqual(await f.json('POST', change, { ...create, expectedRevision: 1 }), first)
    assert.equal(
      (await f.api('POST', change, { ...create, change: { kind: 'create', name: 'different' } }))
        .status,
      409,
    )
    assert.equal((await f.api('POST', change, { ...create, requestId: randomUUID() })).status, 409)
    assert.equal(
      (
        await f.api('POST', change, {
          ...create,
          requestId: randomUUID(),
          expectedRevision: 1,
          change: { kind: 'create', name: 'Révision notes' },
        })
      ).status,
      409,
    )
    assert.equal((await f.api('GET', folders, undefined, '')).status, 401)
    assert.equal(
      (await f.api('POST', change + '?asEmployee=' + staff.employee.id, create)).status,
      403,
    )
    async function apply(op) {
      const base = (await f.json('GET', folders)).revision
      return f.json('POST', change, { requestId: randomUUID(), expectedRevision: base, change: op })
    }
    for (const [kind, id] of [
      ['conversation', assistant.id],
      ['conversation', employee.id],
      ['group', group.id],
    ])
      await f.json('POST', change, {
        requestId: randomUUID(),
        expectedRevision: first.revision,
        change: { kind: 'move', folderId: first.folderId, fromFolderId: null, entry: { kind, id } },
      })
    const staleMove = await f.api('POST', change, {
      requestId: randomUUID(),
      expectedRevision: first.revision,
      change: {
        kind: 'move',
        fromFolderId: null,
        folderId: null,
        entry: { kind: 'group', id: group.id },
      },
    })
    assert.equal(staleMove.status, 409)
    assert.equal((await staleMove.json()).error, 'folder_revision_changed')
    assert.deepEqual((await f.json('GET', folders)).folders[0], {
      id: first.folderId,
      name: 'Révision notes',
      collapsed: false,
      assistant: 1,
      employee: 1,
      group: 1,
    })
    const inFolder = directory + '?folder=' + first.folderId + '&limit=1'
    const page = await f.json('GET', inFolder),
      tail = await f.json('GET', inFolder + '&cursor=' + page.next)
    assert.deepEqual(
      new Set([page.items[0].id, tail.items[0].id]),
      new Set([assistant.id, employee.id]),
    )
    assert.equal(
      (await f.api('GET', directory + '?folder=unfiled&cursor=' + page.next)).status,
      400,
    )
    assert.equal((await f.api('GET', directory + '?folder=' + randomUUID())).status, 404)
    const reply = (await f.json('GET', '/conversations/' + employee.id + '/messages')).messages.at(
      -1,
    )
    const side = await f.json('POST', '/conversations/' + employee.id + '/side-chats', {
      requestId: randomUUID(),
      source: { kind: 'message', messageId: reply.id },
      quote: 'Shared folder marker',
    })
    const base = (await f.json('GET', folders)).revision
    const forbidden = (kind, id) =>
      f.api('POST', change, {
        requestId: randomUUID(),
        expectedRevision: base,
        change: { kind: 'move', entry: { kind, id }, folderId: first.folderId },
      })
    assert.equal((await forbidden('conversation', side.id)).status, 404)
    assert.equal((await forbidden('group', employee.id)).status, 404)
    const brief = await f.json(
      'POST',
      '/conversations/' + employee.id + '/messages/' + reply.id + '/tasks',
      {
        requestId: randomUUID(),
        title: 'A task',
        goal: 'Use the brief',
        criteria: 'Show the result',
      },
    )
    const task = await f.json('GET', '/api/work/tasks/' + brief.taskId)
    assert.equal((await forbidden('conversation', task.conversationId)).status, 404)
    await apply({ kind: 'collapse', folderId: first.folderId, collapsed: true })
    await apply({
      kind: 'move',
      folderId: first.folderId,
      entry: { kind: 'group', id: group.id },
      expandDestination: true,
    })
    assert.equal((await f.json('GET', folders)).folders[0].collapsed, false)
    await apply({ kind: 'rename', folderId: first.folderId, name: 'Renamed' })
    await apply({ kind: 'remove', folderId: first.folderId })
    assert.deepEqual((await f.json('GET', folders)).folders, [])
    assert.deepEqual(
      (await f.json('GET', directory + '?kind=employee&folder=unfiled')).items.map((v) => v.id),
      [employee.id],
    )
    assert.equal(
      (await f.json('GET', '/api/groups')).groups.find((v) => v.id === group.id).folderId,
      null,
    )
    assert.equal((await f.json('GET', messages)).messages[0].body, 'Group history retained')
    assert.equal(
      (await f.json('GET', '/conversations/' + employee.id + '/context')).employee.id,
      staff.employee.id,
    )
    assert.equal((await f.json('GET', '/api/work/tasks/' + brief.taskId)).sourceMessageId, reply.id)
  },
)

test(
  'the first stream snapshot reconciles a directory opened before the owner changed it elsewhere',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(13000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )

    // Delay subscription registration without occupying an HTTP connection.
    await page.addInitScript(() => {
      const realFetch = globalThis.fetch.bind(globalThis)
      const gate = Promise.withResolvers()
      globalThis.openTestSubscription = gate.resolve
      globalThis.fetch = async (...args) => {
        if (args[0] === '/workbench/subscriptions' && args[1]?.method === 'POST') await gate.promise
        return realFetch(...args)
      }
    })
    const panel = page.locator('[data-teloa-pane="directory"]')
    await openWorkbenchPage(page, f.base + '/#conversations', 'signed-in')
    await page.getByLabel('会话选项', { exact: true }).waitFor()
    await panel.getByRole('region', { name: '未分组', exact: true }).waitFor()
    const saved = await f.json('GET', folders)
    const created = await f.json('POST', change, {
      requestId: randomUUID(),
      expectedRevision: saved.revision,
      change: { kind: 'create', name: '另一台设备的新分组' },
    })
    assert.equal(created.revision, saved.revision + 1)
    const newFolder = panel.getByRole('region', { name: '另一台设备的新分组', exact: true })
    assert.equal(await newFolder.count(), 0)
    const stream = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/workbench/events',
    )
    await page.evaluate(() => globalThis.openTestSubscription())
    assert.equal((await stream).status(), 200)
    await newFolder.waitFor()
  },
)

test(
  'employee tab shares an ongoing list read, loads open folders independently and drops archived rows',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const staff = await f.staff('目录切换团队')
    const primary = await f.json('POST', '/conversations/assistant')
    const unfiled = await f.open(staff)
    const filed = await f.open(staff, undefined, 'new')
    const initialFolders = await f.json('GET', folders)
    const created = await f.json('POST', change, {
      requestId: randomUUID(),
      expectedRevision: initialFolders.revision,
      change: { kind: 'create', name: '员工会话分组' },
    })
    await f.json('POST', change, {
      requestId: randomUUID(),
      expectedRevision: created.revision,
      change: {
        kind: 'move',
        folderId: created.folderId,
        fromFolderId: null,
        entry: { kind: 'conversation', id: filed.id },
      },
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    const login = await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.ok(login.ok())
    const currentEmployees = (url) =>
      url.pathname === directory &&
      url.searchParams.get('kind') === 'employee' &&
      url.searchParams.get('folder') === 'unfiled' &&
      !url.searchParams.get('query') &&
      !url.searchParams.has('state')
    const received = Promise.withResolvers(),
      release = Promise.withResolvers()
    let reads = 0
    await page.route(currentEmployees, async (route) => {
      reads++
      const response = await route.fetch()
      received.resolve()
      await release.promise
      await route.fulfill({ response })
    })
    const pane = page.locator('[data-teloa-pane=directory]')
    const tab = (name) =>
      pane.locator('[data-directory-types]').getByRole('button', { name, exact: true })
    const row = (id) => pane.locator('[data-session-id="' + id + '"]')
    const session = '#conversation=' + primary.id
    try {
      const subscription = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/workbench/subscriptions' &&
          response.request().postDataJSON()?.conversations?.includes(primary.id),
      )
      await openWorkbenchPage(page, f.base + '/' + session, 'signed-in')
      await subscription
      await row(primary.id).waitFor()
      await received.promise
      await tab('员工').click()
      await row(filed.id).waitFor()
      assert.equal(await row(unfiled.id).count(), 0)
      const started = reads
      await tab('对话').click()
      await row(primary.id).waitFor()
      await tab('员工').click()
      await row(filed.id).waitFor()
      assert.equal(reads, started)
      assert.equal(new URL(page.url()).hash, session)
    } finally {
      release.resolve()
    }
    await row(unfiled.id).waitFor()
    await page.unroute(currentEmployees)
    await page.route(
      currentEmployees,
      (route) => route.fulfill({ status: 403, json: { error: 'owner_required' } }),
      { times: 1 },
    )
    const filters = pane.getByRole('button', { name: '筛选与管理对话', exact: true })
    await filters.click()
    await pane.getByRole('button', { name: '刷新工作会话' }).click()
    await page.keyboard.press('Escape')
    await pane.getByRole('alert').waitFor()
    assert.equal(await row(unfiled.id).count(), 0)
    await pane.getByRole('button', { name: '重试', exact: true }).click()
    await row(unfiled.id).waitFor()
    await tab('对话').click()
    const refreshed = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return url.pathname === directory && url.searchParams.get('kind') === 'assistant'
    })
    const presentation = directory + '/' + unfiled.id + '/presentation'
    const current = await f.json('GET', presentation)
    await f.json('POST', presentation, {
      requestId: randomUUID(),
      expectedRevision: current.revision,
      change: { kind: 'archive' },
    })
    await refreshed
    const activeRead = page.waitForResponse((response) => currentEmployees(new URL(response.url())))
    await tab('员工').click()
    await activeRead
    await row(filed.id).waitFor()
    assert.equal(await row(unfiled.id).count(), 0)
    await pane.getByRole('button', { name: '筛选与管理对话', exact: true }).click()
    await pane.getByRole('radio', { name: '已归档' }).check()
    await row(unfiled.id).waitFor()
    assert.equal(await row(filed.id).count(), 0)
  },
)

test(
  'two Firefox sessions file, search and restore chats and groups through the same platform folders',
  { timeout: 110000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      staff = await f.staff('目录联验'),
      chat = await f.json('POST', '/conversations', { requestId: randomUUID() })
    await f.send(chat.id, '核对排班安排')
    const group = await f.json('POST', '/api/groups', {
      name: '协调群',
      employeeIds: [staff.employee.id],
      requestId: randomUUID(),
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const primary = f.holdSuccessfulResponses('POST', '/conversations/assistant')
    t.after(primary.release)
    async function login(width, hash) {
      const context = await browser.newContext({
        viewport: { width, height: 860 },
        locale: 'zh-CN',
        colorScheme: 'light',
      })
      assert.ok(
        (
          await context.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      const page = await context.newPage()
      page.setDefaultTimeout(13000)
      await openWorkbenchPage(page, f.base + '/' + hash, 'signed-in')
      return page
    }
    const desktop = await login(1366, '#conversations'),
      phone = await login(390, '#groups')
    await phone.getByRole('button', { name: '协调群', exact: true }).waitFor()
    const panel = desktop.locator('[data-teloa-pane="directory"]'),
      dialog = desktop.getByRole('dialog')
    const create = async () => {
      await panel.getByRole('button', { name: '添加对话', exact: true }).click()
      await panel.getByRole('button', { name: '新建分组', exact: true }).click()
    }
    await panel.getByRole('button', { name: '添加对话', exact: true }).click()
    const newFolder = panel.getByRole('button', { name: '新建分组', exact: true })
    await newFolder.waitFor()
    const pressedMenu = await newFolder.elementHandle()
    assert.equal(await primary.received, 200)
    primary.release()
    await desktop.getByLabel('会话选项', { exact: true }).waitFor()
    assert.ok(
      await pressedMenu.evaluate((button) => button.isConnected),
      'opening the initial conversation removed the open folder menu',
    )
    await newFolder.click()
    await dialog.getByRole('textbox').fill('本周工作')
    await desktop.keyboard.press('Escape')
    await create()
    assert.equal(await dialog.getByRole('textbox').inputValue(), '本周工作')
    const requests = []
    desktop.on('request', (request) => {
      if (request.url() !== f.base + change || request.method() !== 'POST') return
      const input = request.postDataJSON()
      if (input.change.kind === 'create') requests.push(input.requestId)
    })
    const lost = f.dropNextResponse('POST', change)
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    assert.equal(await lost, 200)
    await dialog.getByRole('alert').waitFor()
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(requests.length, 2)
    assert.equal(requests[0], requests[1])
    const folder = panel.getByRole('region', { name: '本周工作', exact: true })
    const phoneFolder = phone.getByRole('region', { name: '本周工作', exact: true })
    await phoneFolder.waitFor()
    const saved = await f.json('GET', folders)
    assert.equal(saved.folders.length, 1)
    const fromPhone = async (expectedRevision, edit) => {
      const response = await phone.request.post(f.base + change, {
        data: { requestId: randomUUID(), expectedRevision, change: edit },
      })
      assert.equal(response.status(), 200)
      return response.json()
    }
    await folder.waitFor()
    const removed = await fromPhone(saved.revision, {
      kind: 'remove',
      folderId: saved.folders[0].id,
    })
    await folder.waitFor({ state: 'hidden' })
    const row = panel.locator('[data-session-id="' + chat.id + '"]')
    await row.getByRole('button', { name: '管理「核对排班安排」', exact: true }).click()
    const rowMenu = row.getByRole('dialog', { name: '管理「核对排班安排」', exact: true })
    const openMenu = await rowMenu.elementHandle()
    await fromPhone(removed.revision, { kind: 'create', name: '本周工作' })
    await folder.waitFor()
    assert.ok(
      await openMenu.evaluate((menu) => menu.isConnected),
      'the first folder refresh removed the open conversation menu',
    )
    await rowMenu.getByRole('button', { name: '移到分组', exact: true }).click()
    await dialog.getByRole('combobox').selectOption({ label: '本周工作' })
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await folder.getByText('核对排班安排', { exact: true }).waitFor()
    await phone.getByRole('button', { name: '管理「协调群」', exact: true }).click()
    await phone.getByRole('button', { name: '移到分组', exact: true }).click()
    const mobileDialog = phone.getByRole('dialog')
    await mobileDialog.getByRole('combobox').selectOption({ label: '本周工作' })
    await mobileDialog.getByRole('button', { name: '保存', exact: true }).click()
    await phoneFolder.getByRole('button', { name: '协调群', exact: true }).waitFor()
    const unfiled = panel.getByRole('region', { name: '未分组', exact: true })
    await folder.locator('[data-session-id="' + chat.id + '"]').dragTo(unfiled)
    await unfiled.getByText('核对排班安排', { exact: true }).waitFor()
    const folderToggle = folder.getByRole('button', { name: /^本周工作/ })
    await folderToggle.click()
    await phoneFolder.getByRole('button', { name: /^本周工作/, expanded: false }).waitFor()
    const beforeHover = await f.json('GET', folders)
    assert.equal(beforeHover.folders[0].collapsed, true)
    const expansion = f.holdNextResponse('POST', change)
    try {
      const source = unfiled.locator('[data-session-id="' + chat.id + '"]')
      await source.hover()
      await desktop.mouse.down()
      await folderToggle.hover({ force: true })
      await folderToggle.hover({ force: true, position: { x: 8, y: 8 } })
      await panel.locator('section[data-drop-target="true"][aria-label="本周工作"]').waitFor()
      await phoneFolder
        .getByRole('button', { name: /^本周工作/, expanded: true })
        .waitFor({ timeout: 4500 })
      assert.equal(await expansion.received, 200)
      assert.equal((await f.json('GET', folders)).folders[0].assistant, 0)
      await desktop.mouse.up()
    } finally {
      expansion.release()
    }
    await folder.getByText('核对排班安排', { exact: true }).waitFor()
    const afterDrop = await f.json('GET', folders)
    assert.equal(afterDrop.revision, beforeHover.revision + 2)
    assert.equal(afterDrop.folders[0].assistant, 1)
    assert.equal(afterDrop.folders[0].group, 1)
    await folder.getByRole('button', { name: /^本周工作/ }).click()
    await folder.getByText('核对排班安排', { exact: true }).waitFor({ state: 'hidden' })
    const search = panel.getByRole('searchbox').or(panel.locator('input'))
    await search.fill('核对排班')
    await folder.getByText('核对排班安排', { exact: true }).waitFor()
    if (process.env.TELOA_UI_EVIDENCE)
      await panel.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-dialogue-folders.png'),
        animations: 'disabled',
      })
    await search.fill('')
    await folder.getByText('核对排班安排', { exact: true }).waitFor({ state: 'hidden' })
    await folder.getByRole('button', { name: '管理「本周工作」', exact: true }).click()
    await panel.getByRole('button', { name: '重命名分组', exact: true }).click()
    await dialog.getByRole('textbox').fill('第二份名称')
    const snap = await f.json('GET', folders)
    await f.json('POST', change, {
      requestId: randomUUID(),
      expectedRevision: snap.revision,
      change: { kind: 'rename', folderId: snap.folders[0].id, name: '另一台设备的名称' },
    })
    await dialog.getByRole('button', { name: '使用最新分组', exact: true }).click()
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    const renamed = panel.getByRole('region', { name: '第二份名称', exact: true })
    await renamed.getByRole('button', { name: '管理「第二份名称」', exact: true }).click()
    await panel.getByRole('button', { name: '移除分组', exact: true }).click()
    await dialog.getByRole('button', { name: '移除分组', exact: true }).click()
    await panel
      .getByRole('region', { name: '未分组', exact: true })
      .getByText('核对排班安排', { exact: true })
      .waitFor()
    await phone
      .getByRole('region', { name: '未分组', exact: true })
      .getByRole('button', { name: '协调群', exact: true })
      .click()
    await phone.waitForURL((url) => url.hash === '#groups?group=' + group.id)
    await until(
      () => f.json('GET', folders),
      (v) => v.folders.length === 0,
      'folder removed across sessions',
    )
  },
)

test('a folder refresh keeps the loaded conversation pages in both directory sections', async (t) => {
  const f = await employeeDialogueFixture(t)
  const folder = await f.json('POST', change, {
    requestId: randomUUID(),
    expectedRevision: 0,
    change: { kind: 'create', name: '交班讨论' },
  })
  let revision = folder.revision
  for (let i = 0; i < 51; i++) {
    await f.json('POST', '/conversations', { requestId: randomUUID() })
    const filed = await f.json('POST', '/conversations', { requestId: randomUUID() })
    const result = await f.json('POST', change, {
      requestId: randomUUID(),
      expectedRevision: revision,
      change: {
        kind: 'move',
        fromFolderId: null,
        folderId: folder.folderId,
        entry: { kind: 'conversation', id: filed.id },
      },
    })
    revision = result.revision
  }

  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await launchLoopbackFirefox()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
  const login = await page.request.post(f.base + '/api/session/login', {
    data: { password: 'synthetic owner' },
  })
  assert.equal(login.status(), 200)
  await openWorkbenchPage(page, f.base + '/#conversations', 'signed-in')
  const panel = page.locator('[data-teloa-pane="directory"]')
  const unfiled = panel.getByRole('region', { name: '未分组', exact: true })
  const filed = panel.getByRole('region', { name: '交班讨论', exact: true })
  await page.getByLabel('会话选项', { exact: true }).waitFor()
  const more = { name: '加载更多', exact: true }
  const fileButton = filed.getByRole('button', more)
  const firstFiledPage = (url) =>
    url.pathname === directory &&
    url.searchParams.get('folder') === folder.folderId &&
    !url.searchParams.has('cursor')
  const releaseRefresh = Promise.withResolvers()
  await pressMouseOn(page, fileButton)
  await page.route(firstFiledPage, async (route) => {
    await releaseRefresh.promise
    await route.continue()
  })
  try {
    const refreshing = page.waitForRequest((req) => firstFiledPage(new URL(req.url())))
    const id = await filed.locator('[data-session-id]').first().getAttribute('data-session-id')
    await f.json('POST', directory + '/' + id + '/presentation', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'rename', title: '按下加载更多时从另一台设备改名' },
    })
    await refreshing
  } finally {
    await page.mouse.up().finally(() => releaseRefresh.resolve())
    await page.unroute(firstFiledPage)
  }
  await filed.getByRole('button', more).waitFor({ state: 'hidden' })
  await panel.getByRole('button', more).click()
  await panel.getByRole('button', more).waitFor({ state: 'hidden' })

  const sections = [unfiled, filed]
  const original = []
  for (const section of sections) {
    const ids = await section
      .locator('[data-session-id]')
      .evaluateAll((rows) => rows.map((row) => row.dataset.sessionId))
    assert.ok(ids.length > 50)
    original.push(ids)
  }
  // Another signed-in client changes a first-page row in each section. Its new title proves
  // the browser has replaced that section's old response before the remaining rows are checked.
  for (const [i, ids] of original.entries()) {
    const title = '另一台设备更新的标题 ' + i
    await f.json('POST', directory + '/' + ids[1] + '/presentation', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'rename', title },
    })
    await sections[i].getByText(title, { exact: true }).waitFor()
    const after = await sections[i]
      .locator('[data-session-id]')
      .evaluateAll((rows) => rows.map((row) => row.dataset.sessionId))
    assert.deepEqual(after, ids, 'the refreshed directory keeps the full range and its order')
  }
})
