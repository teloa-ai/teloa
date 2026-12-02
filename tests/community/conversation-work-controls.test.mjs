import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import {
  assistantReportCapability,
  chatCapability,
  publicIdentity,
  workspaceCapability,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

async function readHostNotice(page) {
  const notice = page
    .locator('[data-conversation-place] details')
    .filter({ hasText: '此环境与 Teloa 平台在同一台电脑' })
  await notice.locator('p').waitFor()
  await notice.locator('summary').click()
  await notice.locator('p').waitFor({ state: 'hidden' })
}

test(
  'replacing a team default leaves already assigned employee work pinned to the original environment',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const staff = await f.staff('Synthetic dispatch group', {
      driver: async () => {
        throw Error('The retired Node must not receive work')
      },
    })
    const team = '/api/teams/' + staff.team.id
    await until(
      async () =>
        (
          await f.ctx.database.pool.query('SELECT profile FROM node_bindings WHERE node_id=$1', [
            staff.node,
          ])
        ).rows[0]?.profile,
      (profile) => !!profile?.directory,
      'initial team profile',
    )
    const assign = async (title) => {
      const { teams } = await f.json('GET', '/api/teams')
      const { lifecycleRevision } = teams.find((row) => row.id === staff.team.id)
      return f.json('POST', team + '/assignments/manual', {
        requestId: randomUUID(),
        expectedRevision: lifecycleRevision,
        employeeId: staff.employee.id,
        title,
        goal: 'Check a synthetic record',
        criteria: 'Submit a short result',
      })
    }
    const original = await assign('Original assignment')
    await f.json('DELETE', '/api/nodes/' + staff.node)
    await staff.stop()
    const directory = join(await realpath(f.dir), 'replacement')
    await mkdir(directory)
    const journal = new NodeJournal(':memory:')
    const pairing = await f.json('POST', '/api/nodes', {
      nodeKey: publicIdentity(journal.key),
      teamId: staff.team.id,
    })
    assert.notEqual(pairing.binding.environmentId, staff.environment)
    const visits = []
    const node = new TeloaNode(
      journal,
      pairing,
      async (turn) => {
        const context = JSON.parse(turn.text.split('\nWork context: ')[1])
        visits.push({ title: context.work, directory: turn.workspace })
        return JSON.stringify({
          action: 'submit',
          report: {
            title: 'Synthetic report',
            body: 'Done',
            basis: context.source.basis,
            evidence: [],
            gaps: [],
          },
        })
      },
      undefined,
      { kind: 'container', name: 'replacement', directory },
    )
    const abort = new AbortController(),
      ready = Promise.withResolvers()
    const loop = node.connect(f.endpoint, ready.resolve, abort.signal)
    t.after(async () => {
      abort.abort()
      try {
        await loop
      } finally {
        await node.stop()
        journal.close()
      }
    })
    await Promise.race([ready.promise, loop])
    await until(
      async () =>
        (
          await f.ctx.database.pool.query(
            "SELECT profile->>'directory' AS directory FROM node_bindings WHERE node_id=$1",
            [pairing.binding.nodeId],
          )
        ).rows[0],
      (row) => row?.directory === directory,
      'replacement profile',
    )
    const later = await assign('New assignment')
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      await until(
        () => f.json('GET', team + '/assignments/' + later.taskId),
        (r) => r.state === 'awaiting-review',
        'new work reaches the replacement',
      )
      assert.deepEqual(visits, [{ title: 'New assignment', directory }])
      const { rows } = await f.ctx.database.pool.query(
        'SELECT employee_environment,employee_directory FROM work_assignments WHERE task_id=$1',
        [original.taskId],
      )
      assert.deepEqual(rows, [
        { employee_environment: staff.environment, employee_directory: await realpath(f.dir) },
      ])
      assert.ok(
        (await f.json('GET', team + '/assignments/' + original.taskId + '/runs')).turns.every(
          (turn) => turn.nodeId !== pairing.binding.nodeId && turn.issuedAt === null,
        ),
      )
    } finally {
      await worker.close()
    }
  },
)

