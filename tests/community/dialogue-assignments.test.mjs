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
import { schedulePackage } from './schedule-package-fixture.mjs'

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

test(
  'two project dialogue assignees receive only the confirmed brief and retain separate task cards',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const source = schedulePackage('0 9 * * *')
    const pack = JSON.parse(source.document)
    const template = pack.resources.find((r) => r.kind === 'employee-template')
    template.title = 'A 班次负责人'
    pack.resources.push(
      { ...template, key: 'reviewer', title: 'B 项目复查员' },
      { ...template, key: 'outside', title: 'C 同团队外部员工' },
    )
    const workRuns = []
    const staff = await f.staff('资料核对团队', {
      source: { ...source, document: JSON.stringify(pack) },
      driver: async (turn) => {
        if (!turn.text.includes('\nWork context: ')) return '未选择的私人原文'
        const work = JSON.parse(turn.text.split('\nWork context: ')[1])
        workRuns.push(work)
        return JSON.stringify({
          action: 'submit',
          report: {
            title: '核对已提交',
            body: '已检查。',
            basis: work.source.basis,
            evidence: [],
            gaps: [],
          },
        })
      },
    })
    const primary = staff.employee
    const extra = staff.team.employees.filter((e) => e.id !== primary.id)
    const reviewer = extra.find((e) => e.name.startsWith('B '))
    const outsider = extra.find((e) => e.name.startsWith('C '))
    assert.equal(primary.name, 'A 班次负责人')
    const teamRoot = '/api/teams/' + staff.team.id
    const model = (await f.json('GET', teamRoot + '/readiness')).resources.find(
      (r) => r.id === primary.resourceId,
    ).bindings.model
    for (const employee of [reviewer, outsider]) {
      const account = await f.json('POST', '/api/accounts', {
        teamId: staff.team.id,
        kind: 'account',
        name: employee.name,
        settings: { principal: employee.name, secret: { mode: 'none' } },
      })
      const resource = teamRoot + '/resources/' + employee.resourceId
      await f.json('PUT', resource + '/bindings', { type: 'account', reference: account.id })
      await f.json('PUT', resource + '/bindings', { type: 'model', reference: model })
      await f.json('PUT', resource + '/enabled', { enabled: true })
    }
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: {
        title: '本次项目',
        goal: '检查已选公开资料',
        leaderId: primary.id,
        employeeIds: [primary.id, reviewer.id],
      },
    })
    const chat = await f.open(staff, project.id)
    const message = (await f.send(chat.id, '只留在原对话的输入')).reply
    const root = pathFor(chat.id, message.id)
    const path = root.replace(/\/tasks$/, '/task-batches')
    const candidates = await f.json('GET', path)
    assert.deepEqual(
      new Set(candidates.employees.map((e) => e.id)),
      new Set([primary.id, reviewer.id]),
    )
    assert.equal((await f.api('GET', path + '?asEmployee=' + primary.id)).status, 403)
    const goal = '只发送这段经确认的工作要求'
    const fields = {
      title: '双人复查',
      criteria: '分别提交报告',
      goal,
      teamId: staff.team.id,
      expectedRevision: candidates.revision,
    }
    assert.equal(
      (
        await f.api('POST', path, {
          ...fields,
          requestId: randomUUID(),
          employeeIds: [primary.id, outsider.id],
        })
      ).status,
      404,
    )
    assert.equal((await f.json('GET', root)).total, 0)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(15000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#conversation=' + chat.id, { waitUntil: 'domcontentloaded' })
    const sourceRow = page.locator('[data-message-id="' + message.id + '"]')
    await sourceRow.hover()
    await sourceRow.getByRole('button', { name: '新建任务', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('交给同团队多位员工', { exact: true }).click()
    await dialog.getByRole('checkbox', { name: primary.name, exact: true }).check()
    await dialog.getByRole('checkbox', { name: reviewer.name, exact: true }).check()
    assert.equal(
      await dialog.getByRole('checkbox', { name: outsider.name, exact: true }).count(),
      0,
    )
    await dialog.getByRole('textbox').first().fill(fields.title)
    await dialog.locator('textarea').first().fill(goal)
    await dialog.locator('textarea').last().fill(fields.criteria)
    const sent = []
    let lookup = 0,
      confirmed
    await page.route(f.base + path, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      sent.push(route.request().postDataJSON())
      const response = await route.fetch()
      assert.ok(response.ok(), await response.text())
      confirmed = await response.json()
      await response.dispose()
      return route.abort('connectionreset')
    })
    await page.route(f.base + path + '/*', async (route) => {
      lookup++
      return route.continue()
    })
    const save = dialog.getByRole('button', { name: '创建任务', exact: true })
    await save.click()
    await dialog.getByRole('alert').waitFor()
    await save.click()
    await dialog.getByText('已交办，任务分别办理和验收。', { exact: true }).waitFor()
    assert.equal(sent.length, 1)
    assert.equal(lookup, 1)
    assert.equal((await f.json('GET', root)).total, 2)
    assert.deepEqual(await f.json('POST', path, sent[0]), confirmed)
    assert.equal((await f.api('GET', path + '/' + randomUUID())).status, 404)
    await page.keyboard.press('Escape')
    for (const { taskId, employeeId } of confirmed.tasks) {
      await page.locator('[data-object-id="' + taskId + '"]').waitFor()
      const projection = await f.json('GET', '/api/work/tasks/' + taskId)
      assert.deepEqual(
        [projection.projectId, projection.sourceMessageId, projection.employeeId],
        [project.id, message.id, employeeId],
      )
    }
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      for (const { taskId } of confirmed.tasks)
        await until(
          () => f.json('GET', teamRoot + '/assignments/' + taskId),
          (task) => task.state === 'awaiting-review',
          'one report per employee',
        )
      assert.deepEqual(
        new Set(workRuns.map((turn) => turn.employeeId)),
        new Set([primary.id, reviewer.id]),
      )
      assert.ok(workRuns.every((turn) => turn.source.goal === goal))
      assert.doesNotMatch(JSON.stringify(workRuns), /未选择的私人原文|只留在原对话的输入/)
    } finally {
      await worker.close()
    }

    const assistant = await f.json('POST', '/conversations/assistant', {})
    const context = '/conversations/' + assistant.id + '/context'
    const place = await f.json('GET', context)
    await f.json('POST', context, {
      requestId: randomUUID(),
      expectedRevision: place.revision,
      change: { kind: 'team', teamId: staff.team.id },
    })
    const question = (await f.send(assistant.id, '保留私人附件以外的文本')).reply
    const privatePath = pathFor(assistant.id, question.id).replace(/\/tasks$/, '/task-batches')
    const targets = await f.json('GET', privatePath)
    assert.equal(targets.teamId, staff.team.id)
    assert.deepEqual(
      new Set(targets.employees.map((employee) => employee.id)),
      new Set([primary.id, reviewer.id, outsider.id]),
    )
    const batch = { ...fields, requestId: randomUUID(), employeeIds: [reviewer.id, outsider.id] }
    assert.equal(
      (await f.api('POST', privatePath, { ...batch, expectedRevision: place.revision })).status,
      409,
    )
    const accepted = await f.json('POST', privatePath, {
      ...batch,
      expectedRevision: targets.revision,
    })
    for (const { employeeId, taskId } of accepted.tasks) {
      const work = await f.json('GET', '/api/work/tasks/' + taskId)
      assert.deepEqual(
        [work.projectId, work.sourceMessageId, work.employeeId],
        [null, question.id, employeeId],
      )
    }
  },
)

