import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { until } from './compose-project.mjs'

const directory = '/api/work/conversations'
const path = (id) => directory + '/' + id + '/presentation'
const op = (revision, change, requestId = randomUUID()) => ({
  requestId,
  expectedRevision: revision,
  change,
})

test(
  'archived conversations serialize writes and revoke original links on deletion while preserving independent tasks, materials and billing',
  { timeout: 80000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      gate = Promise.withResolvers(),
      racing = Promise.withResolvers(),
      entered = Promise.withResolvers()
    t.after(() => {
      gate.resolve()
      racing.resolve()
    })
    const staff = await f.staff('Archived team conversation', {
      driver: async (turn) => {
        if (turn.text.includes('Race with archiving')) await racing.promise
        entered.resolve()
        await gate.promise
        return 'Retained reply'
      },
    })
    const chat = await f.open(staff),
      id = chat.id,
      root = '/conversations/' + id + '/messages'
    const message = { requestId: randomUUID(), text: 'Initial subject' }
    const send = await f.json('POST', root, message)
    try {
      await entered.promise
      const busy = await f.api('POST', path(id), op(0, { kind: 'archive' }))
      assert.equal(busy.status, 409)
      assert.equal((await busy.json()).error, 'conversation_running')
    } finally {
      gate.resolve()
    }
    const history = await until(
      () => f.json('GET', root),
      (r) => r.latestExecution?.state === 'completed',
      'initial reply',
    )
    const reply = history.messages.at(-1)
    const brief = {
      requestId: randomUUID(),
      title: 'Original task',
      goal: 'Use this excerpt',
      criteria: 'Return the answer',
    }
    const source = root + '/' + reply.id + '/tasks',
      task = await f.json('POST', source, brief)
    const renamed = op(0, { kind: 'rename', title: 'Custom title' })
    const [a, b] = await Promise.all([
      f.json('POST', path(id), renamed),
      f.json('POST', path(id), renamed),
    ])
    assert.deepEqual(a, b)
    assert.equal(a.title, 'Custom title')
    assert.deepEqual(await f.json('POST', path(id), { ...renamed, expectedRevision: 1 }), a)
    const conflict = await f.api('POST', path(id), {
      ...renamed,
      change: { kind: 'rename', title: 'Unrelated' },
    })
    assert.equal((await conflict.json()).error, 'conversation_request_changed')
    assert.equal(
      (await f.api('POST', path(id), op(0, { kind: 'rename', title: 'Stale title' }))).status,
      409,
    )
    assert.equal(
      (await f.api('POST', path(id), op(1, { kind: 'rename', title: '   ' }))).status,
      422,
    )
    assert.equal((await f.api('GET', path(id), undefined, '')).status, 401)
    assert.equal((await f.api('GET', path(id) + '?asEmployee=' + staff.employee.id)).status, 403)
    const folder = '/api/work/dialogue-folders',
      filed = await f.json('POST', folder + '/changes', op(0, { kind: 'create', name: 'Filed' }))
    await f.json(
      'POST',
      folder + '/changes',
      op(1, { kind: 'move', entry: { id, kind: 'conversation' }, folderId: filed.folderId }),
    )
    const archiving = op(1, { kind: 'archive' }),
      archived = await f.json('POST', path(id), archiving)
    assert.equal(archived.archived, true)
    assert.deepEqual(await f.json('POST', path(id), archiving), archived)
    const listed = await f.json('GET', directory + '?kind=employee&state=archived&query=Retained')
    assert.deepEqual(
      listed.items.map((v) => [v.id, v.title, v.folderId, v.match.messageId]),
      [[id, 'Custom title', filed.folderId, reply.id]],
    )
    assert.deepEqual((await f.json('GET', directory + '?kind=employee')).items, [])
    assert.ok(!(await f.json('GET', '/conversations')).conversations.some((v) => v.id === id))
    assert.equal((await f.json('GET', folder)).folders[0].employee, 0)
    assert.equal((await f.json('GET', root)).archived, true)
    assert.equal((await f.json('POST', root, message)).executionId, send.executionId)
    assert.deepEqual(await f.json('POST', source, brief), task)
    assert.equal((await f.json('GET', '/api/work/tasks/' + task.taskId)).sourceMessageId, reply.id)
    for (const [p, data] of [
      [root, { ...message, requestId: randomUUID() }],
      [source, { ...brief, requestId: randomUUID() }],
      [
        '/conversations/' + id + '/work',
        {
          requestId: randomUUID(),
          grantId: randomUUID(),
          title: 'Work',
          parameters: { text: 'Work' },
        },
      ],
    ]) {
      const denied = await f.api('POST', p, data)
      assert.equal(denied.status, 409)
      assert.equal((await denied.json()).error, 'conversation_archived')
    }
    const next = await f.open(staff)
    assert.notEqual(next.id, id)
    await f.json('POST', path(id), op(2, { kind: 'restore' }))
    assert.equal((await f.json('GET', folder)).folders[0].employee, 1)
    assert.deepEqual((await f.json('GET', root)).messages, history.messages)
    assert.equal((await f.json('GET', path(id))).title, 'Custom title')
    const internal = (await f.json('GET', '/api/work/tasks/' + task.taskId)).conversationId
    assert.equal((await f.api('POST', path(internal), op(0, { kind: 'archive' }))).status, 404)
    const concurrent = (await f.open(staff, undefined, 'new')).id
    try {
      const [send, archive] = await Promise.all([
        f.api('POST', '/conversations/' + concurrent + '/messages', {
          requestId: randomUUID(),
          text: 'Race with archiving',
        }),
        f.api('POST', path(concurrent), op(0, { kind: 'archive' })),
      ])
      assert.deepEqual([send.status, archive.status].sort(), [200, 409])
      if (archive.ok) {
        assert.equal((await send.json()).error, 'conversation_archived')
        assert.deepEqual(
          (await f.json('GET', '/conversations/' + concurrent + '/messages')).messages,
          [],
        )
      } else {
        assert.equal((await archive.json()).error, 'conversation_running')
        assert.equal((await f.json('GET', path(concurrent))).archived, false)
      }
    } finally {
      racing.resolve()
    }
    const active = await f.json('GET', path(id))
    assert.equal(
      (await f.api('POST', path(id), op(active.revision, { kind: 'delete' }))).status,
      409,
    )
    const material = await f.json('POST', '/api/material-library/from-message', {
      requestId: randomUUID(),
      title: 'Saved before deletion',
      body: reply.body,
      origin: {
        kind: 'conversation',
        parentId: id,
        messageId: reply.id,
        digest: createHash('sha256').update(reply.body).digest('hex'),
        start: 0,
        end: reply.body.length,
      },
      folder: null,
      directoryRevision: 0,
    })
    const materialSource = '/api/material-library/' + material.documentId + '/original-message'
    assert.equal((await f.json('GET', materialSource)).messageId, reply.id)
    const bill = randomUUID()
    await f.ctx.database.pool.query(
      `INSERT INTO agent_model_attempts(id,execution_id,node_receipt_id,ordinal,provider,requested_model,start_digest,issued_at,status,finished_at,billed)
       VALUES ($1,$2,$3,100,'fixture','archive-test','receipt',now(),'succeeded',now(),$4)`,
      [bill, send.executionId, randomUUID(), { currency: 'USD', micros: 123 }],
    )
    const ledger = () =>
      f.ctx.database.pool.query('SELECT billed FROM agent_attempt_details WHERE id=$1', [bill])
    assert.deepEqual((await ledger()).rows[0].billed, { currency: 'USD', micros: 123 })
    const last = await f.json('POST', path(id), op(active.revision, { kind: 'archive' }))
    assert.equal(
      (await f.api('POST', path(id), op(active.revision, { kind: 'delete' }))).status,
      409,
    )
    const deletion = op(last.revision, { kind: 'delete' })
    assert.equal(
      (await f.api('POST', path(id) + '?asEmployee=' + staff.employee.id, deletion)).status,
      403,
    )
    const [deleted, duplicate] = await Promise.all([
      f.json('POST', path(id), deletion),
      f.json('POST', path(id), deletion),
    ])
    assert.deepEqual(duplicate, deleted)
    assert.equal(deleted.deleted, true)
    assert.equal(deleted.title, null)
    for (const p of [
      root,
      root + '?before=latest',
      path(id),
      '/conversations/' + id + '/context',
      '/conversations/' + id + '/model-usage',
    ]) {
      assert.equal((await f.api('GET', p)).status, 404, p)
    }
    assert.equal((await f.api('GET', materialSource)).status, 404)
    assert.equal(
      (await f.api('POST', '/workbench/subscriptions', { conversations: [id] })).status,
      404,
    )
    assert.equal(
      (await f.api('POST', path(id), op(deleted.revision, { kind: 'restore' }))).status,
      404,
    )
    assert.equal((await f.api('POST', path(id), renamed)).status, 404)
    assert.deepEqual(
      (await f.json('GET', directory + '?kind=employee&state=archived&query=Retained')).items,
      [],
    )
    const keptTask = await f.json('GET', '/api/work/tasks/' + task.taskId)
    assert.equal(keptTask.title, 'Original task')
    assert.equal(keptTask.sourceConversationId, null)
    assert.equal(keptTask.sourceMessageId, null)
    assert.equal(
      (await f.json('GET', '/api/materials/' + material.documentId + '/versions/1')).body,
      reply.body,
    )
    assert.deepEqual((await ledger()).rows[0].billed, { currency: 'USD', micros: 123 })
    const competing = await f.json('POST', path(next.id), op(0, { kind: 'archive' }))
    const [restoreResult, deleteResult] = await Promise.all(
      ['restore', 'delete'].map((kind) =>
        f.api('POST', path(next.id), op(competing.revision, { kind })),
      ),
    )
    assert.deepEqual(
      [restoreResult.status, deleteResult.status],
      restoreResult.ok ? [200, 409] : [404, 200],
    )
  },
)

