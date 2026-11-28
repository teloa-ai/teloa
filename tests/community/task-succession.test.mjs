import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { schedulePackage } from './schedule-package-fixture.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'Needs you shows only the open tasks the departing employee still handles and links to the original task',
  { timeout: 85000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const a = await f.staff('原承办团队'),
      b = await f.staff('同模板的另一团队')
    const assign = async (employee, title) => {
      const project = await f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title, goal: '保留办理记录', employeeIds: [employee.id] },
      })
      return f.json('POST', '/api/projects/' + project.id + '/tasks', {
        requestId: randomUUID(),
        expectedRevision: 0,
        employeeId: employee.id,
        title,
        goal: '核对',
        criteria: '提交记录',
      })
    }
    const one = await assign(a.employee, '等待同组接手'),
      other = await assign(b.employee, '另组继续办理')
    const attention = async () =>
      (await f.json('GET', '/workbench/attention')).items.filter(
        (item) => item.sourceKind === 'task-assignee',
      )
    assert.deepEqual(await attention(), [])
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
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
    await page.goto(f.base + '/#attention')
    await page.locator('main').waitFor()
    const path = a.root.replace(/dialogues$/, 'lifecycle')
    const state = await f.json('GET', path)
    await f.json('POST', path, {
      requestId: randomUUID(),
      action: 'pause',
      expectedRevision: state.revision,
      reason: '本周交接',
    })
    const [notice] = await attention()
    assert.ok(notice, 'the owner needs to be able to see the handover')
    assert.equal(notice.taskId, one.taskId)
    assert.equal(notice.teamId, a.team.id)
    const inbox = await f.json('GET', '/workbench/attention')
    assert.equal(inbox.pending, inbox.items.length)
    assert.equal((await f.json('GET', '/workbench/attention/count')).pending, inbox.pending)
    const item = page.locator('[data-attention-id="' + notice.id + '"]')
    await item.getByText('待交接', { exact: true }).waitFor()
    await item.getByRole('link').click()
    await page.getByRole('heading', { name: '等待同组接手', exact: true }).waitFor()
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('item'),
      one.taskId,
    )
    await page.goto(f.base + '/#attention')
    await item.getByRole('button', { expanded: false }).click()
    assert.equal(notice.title, '等待同组接手')
    assert.equal((await f.json('GET', '/api/work/tasks/' + one.taskId)).attention, 'task-assignee')
    assert.equal((await f.json('GET', '/api/work/tasks/' + other.taskId)).attention, null)
    await f.json(
      'POST',
      '/api/teams/' + a.team.id + '/assignments/' + one.taskId + '/delivery/commands',
      { requestId: randomUUID(), action: 'take-over' },
    )
    assert.deepEqual(await attention(), [])
    assert.equal((await f.json('GET', '/api/work/tasks/' + one.taskId)).ownerHandles, true)
    const remaining = await f.json('GET', '/workbench/attention')
    assert.equal(
      (await f.json('GET', '/workbench/attention/count')).pending,
      remaining.items.length,
    )
    await item.waitFor({ state: 'detached' })
    await page.locator('#attention-card-' + notice.id).waitFor({ state: 'detached' })
  },
)

async function successionFixture(t, driver) {
  const f = await employeeDialogueFixture(t)
  const source = schedulePackage('0 9 * * *')
  const pack = JSON.parse(source.document)
  const original = pack.resources.find((r) => r.kind === 'employee-template')
  original.title = 'A 值班员'
  pack.resources.push(
    { ...original, key: 'successor', title: 'B 接任员' },
    { ...original, key: 'alternate', title: 'C 其他员工' },
  )
  const a = await f.staff('任务交接组', {
    driver,
    source: { ...source, document: JSON.stringify(pack) },
  })
  const team = a.team,
    root = '/api/teams/' + team.id
  const next = team.employees.find((p) => p.name === 'B 接任员'),
    alternate = team.employees.find((p) => p.name === 'C 其他员工')
  const model = (await f.json('GET', root + '/readiness')).resources.find(
    (r) => r.id === a.employee.resourceId,
  ).bindings.model
  for (const person of [next, alternate]) {
    const account = await f.json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'account',
      name: person.name,
      settings: { principal: person.name, secret: { mode: 'none' } },
    })
    for (const [type, reference] of [
      ['account', account.id],
      ['model', model],
    ])
      await f.json('PUT', root + '/resources/' + person.resourceId + '/bindings', {
        type,
        reference,
      })
    await f.json('PUT', root + '/resources/' + person.resourceId + '/enabled', { enabled: true })
  }
  const project = await f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: {
      title: '值班交付',
      goal: '保留修改和原始结果',
      leaderId: a.employee.id,
      employeeIds: [a.employee.id, next.id],
    },
  })
  const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
    requestId: randomUUID(),
    expectedRevision: 0,
    employeeId: a.employee.id,
    title: '移交每日统计',
    goal: '核对版本',
    criteria: '附结论',
  })
  const base = root + '/assignments/' + task.taskId
  return {
    ...f,
    person: a.employee,
    next,
    alternate,
    team,
    project,
    task,
    root,
    taskRoot: base,
    path: base + '/responsibility',
  }
}