test(
  'task details prepare a scoped draft and sending rechecks the recipient’s task access',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const staff = await f.staff('资料整理团队')
    const remaining = await f.staff('项目管理团队')
    const outsider = await f.open(remaining)
    const settings = {
      title: '确认草稿来源',
      goal: '核对本周任务',
      employeeIds: [staff.employee.id, remaining.employee.id],
      leaderId: remaining.employee.id,
    }
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: settings,
    })
    const projectPath = '/api/projects/' + project.id
    const task = await f.json('POST', projectPath + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: staff.employee.id,
      title: '核对数据草稿',
      goal: '只带入已选目标',
      criteria: '未选择的验收内容',
    })
    const path = '/api/work/tasks/' + task.taskId + '/dialogue-drafts'
    assert.deepEqual(
      (await f.json('GET', path)).employees.map((e) => e.id),
      [staff.employee.id],
    )
    assert.equal((await f.api('GET', path + '?asEmployee=' + staff.employee.id)).status, 403)
    const denied = await f.api('POST', path, {
      requestId: randomUUID(),
      conversationId: outsider.id,
      fields: ['goal'],
    })
    assert.equal(denied.status, 404)
    const home = await f.json('POST', '/conversations/assistant', {})
    const homePath = '/conversations/' + home.id
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(16000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const composer = page.locator('[data-composer-input]')
    await page.goto(f.base + '/#conversation=' + home.id, { waitUntil: 'domcontentloaded' })
    await composer.fill('原来未发送的文字')
    const taskPage = f.base + '/#tasks?item=' + task.taskId + '&team=' + staff.team.id
    await page.goto(taskPage, { waitUntil: 'domcontentloaded' })
    const dialog = page.getByRole('dialog', { name: '准备对话草稿', exact: true })
    const start = page.getByRole('button', { name: '准备对话草稿', exact: true })
    const open = dialog.getByRole('button', { name: '打开草稿', exact: true })
    const send = page.getByRole('button', { name: '发送消息', exact: true })
    await start.click()
    await dialog.getByRole('checkbox', { name: '任务名称', exact: true }).uncheck()
    await dialog.getByRole('checkbox', { name: '工作目标', exact: true }).check()
    await open.click()
    await dialog.getByRole('button', { name: '追加到原草稿', exact: true }).click()
    await page.waitForURL((u) => u.hash.includes(home.id))
    await composer.waitFor()
    assert.match(await composer.textContent(), /原来未发送的文字.*只带入已选目标/s)
    assert.doesNotMatch(await composer.textContent(), /未选择的验收内容|核对数据草稿/)
    assert.deepEqual((await f.json('GET', homePath + '/messages')).messages, [])
    const [sent] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === f.base + homePath + '/messages' && r.request().method() === 'POST',
      ),
      send.click(),
    ])
    assert.ok(sent.ok(), await sent.text())
    const body = sent.request().postDataJSON()
    assert.equal(body.taskDraftIds.length, 1)
    const accepted = await f.json('GET', homePath + '/message-requests/' + body.requestId)
    assert.deepEqual(accepted.taskDraftIds, body.taskDraftIds)
    await until(
      () => f.json('GET', homePath + '/messages'),
      (state) => state.latestExecution?.state === 'completed',
      'assistant receives the chosen task details',
    )

    await page.goto(taskPage, { waitUntil: 'domcontentloaded' })
    await start.click()
    await dialog.getByLabel('接收对话').selectOption(staff.employee.id)
    await dialog.getByRole('checkbox', { name: '验收标准', exact: true }).check()
    await open.click()
    const ordinary = await f.open(staff)
    await page.waitForURL((u) => u.hash.includes(ordinary.id))
    await composer.waitFor()
    assert.match(await composer.textContent(), /未选择的验收内容/)
    const current = await f.json('GET', projectPath)
    await f.json('POST', projectPath + '/changes', {
      requestId: randomUUID(),
      expectedRevision: current.revision,
      change: { kind: 'settings', fields: { ...settings, employeeIds: [remaining.employee.id] } },
    })
    const employeePath = '/conversations/' + ordinary.id + '/messages'
    const [rejected] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === f.base + employeePath && r.request().method() === 'POST',
      ),
      send.click(),
    ])
    assert.equal(rejected.status(), 409)
    assert.equal((await rejected.json()).error, 'task_draft_source_changed')
    assert.match(await composer.textContent(), /未选择的验收内容/)
    assert.deepEqual((await f.json('GET', employeePath)).messages, [])
    assert.deepEqual(f.seen, [])
  },
)
