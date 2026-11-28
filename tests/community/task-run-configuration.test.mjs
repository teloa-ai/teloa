import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'the original task input and issued settings stay with each run after a revision and an offline read retry',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const issued = []
    const staff = await f.staff('交付小组', {
      driver: async (turn) => {
        const raw = turn.text.split('\nWork context: ')[1]
        if (!raw) return '私人消息'
        const input = JSON.parse(raw)
        issued.push({ input, model: turn.model.name })
        return JSON.stringify({
          action: 'submit',
          report: {
            title: '核对记录',
            body: '第 ' + issued.length + ' 轮的编号核对结果。',
            basis: input.source.basis,
            evidence: [],
            gaps: [],
          },
        })
      },
    })
    const chat = await f.open(staff)
    const source = (await f.send(chat.id, '仅限对话的私人内容')).reply
    const route = '/conversations/' + chat.id + '/messages/' + source.id + '/tasks'
    const first = { title: '第一次编号核对', goal: '查对两个编号', criteria: '列出核对结果' }
    const { taskId } = await f.json('POST', route, { requestId: randomUUID(), ...first })
    const taskPath = '/api/work/tasks/' + taskId
    const delivery = '/api/teams/' + staff.team.id + '/assignments/' + taskId + '/delivery'
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    t.after(() => worker.close())
    const awaitReport = (version) =>
      until(
        () => f.api('GET', delivery + '/versions/' + version).then((r) => (r.ok ? r.json() : null)),
        Boolean,
        'employee report v' + version,
      )
    const initial = await awaitReport(1)
    const [{ id: one }] = (await f.json('GET', taskPath + '/executions')).items
    const url = (id) => taskPath + '/executions/' + id + '/configuration'
    const original = await f.json('GET', url(one))
    assert.equal(original.title, first.title)
    assert.deepEqual(original.settings, {
      goal: first.goal,
      criteria: first.criteria,
      model: staff.model,
    })
    assert.equal(issued[0].input.source.goal, original.settings.goal)
    assert.equal(issued[0].model, original.settings.model)
    assert.equal(original.directory, await realpath(f.dir))
    assert.ok(Number.isFinite(Date.parse(original.issuedAt)))
    assert.deepEqual(Object.keys(original).sort(), [
      'directory',
      'executionId',
      'files',
      'issuedAt',
      'messageId',
      'settings',
      'title',
    ])
    assert.deepEqual(original.files, [])
    assert.doesNotMatch(
      JSON.stringify(original),
      /私人消息|仅限对话|127\.0\.0\.1|ownerInstructions|secret|Work context/,
    )
    for (const [path, code] of [
      [url(one) + '?asEmployee=' + staff.employee.id, 403],
      [url(randomUUID()), 404],
      [url(one).replace(taskId, randomUUID()), 404],
      [url(source.executionId), 404],
    ])
      assert.equal((await f.api('GET', path)).status, code)
    assert.equal((await f.api('GET', url(one), undefined, '')).status, 401)
    // Simulate a later task title independently of the recorded input message.
    const nextTitle = '补交两个编号'
    await f.ctx.database.pool.query('UPDATE work_tasks SET title=$2 WHERE id=$1', [
      taskId,
      nextTitle,
    ])
    await f.json('POST', delivery + '/commands', {
      requestId: randomUUID(),
      action: 'review',
      decision: 'return',
      version: 1,
      reportId: initial.id,
      reason: '请补上两个编号',
    })
    const revisedReport = await awaitReport(2)
    const two = (await f.json('GET', taskPath + '/executions')).items.find((r) => r.id !== one).id
    const second = await f.json('GET', url(two))
    assert.equal(second.title, nextTitle)
    assert.notEqual(second.messageId, original.messageId)
    assert.deepEqual(await f.json('GET', url(one)), original)
    await staff.stop()
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(15000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    let checks = 0
    let offline = true
    await page.route(f.base + url(one), async (r) => {
      checks++
      assert.equal(r.request().method(), 'GET')
      if (offline)
        return r.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'temporarily_unavailable' }),
        })
      return r.continue()
    })
    await page.goto(f.base + '/#tasks?item=' + taskId + '&section=executions', {
      waitUntil: 'domcontentloaded',
    })
    const toggle = (id) => page.locator('[data-execution-id="' + id + '"]')
    const detail = (id) => page.locator('[data-execution-detail="' + id + '"]')
    const settings = (id) => detail(id).locator('summary').filter({ hasText: '查看本次运行配置' })
    assert.equal(checks, 0)
    await toggle(one).click()
    const retry = detail(one).getByRole('button', { name: '重试', exact: true })
    await retry.waitFor()
    const failedChecks = checks
    const checking = f.holdSuccessfulResponses('GET', url(one))
    offline = false
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await t.waitFor(() => assert.ok(checking.count() > 0), { timeout: 15000 })
      assert.ok(
        await retry.isVisible(),
        'the failed read stays actionable while refreshing this run',
      )
      await retry.click()
      await t.waitFor(() => assert.ok(checking.count() >= 2), { timeout: 15000 })
    } finally {
      checking.release()
    }
    const old = detail(one).locator('[data-run-input="' + original.messageId + '"]')
    await old.getByText(first.goal, { exact: true }).waitFor()
    assert.equal(await old.getByText(first.criteria, { exact: true }).isVisible(), false)
    await settings(one).press('Enter')
    await old.getByText(first.title, { exact: true }).waitFor()
    assert.match(await old.innerText(), /查对两个编号/)
    assert.ok(checks > failedChecks)
    await page.route(f.base + url(two), (route) => route.fulfill({ json: original }))
    await toggle(two).click()
    assert.equal(await old.count(), 0)
    const retryCurrent = detail(two).getByRole('button', { name: '重试', exact: true })
    await retryCurrent.waitFor()
    assert.equal(await detail(two).locator('[data-run-input]').count(), 0)
    await page.unroute(f.base + url(two))
    await retryCurrent.click()
    assert.equal(await settings(two).evaluate((s) => s.parentElement.open), false)
    await settings(two).press('Space')
    const current = detail(two).locator('[data-run-input="' + second.messageId + '"]')
    await current.getByText(nextTitle, { exact: true }).waitFor()
    assert.doesNotMatch(await current.innerText(), /第一次编号核对|私人消息/)
    // Previously issued turns do not gain settings from today's task or model.
    await f.ctx.database.pool.query(
      'UPDATE work_turns SET public_settings=NULL WHERE execution_id=$1',
      [one],
    )
    await toggle(one).click()
    await old.getByText(first.title, { exact: true }).waitFor()
    await settings(one).press('Enter')
    assert.equal(await old.getByText(first.criteria, { exact: true }).count(), 0)
    assert.equal(issued.length, 2)

    // A copied execution link must never open the other run of the same task.
    const pinned = taskPath + '/executions?execution=' + one
    const otherRun = await f.json('GET', taskPath + '/executions?execution=' + two)
    let wrong = otherRun
    const reads = []
    await page.route(f.base + pinned, (route) => {
      reads.push(route.request().method())
      return wrong ? route.fulfill({ json: wrong }) : route.continue()
    })
    await page.goto(f.base + '/#tasks?item=' + taskId + '&section=executions&execution=' + one, {
      waitUntil: 'commit',
    })
    const runs = page.getByRole('region', { name: '执行过程', exact: true })
    await runs.locator('[data-execution-id], [role="alert"]').first().waitFor()
    assert.equal(await runs.locator('[data-execution-id]').count(), 0)
    wrong = null
    await runs.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await toggle(one).waitFor()
    await detail(one).waitFor()
    assert.equal(await toggle(two).count(), 0)
    assert.ok(reads.length >= 2 && reads.every((method) => method === 'GET'))

    const list = f.base + taskPath + '/executions'
    await page.route(list, (route) =>
      route.fulfill({ json: { ...otherRun, taskId: randomUUID() } }),
    )
    await page.goto(f.base + '/#tasks?item=' + taskId + '&section=executions', {
      waitUntil: 'commit',
    })
    await runs.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' }).waitFor()
    assert.equal(await runs.locator('[data-execution-id]').count(), 0)
    await page.unroute(list)
    await runs.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await toggle(one).waitFor()
    await toggle(two).waitFor()

    // A historical run must keep its original report and allow read-only recovery in place.
    const reportUrl = f.base + delivery + '/versions/1'
    let reply = { ...revisedReport, id: initial.id }
    const reportReads = []
    await page.route(reportUrl, (route) => {
      reportReads.push(route.request().method())
      if (reply === undefined) return route.continue()
      return reply === null ? route.fulfill({ status: 503 }) : route.fulfill({ json: reply })
    })
    await toggle(one).click()
    const reportError = detail(one)
      .getByRole('alert')
      .filter({ hasText: '收到的记录与当前选择不一致' })
    const retryReport = detail(one).getByRole('button', { name: '重试', exact: true })
    const otherBody = detail(one).getByText(revisedReport.report.body, { exact: true })
    await otherBody.or(reportError).waitFor()
    assert.equal(
      await otherBody.count(),
      0,
      'this execution never displays the other report edition',
    )
    await reportError.waitFor()
    reply = revisedReport
    await Promise.all([page.waitForResponse(reportUrl), retryReport.press('Enter')])
    await reportError.waitFor()
    reply = { ...initial, report: { ...initial.report, evidence: null } }
    await Promise.all([page.waitForResponse(reportUrl), retryReport.press('Enter')])
    await reportError.waitFor()
    reply = null
    await Promise.all([page.waitForResponse(reportUrl), retryReport.press('Enter')])
    await detail(one).getByRole('alert').filter({ hasText: '503' }).waitFor()
    reply = undefined
    await retryReport.press('Enter')
    await detail(one).getByText(initial.report.body, { exact: true }).waitFor()
    assert.equal(await detail(one).getByText(revisedReport.report.body, { exact: true }).count(), 0)
    assert.ok(reportReads.length >= 5 && reportReads.every((method) => method === 'GET'))
    assert.equal(issued.length, 2)
  },
)
