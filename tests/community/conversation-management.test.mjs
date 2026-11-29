import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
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
  'archiving and sending serialize, recent employee conversations skip the archive, and original receipts and sources remain readable',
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
  },
)

test(
  'Firefox renames across two sessions, recovers one archive after a lost receipt, and restores through both original actions',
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
      const c = await browser.newContext({ locale: 'zh-CN', viewport: { width, height: 860 } })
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
    const requests = []
    await page.route('**' + path(chat.id), async (route) => {
      const req = route.request()
      if (req.method() !== 'POST') return route.continue()
      const input = req.postDataJSON()
      if (input.change.kind === 'archive') {
        requests.push(input.requestId)
        if (requests.length === 1) {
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
    await pane.getByRole('button', { name: '撤销', exact: true }).waitFor()
    assert.equal(requests.length, 2)
    assert.equal(requests[0], requests[1])
    await row.waitFor({ state: 'hidden' })
    await other.getByText('历史会保留，可从已归档目录恢复。', { exact: false }).waitFor()
    assert.equal(await other.locator('[contenteditable="true"]:visible').count(), 0)
    await other.reload()
    await other.getByText('private assistant response', { exact: true }).waitFor()
    await pane.getByRole('button', { name: '撤销', exact: true }).click()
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
    if (process.env.TELOA_UI_EVIDENCE)
      await pane.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-conversation-archive.png'),
        animations: 'disabled',
      })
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
    await pane.getByRole('button', { name: '撤销', exact: true }).click()
    await row.getByText('本人确认的标题', { exact: true }).waitFor()
  },
)