test(
  'changing a private task environment creates separate work and leaves the original execution and report readable',
  { timeout: 120000 },
  async (t) => {
    const f = await pairedEnvironments(t, async (turn) => {
      const raw = turn.text.split('\nWork context: ')[1]
      if (!raw) return '这是合成交办来源。'
      const work = JSON.parse(raw)
      return JSON.stringify({
        action: 'submit',
        report: {
          title: work.title,
          body: '合成结果。',
          basis: work.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    await f.json('POST', f.root + '/messages', { requestId: randomUUID(), text: '确认抽样工作' })
    const { messages } = await until(
      () => f.json('GET', f.root + '/messages'),
      (state) => state.messages.some((m) => m.role === 'assistant'),
      'confirmed source',
    )
    const source = messages.find((m) => m.role === 'assistant')
    const context = await f.json('GET', f.root + '/context')
    const { taskId, teamId } = await f.json('POST', f.root + '/messages/' + source.id + '/tasks', {
      requestId: randomUUID(),
      title: '核对样品',
      goal: '按同一个目标核对',
      criteria: '提交可验收的结果',
      place: {
        revision: context.revision,
        environmentId: f.personal.id,
        directory: f.personal.directory,
      },
    })
    const task = (id) => '/api/work/tasks/' + id
    const assigned = (id) => '/api/teams/' + teamId + '/assignments/' + id
    const path = task(taskId) + '/environment-copies'
    assert.equal(
      (
        await f.api('POST', path, {
          requestId: randomUUID(),
          environmentId: f.personal.id,
          directory: null,
        })
      ).status,
      409,
    )
    assert.equal(
      (
        await f.api('POST', path, {
          requestId: randomUUID(),
          environmentId: randomUUID(),
          directory: null,
        })
      ).status,
      404,
    )
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      await until(
        () => f.json('GET', assigned(taskId)),
        (r) => r.state === 'awaiting-review',
        'original report',
      )
      const originalReport = await f.json('GET', assigned(taskId) + '/delivery/versions/1')
      const originalExecution = (await f.json('GET', task(taskId) + '/executions')).items[0]
      const browser = await firefox.launch()
      t.after(() => browser.close())
      const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
      assert.ok(
        (
          await page.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      let sent,
        accepted,
        posts = 0
      await page.route('**' + path, async (route) => {
        posts++
        sent = route.request().postDataJSON()
        const result = await route.fetch()
        assert.ok(result.ok(), await result.text())
        accepted = await result.json()
        return route.fulfill({ status: 503, json: { error: 'lost_reply' } })
      })
      await page.goto(f.base + '/#tasks?item=' + taskId)
      const label = '在另一执行环境新建关联任务'
      await page.getByRole('button', { name: label, exact: true }).click()
      const dialog = page.getByRole('dialog', { name: label, exact: true })
      await dialog.getByRole('combobox').selectOption(f.container.id)
      await dialog.getByRole('textbox').fill(f.container.project)
      await dialog.getByRole('button', { name: '确认新建关联任务', exact: true }).click()
      await dialog.getByRole('alert').waitFor()
      await dialog.getByRole('button', { name: '核对未完成请求', exact: true }).click()
      await dialog.getByRole('link', { name: /打开关联任务/ }).click()
      await page.waitForURL((u) => u.hash.includes(accepted.taskId))
      assert.equal(
        await page.getByRole('link', { name: '查看原任务', exact: true }).getAttribute('href'),
        '#tasks?item=' + taskId,
      )
      assert.equal(posts, 1)
      assert.deepEqual(await f.json('POST', path, sent), accepted)
      assert.equal(
        (await f.api('POST', path, { ...sent, environmentId: f.personal.id })).status,
        409,
      )
      const next = await until(
        () => f.json('GET', assigned(accepted.taskId)),
        (r) => r.state === 'awaiting-review',
        'linked task report',
      )
      assert.equal(next.previousTaskId, taskId)
      assert.notEqual(next.brief.id, (await f.json('GET', assigned(taskId))).brief.id)
      assert.equal(next.brief.goal, '按同一个目标核对')
      assert.equal(next.brief.criteria, '提交可验收的结果')
      const newExecution = (await f.json('GET', task(next.taskId) + '/executions')).items[0]
      assert.notEqual(newExecution.id, originalExecution.id)
      assert.equal(originalExecution.nodeId, f.personal.nodeId)
      assert.equal(newExecution.nodeId, f.container.nodeId)
      const configured = await f.json(
        'GET',
        task(next.taskId) + '/executions/' + newExecution.id + '/configuration',
      )
      assert.equal(configured.directory, f.container.project)
      assert.equal(
        (await f.json('GET', assigned(taskId) + '/delivery/versions/1')).id,
        originalReport.id,
      )
      assert.equal((await f.json('GET', assigned(taskId))).state, 'awaiting-review')
    } finally {
      await worker.close()
    }
  },
)

test(
  'the original assistant dock recovers one pause and checks an issued turn without repeating the work',
  { timeout: 120000 },
  async (t) => {
    const visits = []
    const f = await pairedEnvironments(t, async (turn) => {
      const raw = turn.text.split('\nWork context: ')[1]
      if (!raw) return '两项工作可分别交办。'
      const brief = JSON.parse(raw)
      visits.push(brief.title)
      if (brief.title === '核对第二项') throw Error('Synthetic interruption after issue')
      return JSON.stringify({
        action: 'submit',
        report: {
          title: brief.title,
          body: '已核对合成数据。',
          basis: brief.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    await f.json('POST', f.root + '/context', {
      expectedRevision: 0,
      requestId: randomUUID(),
      change: { kind: 'environment', environmentId: f.personal.id },
    })
    await f.json('POST', f.root + '/messages', { requestId: randomUUID(), text: '核对两项工作' })
    const { messages } = await until(
      () => f.json('GET', f.root + '/messages'),
      (r) => r.messages.some((m) => m.role === 'assistant'),
      'the private assistant has replied',
    )
    const source =
      f.root + '/messages/' + messages.find((m) => m.role === 'assistant').id + '/tasks'
    const assign = (title) =>
      f.json('POST', source, {
        requestId: randomUUID(),
        title,
        goal: '核对合成记录',
        criteria: '写明核对结果',
        place: { revision: 1, environmentId: f.personal.id, directory: f.personal.directory },
      })
    const first = await assign('核对第一项'),
      second = await assign('核对第二项')
    const cards = () => f.json('GET', f.root + '/task-cards?scope=conversation')
    assert.deepEqual(
      (await cards()).items.map((item) => item.assignmentAction.kind),
      ['pause', 'pause'],
    )
    const taskPath = (task) => '/api/teams/' + task.teamId + '/assignments/' + task.taskId
    const control = taskPath(first) + '/control'
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const pauses = []
    await page.route('**' + control, async (route) => {
      const input = route.request().postDataJSON()
      if (input.action !== 'pause') return route.continue()
      pauses.push(input)
      const response = await route.fetch()
      assert.ok(response.ok())
      if (pauses.length === 1) return route.fulfill({ status: 503, json: { error: 'lost_reply' } })
      return route.fulfill({ response })
    })
    await page.goto(f.base + '/#conversation=' + f.conversation.id, {
      waitUntil: 'domcontentloaded',
    })
    await readHostNotice(page)
    const dock = page.getByRole('region', { name: '本会话交办', exact: true })
    const card = (task) => dock.locator('[data-dock-task="' + task.taskId + '"]')
    const one = card(first),
      two = card(second)
    const expand = () => dock.getByRole('button', { name: '展开', exact: true }).click()
    async function submit(origin, label, note) {
      await origin.getByRole('button', { name: label, exact: true }).click()
      const form = origin.locator('form')
      await form.getByRole('textbox', { name: '操作原因' }).fill(note)
      await form.getByRole('button', { name: label, exact: true }).click()
    }
    await expand()
    const lost = page.waitForResponse((r) => r.url() === f.base + control && r.status() === 503)
    await submit(one, '停止剩余工作', '先核对本项的范围')
    await lost
    assert.equal((await f.json('GET', taskPath(first))).state, 'paused')
    assert.equal((await f.json('GET', taskPath(second))).state, 'pending')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expand()
    const recover = one.getByRole('button', { name: '核对未完成请求' })
    assert.equal(await two.getByRole('button', { name: '核对未完成请求' }).count(), 0)
    await recover.click()
    await recover.waitFor({ state: 'detached' })
    assert.equal(pauses.length, 1)
    const saved = await f.ctx.database.pool.query(
      'SELECT request_id FROM work_delivery_requests WHERE task_id=$1 AND command=$2',
      [first.taskId, 'pause'],
    )
    assert.deepEqual(saved.rows, [{ request_id: pauses[0].requestId }])
    await submit(one, '继续任务', '已核对范围')
    await one.getByRole('button', { name: '停止剩余工作' }).waitFor()
    assert.deepEqual(visits, [])

    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      const results = await until(
        cards,
        (r) =>
          r.items.some((item) => item.id === first.taskId && item.state === 'awaiting-review') &&
          r.items.some(
            (item) => item.id === second.taskId && item.assignmentAction.kind === 'reconcile',
          ),
        'the completed and interrupted reports have different actions',
      )
      assert.equal(
        results.items.find((item) => item.id === first.taskId).assignmentAction.kind,
        'none',
      )
      const execution = results.items.find((item) => item.id === second.taskId).assignmentAction
        .executionId
      assert.ok(execution)
      const report = await f.json('GET', taskPath(first) + '/delivery/versions/1')
      assert.deepEqual(results.items.find((item) => item.id === first.taskId).latestReport, {
        id: report.id,
        version: 1,
        status: 'submitted',
      })
      assert.equal(results.items.find((item) => item.id === second.taskId).latestReport, undefined)
      assert.equal(await two.locator('summary').filter({ hasText: '查看结果' }).count(), 0)
      const disclosure = one.locator('summary').filter({ hasText: '查看结果' })
      await disclosure.click()
      await one.getByText('已核对合成数据。', { exact: true }).waitFor()
      await disclosure.click()
      const link = two.getByRole('link', { name: '核对原执行' })
      await link.waitFor()
      assert.equal(await two.getByRole('button', { name: '重试未完成的工作' }).count(), 0)
      await link.click()
      await page.waitForURL(
        (url) =>
          url.hash ===
          '#tasks?team=' +
            second.teamId +
            '&item=' +
            second.taskId +
            '&section=executions&execution=' +
            execution,
      )
      await page.locator('[data-execution-detail="' + execution + '"]').waitFor()
      const original = '/api/work/tasks/' + second.taskId + '/executions?execution=' + execution
      assert.deepEqual(
        (await f.json('GET', original)).items.map((row) => row.id),
        [execution],
      )
      assert.equal((await f.api('GET', original.replace(second.taskId, first.taskId))).status, 404)
      assert.equal((await f.api('GET', original + '&before=' + execution)).status, 400)
      assert.equal((await f.api('GET', original + '&asEmployee=' + randomUUID())).status, 403)
      assert.equal((await f.api('GET', original, undefined, '')).status, 401)
      const attempt = await f.api('POST', taskPath(second) + '/control', {
        requestId: randomUUID(),
        action: 'resume',
        reason: '复验受阻状态下的直接请求',
      })
      assert.equal(attempt.status, 409)
      assert.equal((await attempt.json()).error, 'turn_needs_reconciliation')
      const runs = (await f.json('GET', taskPath(second) + '/runs')).turns
      assert.equal(runs.length, 1)
      assert.equal(runs[0].status, 'blocked')
      assert.ok(runs[0].issuedAt)
      assert.deepEqual(visits.sort(), ['核对第一项', '核对第二项'])
      const unknown = page.waitForResponse(
        (r) =>
          r.url() === f.base + '/api/work/tasks/' + second.taskId + '/executions?execution=' &&
          r.status() === 404,
      )
      await page.goto(
        f.base +
          '/#tasks?team=' +
          second.teamId +
          '&item=' +
          second.taskId +
          '&section=executions&execution=',
      )
      await unknown
      assert.equal(await page.locator('[data-execution-detail]').count(), 0)
    } finally {
      await worker.close()
    }
  },
)

test(
  'after a preflight refusal the dock retries the original assignment when its Node supports the selected model policy',
  { timeout: 95000 },
  async (t) => {
    const f = await pairedEnvironments(t, async () => '已读合成编号。')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    await f.json('POST', f.root + '/context', {
      expectedRevision: 0,
      requestId: randomUUID(),
      change: { kind: 'environment', environmentId: f.personal.id },
    })
    await f.json('POST', f.root + '/messages', { requestId: randomUUID(), text: '核对一个编号' })
    const { messages } = await until(
      () => f.json('GET', f.root + '/messages'),
      (r) => r.messages.some((m) => m.role === 'assistant'),
      'private source message',
    )
    await f.personal.stop()
    const journal = new NodeJournal(join(f.dir, 'personal.sqlite'))
    let closeNode
    t.after(async () => {
      try {
        await closeNode?.()
      } finally {
        journal.close()
      }
    })
    const older = await openPeer(f.endpoint, f.personal.pairing, journal.key, {
      capabilities: [chatCapability, workspaceCapability, assistantReportCapability],
    })
    closeNode = older.stop
    const settings = await f.json('GET', '/api/settings/models')
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: settings.revision,
      preferences: {
        ...settings.preferences,
        backoff: { maxRetries: 1, initialDelayMs: 150, maxDelayMs: 200 },
      },
    })
    const { taskId, teamId } = await f.json(
      'POST',
      f.root + '/messages/' + messages[0].id + '/tasks',
      {
        requestId: randomUUID(),
        title: '核对原编号',
        goal: '读取指定样品',
        criteria: '写明编号',
        place: { revision: 1, environmentId: f.personal.id, directory: f.personal.directory },
      },
    )
    const root = '/api/teams/' + teamId + '/assignments/' + taskId
    const first = await until(
      () => f.json('GET', root + '/runs'),
      (r) => r.turns.some((u) => u.status === 'blocked'),
      'unissued task refused during preparation',
    )
    assert.equal(first.turns.length, 1)
    assert.equal(first.turns[0].issuedAt, null)
    assert.equal(first.turns[0].reason, 'node_model_capability_required')
    await older.stop()
    closeNode = undefined
    let calls = 0
    const node = new TeloaNode(
      journal,
      f.personal.pairing,
      async (turn) => {
        const brief = JSON.parse(turn.text.split('\nWork context: ')[1])
        assert.equal(brief.title, '核对原编号')
        calls++
        turn.onSession(randomUUID())
        return JSON.stringify({
          action: 'submit',
          report: {
            title: brief.title,
            body: '合成样品编号为七。',
            basis: brief.basis,
            evidence: [],
            gaps: [],
          },
        })
      },
      undefined,
      { name: 'personal', directory: f.personal.directory, kind: 'computer', platformHost: true },
    )
    const ready = Promise.withResolvers(),
      abort = new AbortController()
    const connected = node.connect(f.endpoint, ready.resolve, abort.signal)
    closeNode = async () => {
      abort.abort()
      try {
        await connected
      } finally {
        await node.stop()
      }
    }
    await Promise.race([ready.promise, connected])
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#conversation=' + f.conversation.id, {
      waitUntil: 'domcontentloaded',
    })
    await readHostNotice(page)
    const dock = page.getByRole('region', { name: '本会话交办' })
    await dock.getByRole('button', { name: '展开', exact: true }).click()
    const card = dock.locator('[data-dock-task="' + taskId + '"]')
    assert.equal(await card.getByRole('link', { name: '核对原执行' }).count(), 0)
    await card.getByRole('button', { name: '重试未完成的工作' }).click()
    const form = card.locator('form')
    await form.getByRole('textbox', { name: '操作原因' }).fill('原环境已支持本次模型设置')
    const response = page.waitForResponse(
      (r) => r.url() === f.base + root + '/control' && r.request().method() === 'POST',
    )
    await form.getByRole('button', { name: '重试未完成的工作' }).click()
    assert.equal((await response).status(), 200)
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      const final = await until(
        () => f.json('GET', root + '/runs'),
        (r) => r.turns.some((u) => u.status === 'done'),
        'the same task received its report',
      )
      assert.equal(final.turns.length, 2)
      assert.equal(final.turns.find((u) => u.id === first.turns[0].id).issuedAt, null)
      assert.equal(final.turns.filter((u) => u.issuedAt).length, 1)
      assert.equal(calls, 1)
      const report = await f.json('GET', root + '/delivery/versions/1')
      assert.equal(report.report.body, '合成样品编号为七。')
      assert.deepEqual(
        (await f.json('GET', f.root + '/task-cards?scope=conversation')).items.map(
          (item) => item.id,
        ),
        [taskId],
      )
    } finally {
      await worker.close()
    }
  },
)