test(
  'Firefox opens and restores archived rows, retries lost archive and delete receipts, and clears deleted history across two sessions',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      chat = await f.json('POST', '/conversations', { requestId: randomUUID() })
    await f.send(chat.id, '待归档的工作记录')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    async function open(width, hash) {
      const c = await browser.newContext({
        locale: 'zh-CN',
        hasTouch: width < 600,
        viewport: { width, height: 860 },
      })
      assert.ok(
        (
          await c.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      await c.addInitScript(() => {
        Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'MacIntel' })
        Object.defineProperty(navigator, 'userAgentData', {
          configurable: true,
          value: { platform: 'macOS' },
        })
      })
      const p = await c.newPage()
      p.setDefaultTimeout(13000)
      await p.goto(f.base + '/' + hash)
      return p
    }
    const page = await open(1366, '#conversations'),
      other = await open(390, '#conversation=' + chat.id),
      pane = page.locator('[data-teloa-pane="directory"]')
    const row = pane.locator('[data-session-id="' + chat.id + '"]'),
      dialog = page.getByRole('dialog')
    const feedback = page
      .locator('[data-teloa-toasts]')
      .getByRole('status')
      .filter({ has: page.getByRole('button', { name: '撤销', exact: true }) })
    const evidence = process.env.TELOA_UI_EVIDENCE
    async function capture(element, filename) {
      if (!evidence) return
      await mkdir(evidence, { recursive: true })
      await element.screenshot({ path: resolve(evidence, filename), animations: 'disabled' })
    }
    const topic = other.locator('header').getByLabel('本次话题')
    await topic.filter({ hasText: /^待归档的工作记录$/u }).waitFor()
    async function action(title, action) {
      await row.getByRole('button', { name: '管理「' + title + '」', exact: true }).click()
      await pane.getByRole('button', { name: action, exact: true }).click()
    }
    await action('待归档的工作记录', '重命名')
    await dialog.getByRole('textbox').fill('本人确认的标题')
    await page.keyboard.press('Escape')
    await action('待归档的工作记录', '重命名')
    assert.equal(await dialog.getByRole('textbox').inputValue(), '本人确认的标题')
    await f.json('POST', path(chat.id), op(0, { kind: 'rename', title: '另一设备的标题' }))
    await dialog.getByRole('button', { name: '使用最新版本', exact: true }).click()
    await dialog.getByRole('button', { name: '保存名称', exact: true }).click()
    await row.getByText('本人确认的标题', { exact: true }).waitFor()
    await topic.filter({ hasText: /^本人确认的标题$/u }).waitFor()
    await other.reload()
    await topic.filter({ hasText: /^本人确认的标题$/u }).waitFor()
    const requests = [],
      deleteRequests = []
    await page.route('**' + path(chat.id), async (route) => {
      const req = route.request()
      if (req.method() !== 'POST') return route.continue()
      const input = req.postDataJSON()
      if (['archive', 'delete'].includes(input.change.kind)) {
        const attempts = input.change.kind === 'archive' ? requests : deleteRequests
        attempts.push(input.requestId)
        if (attempts.length === 1) {
          const committed = await route.fetch()
          assert.ok(committed.ok())
          await committed.dispose()
          return route.abort('connectionreset')
        }
      }
      return route.continue()
    })
    await action('本人确认的标题', '归档会话')
    await pane.getByRole('button', { name: '重试', exact: true }).click()
    await page
      .locator('[data-teloa-toasts]')
      .getByRole('button', { name: '撤销', exact: true })
      .waitFor()
    assert.equal(requests.length, 2)
    assert.equal(requests[0], requests[1])
    await feedback.getByRole('button', { name: '撤销', exact: true }).hover()
    await capture(feedback, 'archive-undo.png')
    await row.waitFor({ state: 'hidden' })
    await other.getByText('历史会保留，可从已归档目录恢复。', { exact: false }).waitFor()
    assert.equal(await other.locator('[contenteditable="true"]:visible').count(), 0)
    await other.reload()
    await other.getByText('private assistant response', { exact: true }).waitFor()
    await page
      .locator('[data-teloa-toasts]')
      .getByRole('button', { name: '撤销', exact: true })
      .click()
    await row.getByText('本人确认的标题', { exact: true }).waitFor()

    const empty = await f.json('POST', '/conversations', { requestId: randomUUID() })
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    await other.route(
      '**' + path(empty.id),
      async (route) => {
        entered.resolve()
        await release.promise
        await route.continue()
      },
      { times: 1 },
    )
    try {
      await other.evaluate((id) => {
        globalThis.location.hash = 'conversation=' + id
      }, empty.id)
      await entered.promise
      await topic.filter({ hasText: '本人确认的标题' }).waitFor({ state: 'hidden' })
    } finally {
      release.resolve()
    }
    await topic.filter({ hasText: /^新建工作会话$/u }).waitFor()
    await action('本人确认的标题', '归档会话')
    await row.waitFor({ state: 'hidden' })
    await pane.getByRole('button', { name: '筛选与管理对话', exact: true }).click()
    await pane.getByRole('radio', { name: '已归档', exact: true }).check()
    await page.keyboard.press('Escape')
    const restore = row.getByRole('button', { name: '恢复对话 · 本人确认的标题', exact: true })
    await restore.waitFor()
    await feedback.getByRole('button', { name: '关闭通知', exact: true }).click()
    await row.hover()
    await capture(pane, 'current-conversation-archive.png')
    await restore.click()
    await row.waitFor({ state: 'hidden' })
    await pane.getByRole('button', { name: '筛选与管理对话', exact: true }).click()
    await pane.getByRole('radio', { name: '工作会话', exact: true }).check()
    await page.keyboard.press('Escape')
    const selectedPresentation = Promise.withResolvers()
    await page.route('**' + path(chat.id), async (route) => {
      if (route.request().method() === 'GET') await selectedPresentation.promise
      return route.fallback()
    })
    await row.getByText('本人确认的标题', { exact: true }).click()
    await page.getByText('private assistant response', { exact: true }).waitFor()
    await page.locator('[data-message-id]').first().focus()
    await page.keyboard.press('Meta+Alt+g')
    selectedPresentation.resolve()
    await dialog.getByRole('textbox').waitFor()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Meta+Alt+a')
    await row.waitFor({ state: 'hidden' })
    await page
      .locator('[data-teloa-toasts]')
      .getByRole('button', { name: '撤销', exact: true })
      .click()
    await row.getByText('本人确认的标题', { exact: true }).waitFor()
    const activeRowHeight = (await row.boundingBox()).height
    assert.equal(await pane.getByText('模型调用记录', { exact: true }).count(), 0)
    await page.getByRole('button', { name: '会话选项', exact: true }).click()
    await page.getByRole('menuitem', { name: '模型调用记录', exact: true }).click()
    await page
      .getByRole('dialog', { name: '模型调用记录' })
      .getByRole('button', { name: '关闭' })
      .click()
    await action('本人确认的标题', '归档会话')
    await row.waitFor({ state: 'hidden' })
    await pane.getByRole('button', { name: '筛选与管理对话', exact: true }).click()
    await pane.getByRole('radio', { name: '已归档', exact: true }).check()
    await page.keyboard.press('Escape')
    await row.waitFor()
    assert.ok(Math.abs((await row.boundingBox()).height - activeRowHeight) < 1)
    await row.getByText('本人确认的标题', { exact: true }).click()
    await page.getByText('private assistant response', { exact: true }).waitFor()
    await other.goto(f.base + '/#conversations')
    const narrow = other.locator('[data-teloa-pane="directory"]')
    await narrow.getByRole('button', { name: '筛选与管理对话', exact: true }).tap()
    await narrow.getByRole('radio', { name: '已归档', exact: true }).check()
    await other.keyboard.press('Escape')
    const narrowRow = narrow.locator('[data-session-id="' + chat.id + '"]')
    await narrowRow.getByRole('button', { name: '管理「本人确认的标题」', exact: true }).tap()
    const narrowMenu = other.getByRole('dialog', { name: '管理「本人确认的标题」' })
    await narrowMenu.getByRole('button', { name: '恢复对话', exact: true }).waitFor()
    await narrowMenu.getByRole('button', { name: '删除对话', exact: true }).tap()
    await other
      .getByRole('dialog', { name: '删除「本人确认的标题」？' })
      .getByRole('button', { name: '取消' })
      .tap()
    await narrowRow.getByText('本人确认的标题', { exact: true }).tap()
    await other.getByText('private assistant response', { exact: true }).waitFor()
    const remove = row.getByRole('button', { name: '删除对话 · 本人确认的标题', exact: true })
    await remove.click()
    const confirm = page.getByRole('dialog', { name: '删除「本人确认的标题」？' })
    assert.ok(
      await confirm
        .getByRole('button', { name: '取消' })
        .evaluate((b) => b === b.ownerDocument.activeElement),
    )
    await capture(confirm, 'archive-delete-confirmation.png')
    await confirm.getByRole('button', { name: '取消' }).click()
    await row.waitFor()
    await remove.click()
    await confirm.getByRole('button', { name: '删除对话', exact: true }).click()
    await confirm.getByRole('alert').waitFor()
    await confirm.getByRole('button', { name: '删除对话', exact: true }).click()
    await confirm.waitFor({ state: 'hidden' })
    assert.equal(deleteRequests.length, 2)
    assert.equal(deleteRequests[0], deleteRequests[1])
    await row.waitFor({ state: 'hidden' })
    await page.getByText('private assistant response', { exact: true }).waitFor({ state: 'hidden' })
    await other
      .getByText('private assistant response', { exact: true })
      .waitFor({ state: 'hidden' })
    await other.reload()
    await other.getByText('这段对话已不可用。', { exact: true }).waitFor()
    assert.equal(await other.getByText('private assistant response', { exact: true }).count(), 0)
    await pane.getByText('还没有归档会话。', { exact: true }).waitFor()
    await pane.getByRole('button', { name: '返回工作会话', exact: true }).click()
    assert.equal(await pane.getByRole('button', { name: '返回工作会话', exact: true }).count(), 0)
  },
)