function requestFor(current, choice) {
  const target = choice
    ? {
        kind: 'employee',
        employeeId: choice.employeeId,
        profileRevision: choice.profileRevision,
        lifecycleRevision: choice.lifecycleRevision,
      }
    : { kind: 'owner' }
  return {
    requestId: randomUUID(),
    expected: current.expected,
    target,
    note: '当面核对责任和旧版交付',
  }
}

test(
  'the owner assigns an existing project task to an eligible team member once, retaining the original turn and freezing the confirmed successor edition',
  { timeout: 90000 },
  async (t) => {
    const f = await successionFixture(t),
      { path, person, next, alternate, taskRoot, task } = f
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + person.id)).status, 403)
    const initial = await f.json('GET', path)
    assert.equal(initial.employeeName, person.name)
    assert.deepEqual(
      initial.candidates.map((row) => row.employeeId),
      [next.id],
    )
    const cmd = requestFor(initial, initial.candidates[0])
    assert.equal((await f.api('POST', path + '?asEmployee=' + person.id, cmd)).status, 403)
    assert.equal(
      (await f.api('POST', path, { ...cmd, target: { ...cmd.target, employeeId: alternate.id } }))
        .status,
      409,
    )
    const profilePath = f.root + '/employees/' + next.id + '/profile'
    const role = await f.json('GET', profilePath)
    await f.json('PUT', profilePath, {
      requestId: randomUUID(),
      expectedRevision: role.revision,
      name: role.name,
      duties: role.duties + '；复核汇总',
      scope: role.scope,
      avatarKey: role.avatarKey,
    })
    assert.equal((await f.api('POST', path, cmd)).status, 409)
    const read = await f.json('GET', path)
    const updated = requestFor(read, read.candidates[0])
    const [first, retry] = await Promise.all([
      f.json('POST', path, updated),
      f.json('POST', path, updated),
    ])
    assert.deepEqual(first, retry)
    assert.equal(first.previousEmployeeId, person.id)
    assert.equal(first.employeeId, next.id)
    assert.equal(first.state, 'paused')
    assert.equal((await f.api('POST', path, { ...updated, note: '不同的决定' })).status, 409)
    assert.equal((await f.api('POST', path, requestFor(read, null))).status, 409)
    const after = await f.json('GET', path)
    assert.deepEqual(after.history, [first])
    assert.deepEqual(
      after.candidates.map((row) => row.employeeId),
      [person.id],
    )
    const budget = () => f.json('GET', taskRoot + '/runs')
    const originalTurns = (await budget()).turns
    assert.deepEqual(
      originalTurns.map((row) => [row.employeeId, row.status]),
      [[person.id, 'cancelled']],
    )
    const directory = await f.json('GET', '/api/work/tasks/' + task.taskId)
    assert.equal(directory.employeeId, next.id)
    assert.equal(directory.projectId, f.project.id)
    await f.json('POST', taskRoot + '/control', {
      action: 'resume',
      requestId: randomUUID(),
      reason: '本人确认继续',
    })
    assert.equal((await budget()).turns.filter((row) => row.employeeId === next.id).length, 1)
    const current = await f.json('GET', path)
    const own = await f.json('POST', path, requestFor(current, null))
    assert.equal(own.employeeId, null)
    const owned = await f.json('GET', path)
    assert.ok(owned.ownerHandles)
    const back = await f.json(
      'POST',
      path,
      requestFor(
        owned,
        owned.candidates.find((row) => row.employeeId === person.id),
      ),
    )
    assert.equal(back.previousEmployeeId, null)
    assert.equal(back.employeeId, person.id)
    assert.deepEqual(await f.json('POST', path, updated), first)
    const history = await f.json('GET', path + '?before=' + back.revision)
    assert.deepEqual(history.history, [own, first])
  },
)

