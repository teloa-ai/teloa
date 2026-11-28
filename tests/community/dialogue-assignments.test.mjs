import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { configurePlatformModel, textProvider } from './auxiliary-fixture.mjs'

const pathFor = (conversation, message) =>
  '/conversations/' + conversation + '/messages/' + message + '/tasks'
test(
  'an employee handles a confirmed message assignment through Temporal and the owner reviews it against its brief',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      seen = []
    async function run(turn) {
      if (!turn.text.includes('\nWork context: ')) return 'Private reply to the requested message.'
      const context = JSON.parse(turn.text.split('\nWork context: ')[1])
      seen.push(context)
      return JSON.stringify({
        action: 'submit',
        report: {
          title: 'Reviewed result',
          body: 'The agreed result.',
          basis: context.source.basis,
          gaps: [],
          evidence: [],
        },
      })
    }
    const a = await f.staff('Original team', { driver: run }),
      b = await f.staff('Other team')
    const chat = await f.open(a),
      other = await f.open(b)
    await f.send(chat.id, 'unshared prior mention')
    const source = (await f.send(chat.id, 'unshared private message')).reply,
      root = pathFor(chat.id, source.id)
    const input = {
      requestId: randomUUID(),
      title: 'A confirmed assignment',
      goal: 'Only this short brief is shared',
      criteria: 'Give one checked result',
    }
    assert.equal((await f.api('POST', root, input, '')).status, 401)
    assert.equal((await f.api('POST', root + '?asEmployee=' + a.employee.id, input)).status, 403)
    assert.equal((await f.api('POST', pathFor(other.id, source.id), input)).status, 404)
    assert.equal((await f.api('POST', root, { ...input, employeeId: b.employee.id })).status, 422)
    const [first, again] = await Promise.all([
      f.json('POST', root, input),
      f.json('POST', root, input),
    ])
    assert.deepEqual(first, again)
    assert.equal(
      (await f.api('POST', root, { ...input, criteria: 'a different result' })).status,
      409,
    )
    const projection = await f.json('GET', '/api/work/tasks/' + first.taskId)
    assert.notEqual(projection.conversationId, chat.id)
    assert.equal(projection.sourceConversationId, chat.id)
    assert.equal(projection.sourceMessageId, source.id)
    assert.equal(projection.briefKind, 'conversation')
    const internal = '/conversations/' + projection.conversationId
    for (const suffix of [
      '/messages',
      '/context',
      '/files',
      '/work',
      '/terminals',
      '/side-chats',
      '/model-usage',
    ]) {
      const response = await f.api('GET', internal + suffix)
      assert.equal(response.status, 404, suffix)
      assert.equal((await response.json()).error, 'conversation_not_found', suffix)
    }
    assert.equal(
      (
        await f.api('POST', internal + '/messages', {
          requestId: randomUUID(),
          text: 'Owner follow-up',
        })
      ).status,
      404,
    )
    const subscribe = (conversations) =>
      f.api('POST', '/workbench/subscriptions', { conversations })
    assert.equal((await subscribe([projection.conversationId])).status, 404)
    const subscription = await (await subscribe([chat.id, projection.conversationId])).json()
    assert.deepEqual(
      subscription.conversations.map((v) => v.conversationId),
      [chat.id],
    )
    // Persist a subscription in the format an earlier release could have accepted.
    await f.ctx.database.pool.query(
      'UPDATE workbench_subscriptions SET topics=array_append(topics,$1::uuid) WHERE id=$2',
      [projection.conversationId, subscription.subscriptionId],
    )
    const stream = await f.api(
      'GET',
      '/workbench/events?' +
        new URLSearchParams({
          subscription: subscription.subscriptionId,
          cursor: subscription.cursor,
        }),
    )
    assert.equal(stream.status, 403)
    assert.equal((await stream.json()).error, 'access_changed')
    const cards = '/task-cards?from=' + source.cursor + '&through=' + source.cursor
    const route = '/conversations/' + chat.id + cards
    const summary = await f.json('GET', route)
    assert.deepEqual(
      summary.items.map((v) => [v.id, v.messageId, v.goal]),
      [[first.taskId, source.id, input.goal]],
    )
    assert.equal(summary.next, null)
    assert.equal((await f.api('GET', route, undefined, '')).status, 401)
    assert.equal((await f.api('GET', route + '&asEmployee=' + a.employee.id)).status, 403)
    assert.equal((await f.api('GET', route + '&after=unexpected')).status, 400)
    assert.deepEqual((await f.json('GET', '/conversations/' + other.id + cards)).items, [])
    assert.equal(projection.employeeId, a.employee.id)
    assert.equal(projection.projectId, null)
    assert.deepEqual(projection.reviewer, { kind: 'owner' })
    assert.deepEqual(
      (await f.json('GET', root)).items.map((v) => v.id),
      [first.taskId],
    )
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      const task = '/api/teams/' + a.team.id + '/assignments/' + first.taskId
      await until(
        () => f.json('GET', task),
        (r) => r.state === 'awaiting-review',
        'confirmed brief reaches assigned employee',
      )
      assert.equal(seen.length, 1)
      assert.equal(seen[0].employeeId, a.employee.id)
      assert.equal(seen[0].source.goal, input.goal)
      assert.equal(seen[0].source.acceptance, input.criteria)
      assert.doesNotMatch(JSON.stringify(seen), /unshared|Private reply/)
      const report = await f.json('GET', task + '/delivery/versions/1')
      const events = await f.ctx.database.pool.query(
        `SELECT conversation_id, change FROM workbench_changes
         WHERE conversation_id=$1 OR change->>'kind'='workChanged'`,
        [projection.conversationId],
      )
      assert.ok(events.rows.length)
      assert.ok(
        events.rows.every(
          (event) => event.conversation_id === null && event.change.kind === 'workChanged',
        ),
      )
      const processes = await f.json('GET', '/api/work/tasks/' + first.taskId + '/executions')
      assert.equal(processes.items.length, 1)
      assert.equal(processes.items[0].reportId, report.id)
      assert.equal(
        (await f.json('GET', '/executions/' + processes.items[0].id + '/model-diagnostics'))
          .executionId,
        processes.items[0].id,
      )
      await f.json('POST', task + '/delivery/commands', {
        requestId: randomUUID(),
        action: 'review',
        decision: 'accept',
        version: 1,
        reportId: report.id,
        reason: 'Checked the agreed result',
      })
      assert.equal((await f.json('GET', root)).items[0].state, 'completed')
      assert.equal((await f.json('GET', route)).items[0].state, 'completed')
      assert.equal(
        (await f.json('GET', '/conversations/' + chat.id + '/messages')).messages.length,
        4,
      )
      const provider = await textProvider(t, () => ({ text: 'Synthetic title' }))
      await configurePlatformModel(f.json, provider.url, { suggestions: true })
      const messages = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
      await f.ctx.database.transaction(async (c) => {
        await c.query('SAVEPOINT message_samples')
        await c.query(
          `INSERT INTO conversation_messages(id,conversation_id,role,body)
           SELECT id,parent,role,'Synthetic sample' FROM unnest($1::uuid[],$2::uuid[],$3::text[]) AS samples(id,parent,role)`,
          [
            messages,
            [chat.id, chat.id, projection.conversationId, projection.conversationId],
            ['user', 'assistant', 'user', 'assistant'],
          ],
        )
        const queue = await c.query(
          'SELECT message_id FROM conversation_model_triggers WHERE message_id=ANY($1::uuid[])',
          [messages],
        )
        assert.deepEqual(
          new Set(queue.rows.map((row) => row.message_id)),
          new Set(messages.slice(0, 2)),
        )
        await c.query('ROLLBACK TO message_samples')
      })
      assert.equal(
        (
          await f.api('POST', internal + '/assistance', {
            requestId: randomUUID(),
            purpose: 'title',
            anchor: source.id,
          })
        ).status,
        404,
      )
    } finally {
      await worker.close()
    }
    assert.equal(f.privateRuns.length, 0)
  },
)