test(
  'a running employee finishes under the admitted identity; reassignment preserves the submitted report, original author and approver',
  { timeout: 110000 },
  async (t) => {
    const release = Promise.withResolvers()
    const inputs = []
    const driver = async (turn) => {
      const context = JSON.parse(turn.text.split('\nWork context: ')[1])
      inputs.push(context)
      await release.promise
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '值班交付原稿',
          body: '由当班员工逐项核对。',
          basis: context.source.basis,
          gaps: [],
          evidence: [],
        },
      })
    }
    const f = await successionFixture(t, driver)
    const proposal = await f.json('GET', f.path)
    const command = requestFor(proposal, proposal.candidates[0])
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      await until(
        () => Promise.resolve(inputs.length),
        (n) => n === 1,
        'the original employee started their admitted run',
      )
      assert.equal((await f.json('GET', f.path)).reason, 'reconcile')
      assert.equal((await f.api('POST', f.path, command)).status, 409)
      assert.equal((await f.json('GET', f.taskRoot)).employeeId, f.person.id)
      release.resolve()
      await until(
        () => f.json('GET', f.path),
        (v) => v.canChange && v.expected !== proposal.expected,
        'the reported version settled',
      )
      const version = await f.json('GET', f.taskRoot + '/delivery/versions/1')
      assert.equal(version.author.id, f.person.id)
      const ready = await f.json('GET', f.path)
      const change = await f.json('POST', f.path, requestFor(ready, ready.candidates[0]))
      assert.equal(change.state, 'awaiting-review')
      assert.deepEqual(await f.json('GET', f.taskRoot + '/delivery/versions/1'), version)
      const task = await f.json('GET', f.taskRoot)
      assert.equal(task.employeeId, f.next.id)
      assert.deepEqual(task.reviewer, { kind: 'owner' })
      assert.equal((await f.json('GET', f.taskRoot + '/runs')).issued, 1)
      const accepted = await f.json('POST', f.taskRoot + '/delivery/commands', {
        action: 'review',
        decision: 'accept',
        requestId: randomUUID(),
        version: 1,
        reportId: version.id,
        reason: '核对原作者交付',
      })
      assert.equal(accepted.state, 'completed')
      assert.equal((await f.json('GET', f.path)).reason, 'closed')
      assert.equal(inputs.length, 1)
    } finally {
      release.resolve()
      await worker.close()
    }
  },
)

test(
  'Firefox changes the responsible employee from the original form and recovers the same decision after losing its reply',
  { timeout: 95000 },
  async (t) => {
    const f = await successionFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await page.goto(f.base + '/#tasks?team=' + f.team.id + '&item=' + f.task.taskId)
    const panel = page.locator('[data-teloa-handoff-section]')
    await panel.getByRole('button', { name: '安排接任', exact: true }).click()
    const form = panel.getByRole('form', { name: '接任安排' })
    const confirm = form.getByRole('button', { name: '确认交接', exact: true })
    assert.equal(await confirm.isDisabled(), true)
    await form.getByRole('combobox', { name: '接任员工' }).selectOption(f.next.id)
    await form.getByRole('textbox', { name: '交接说明' }).fill('接手值班汇总')
    assert.equal(await confirm.isEnabled(), true)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [width, height, tag] of [
        [1366, 900, 'desktop'],
        [390, 844, 'narrow'],
      ]) {
        await page.setViewportSize({ width, height })
        await panel.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-task-responsibility-' + tag + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await form.getByRole('button', { name: '取消', exact: true }).click()
    const lifecycle = f.root + '/employees/' + f.person.id + '/lifecycle'
    const status = await f.json('GET', lifecycle)
    await f.json('POST', lifecycle, {
      requestId: randomUUID(),
      expectedRevision: status.revision,
      action: 'pause',
      reason: '开始当周交接',
    })
    await page.goto(f.base + '/#attention')
    await page
      .locator('[data-attention-id="' + f.task.taskId + '"]')
      .getByRole('link')
      .click()
    await panel.getByText('开始当周交接', { exact: true }).waitFor()
    await panel.getByRole('button', { name: /安排接任员工/ }).click()
    await form.getByRole('combobox', { name: '接任员工' }).selectOption(f.next.id)
    await form.getByRole('textbox', { name: '交接说明' }).fill('接手值班汇总')
    const attempts = []
    await page.route('**' + f.path, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      attempts.push(route.request().postDataJSON())
      if (attempts.length === 1)
        return route.fulfill({ status: 503, json: { error: 'request_did_not_arrive' } })
      const response = await route.fetch()
      assert.ok(response.ok())
      if (attempts.length === 2)
        return route.fulfill({ status: 503, json: { error: 'receipt_unavailable' } })
      return route.fulfill({ response })
    })
    await confirm.click()
    await panel.getByRole('alert').filter({ hasText: 'request_did_not_arrive' }).waitFor()
    await page.reload()
    await panel.getByRole('button', { name: '核对未完成请求' }).click()
    const resend = panel.getByRole('button', { name: '重新提交原请求' })
    await resend.waitFor()
    const before = await f.json('GET', f.path)
    assert.equal(before.employeeId, f.person.id)
    assert.equal(before.history.length, 0)
    assert.equal(attempts.length, 1)
    await resend.click()
    await panel.getByRole('alert').filter({ hasText: 'receipt_unavailable' }).waitFor()
    await panel.getByRole('button', { name: '核对未完成请求' }).click()
    await panel.getByRole('status').filter({ hasText: '接手值班汇总' }).waitFor()
    assert.deepEqual(attempts, [attempts[0], attempts[0]])
    const data = await f.json('GET', f.path)
    assert.equal(data.history.length, 1)
    assert.equal(data.employeeId, f.next.id)
    assert.equal(data.history[0].previousEmployeeId, f.person.id)
    assert.equal(data.history[0].note, '接手值班汇总')
  },
)