test(
  'Firefox creates one project assignment after a lost receipt and returns to the exact source message',
  { timeout: 110000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      staff = await f.staff('对话来源团队')
    const p = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '交付评审', goal: '核对成果', employeeIds: [staff.employee.id] },
    })
    const chat = await f.open(staff, p.id),
      message = (await f.send(chat.id, '这一项需要持续跟进')).reply
    const root = pathFor(chat.id, message.id)
    await staff.stop()
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      viewport: { width: 1312, height: 860 },
      locale: 'zh-CN',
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
    const navigation = { waitUntil: 'domcontentloaded' }
    const conversationPath = f.base + '/conversations/' + chat.id
    const [place, history, document] = await Promise.all([
      page.waitForResponse((r) => r.url() === conversationPath + '/context' && r.ok(), {
        timeout: 30000,
      }),
      page.waitForResponse(
        (r) => {
          const url = new URL(r.url())
          return (
            url.origin + url.pathname === conversationPath + '/messages' &&
            url.searchParams.get('after') === '0' &&
            r.ok()
          )
        },
        { timeout: 30000 },
      ),
      page.goto(f.base + '/#conversation=' + chat.id, { waitUntil: 'commit' }),
    ])
    assert.equal(document?.status(), 200, 'the platform served the workbench document')
    const target = await place.json()
    assert.equal(target.employee?.id, staff.employee.id)
    assert.equal(target.employee.projectId, p.id)
    assert.equal(target.canAssignFromMessage, true)
    assert.ok(
      (await history.json()).messages.some(
        (item) => item.id === message.id && item.role === 'assistant',
      ),
    )
    const selected = page.locator('[data-message-id="' + message.id + '"]')
    const button = selected.getByRole('button', { name: '新建任务', exact: true })
    await selected.hover()
    await button.click()
    const dialog = page.getByRole('dialog'),
      fields = dialog.locator('textarea')
    await dialog.getByRole('textbox').first().fill('取消草稿')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal((await f.json('GET', root)).total, 0)
    await button.click()
    await dialog.getByRole('textbox').first().fill('核对交办来源')
    await fields.first().fill('保持项目内办理')
    await fields.last().fill('提交一份核对结果')
    if (process.env.TELOA_UI_EVIDENCE)
      await dialog.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-dialogue-assignment.png'),
        animations: 'disabled',
      })
    const ids = []
    await page.route(f.base + root, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      ids.push(route.request().postDataJSON().requestId)
      if (ids.length === 1) {
        const response = await route.fetch()
        assert.ok(response.ok())
        await response.dispose()
        return route.abort('connectionreset')
      }
      return route.continue()
    })
    const submit = dialog.getByRole('button', { name: '创建任务', exact: true })
    await submit.click()
    await dialog.getByRole('alert').waitFor()
    await submit.click()
    await page.waitForURL((url) => url.hash.startsWith('#tasks?'), navigation)
    const entries = await f.json('GET', root),
      task = entries.items[0]
    assert.equal(entries.total, 1)
    assert.equal(ids.length, 2)
    assert.equal(ids[0], ids[1])
    const view = await f.json('GET', '/api/work/tasks/' + task.id)
    assert.equal(view.projectId, p.id)
    assert.equal(view.teamId, staff.team.id)
    assert.equal(view.briefKind, 'project')
    await page.getByRole('link', { name: '来源消息', exact: true }).click()
    await page.waitForURL(
      (url) => url.hash === '#conversation=' + chat.id + '&message=' + message.id,
      navigation,
    )
    await until(
      () => selected.evaluate((el) => el === el.ownerDocument.activeElement),
      Boolean,
      'focus on the assigned message',
    )
    await page.setViewportSize({ width: 390, height: 844 })
    const card = page.locator('[data-object-id="' + task.id + '"]')
    await card.getByRole('button', { name: /核对交办来源/ }).waitFor()
    assert.equal(await card.count(), 1)
    await card.getByRole('button').focus()
    await card.getByRole('button').press('Enter')
    await page.waitForURL((url) => url.hash.startsWith('#tasks?') && url.hash.includes(task.id))
    await page.getByRole('link', { name: '来源消息', exact: true }).click()
    await selected.waitFor()
    await button.click()
    await dialog.getByRole('link', { name: '核对交办来源' }).waitFor()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    const changed = await f.json('POST', '/api/projects/' + p.id + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'state', action: 'archive', reason: '归档项目' },
    })
    assert.ok(changed)
    const request = {
      requestId: randomUUID(),
      title: '新的',
      goal: '明确目标',
      criteria: '明确结果',
    }
    assert.equal((await f.api('POST', root, request)).status, 409)
    assert.equal((await f.json('GET', root)).total, 1)
  },
)
