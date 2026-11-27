import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

async function groupFor(f, name, employeeIds, coordinatorId = null) {
  const { id } = await f.json('POST', '/api/groups', {
    requestId: randomUUID(),
    name,
    employeeIds,
    coordinatorId,
  })
  const root = '/api/groups/' + id
  return {
    id,
    root,
    message: (body) => f.json('POST', root + '/messages', { requestId: randomUUID(), body }),
    tasks: (message) => root + '/messages/' + message + '/tasks',
    member: async (employeeId, active) =>
      f.json('POST', root + '/changes', {
        requestId: randomUUID(),
        expectedRevision: (await f.json('GET', root)).revision,
        change: { kind: 'member', employeeId, active },
      }),
  }
}
function brief(employeeId, expectedRevision = 0) {
  return {
    requestId: randomUUID(),
    employeeId,
    expectedRevision,
    title: '核对设备读数',
    goal: '只核对指定的记录',
    criteria: '提交一份有读数的报告',
  }
}

test(
  'a group dispatch binds the visible source, runs once in the named employee’s team and preserves the accepted report',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const deliveries = []
    const receiver = await f.staff('承办团队', {
      driver: async (turn) => {
        const context = JSON.parse(turn.text.split('\nWork context: ')[1])
        deliveries.push(context)
        return JSON.stringify({
          action: 'submit',
          report: {
            title: '核对结果',
            body: '读数已核对。',
            basis: context.source.basis,
            evidence: [],
            gaps: [],
          },
        })
      },
    })
    const sender = await recordTeam(f.json, '发起团队')
    const group = await groupFor(f, '联合研讨', [sender.employees[0].id])
    const old = await group.message('入群前的私密说明')
    await group.member(receiver.employee.id, true)
    const source = await group.message('只交给承办人的选定读数 23')
    await f.setCoordinator(receiver)
    await group.message('同群另一个未选中的读数 98')
    const other = await groupFor(f, '其他讨论', [receiver.employee.id])
    const input = brief(receiver.employee.id, 1),
      path = group.tasks(source.id)
    assert.ok(
      !(await f.json('GET', group.tasks(old.id))).candidates.some(
        (p) => p.id === receiver.employee.id,
      ),
    )
    assert.ok(
      (await f.json('GET', path)).candidates.some(
        (p) =>
          p.id === receiver.employee.id && p.teamId === receiver.team.id && p.isTeamCoordinator,
      ),
    )
    assert.ok(!(await f.json('GET', path)).candidates.some((p) => p.id === sender.employees[0].id))
    assert.equal(
      (await f.api('POST', path, { ...input, employeeId: sender.employees[0].id })).status,
      404,
    )
    assert.equal((await f.api('POST', group.tasks(old.id), input)).status, 404)
    assert.equal(
      (await f.api('POST', other.tasks(source.id), { ...input, expectedRevision: 0 })).status,
      404,
    )
    assert.equal((await f.api('GET', other.tasks(source.id))).status, 404)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal(
      (await f.api('POST', path + '?asEmployee=' + receiver.employee.id, input)).status,
      403,
    )
    assert.equal((await f.api('GET', path + '?asEmployee=' + receiver.employee.id)).status, 403)
    assert.equal((await f.api('POST', path, { ...input, teamId: sender.id })).status, 422)
    assert.equal((await f.api('POST', path, { ...input, employeeId: null })).status, 422)
    assert.equal((await f.api('POST', path, { ...input, expectedRevision: 0 })).status, 409)
    assert.deepEqual((await f.json('GET', path)).tasks, [])
    const [one, replay] = await Promise.all([
      f.json('POST', path, input),
      f.json('POST', path, input),
    ])
    assert.deepEqual(one, replay)
    assert.equal(one.teamId, receiver.team.id)
    assert.equal((await f.api('POST', path, { ...input, title: '改变已交办的目标' })).status, 409)
    const task = '/api/teams/' + receiver.team.id + '/assignments/' + one.taskId
    const projection = await f.json('GET', '/api/work/tasks/' + one.taskId)
    assert.deepEqual(
      [
        projection.briefKind,
        projection.sourceGroupId,
        projection.sourceMessageId,
        projection.sourceConversationId,
        projection.employeeId,
      ],
      ['group', group.id, source.id, null, receiver.employee.id],
    )
    assert.deepEqual(projection.reviewer, { kind: 'owner' })
    assert.deepEqual(
      (await f.json('GET', path)).tasks.map((t) => t.id),
      [one.taskId],
    )
    assert.equal((await f.api('GET', path + '?cursor=invalid')).status, 400)
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      await until(
        () => f.json('GET', task),
        (r) => r.state === 'awaiting-review',
        'employee submits group task',
      )
      assert.equal(deliveries.length, 1)
      assert.equal(deliveries[0].source.acceptance, input.criteria)
      assert.deepEqual(
        deliveries[0].sharedGroupMessages.messages.map((m) => [m.groupId, m.messageId, m.excerpt]),
        [[group.id, source.id, '只交给承办人的选定读数 23']],
      )
      assert.doesNotMatch(JSON.stringify(deliveries), /入群前的私密说明|另一个未选中/)
      const report = await f.json('GET', task + '/delivery/versions/1')
      await f.json('POST', task + '/delivery/commands', {
        requestId: randomUUID(),
        action: 'review',
        decision: 'accept',
        reportId: report.id,
        version: 1,
        reason: '核对了指定读数',
      })
      assert.equal((await f.json('GET', path)).tasks[0].state, 'completed')
    } finally {
      await worker.close()
    }
    assert.deepEqual(f.privateRuns, [])
    await f.json('POST', '/api/teams/' + receiver.team.id + '/lifecycle', {
      requestId: randomUUID(),
      expectedRevision: 0,
      action: 'archive',
    })
    assert.ok(!(await f.json('GET', path)).candidates.some((p) => p.id === receiver.employee.id))
    assert.equal((await f.api('POST', path, { ...input, requestId: randomUUID() })).status, 409)
    await group.member(receiver.employee.id, false)
    assert.deepEqual(await f.json('POST', path, input), one)
    assert.equal((await f.json('GET', path)).tasks.length, 1)
  },
)

test('the group task directory pages against the specific source and does not expand group visibility', async (t) => {
  const f = await employeeDialogueFixture(t),
    staff = await f.staff('核对团队')
  const employee = staff.employee.id,
    group = await groupFor(f, '核对群', [employee])
  const first = await group.message('首项'),
    second = await group.message('另项')
  const path = group.tasks(first.id),
    ids = []
  for (let i = 0; i < 41; i++)
    ids.push((await f.json('POST', path, { ...brief(employee), title: '核对 ' + i })).taskId)
  const page = await f.json('GET', path),
    tail = await f.json('GET', path + '?cursor=' + page.next)
  assert.equal(page.tasks.length, 40)
  assert.equal(tail.next, null)
  assert.deepEqual(
    [...page.tasks, ...tail.tasks].map((t) => t.id),
    ids.reverse(),
  )
  assert.equal((await f.api('GET', group.tasks(second.id) + '?cursor=' + page.next)).status, 400)
})

test(
  'the group drawer retains the original draft, prepares without dispatching and recovers one confirmed task after a lost reply',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      staff = await f.staff('仪表团队'),
      other = await f.staff('另一仪表团队')
    await f.setCoordinator(staff)
    const employee = staff.employee.id,
      group = await groupFor(f, '联合研讨', [employee, other.employee.id], other.employee.id)
    assert.equal((await f.json('GET', group.root)).coordinatorId, other.employee.id)
    const message = await group.message('核对现场记录的读数。'),
      path = group.tasks(message.id)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const [history] = await Promise.all([
      page.waitForResponse(
        (r) => {
          const url = new URL(r.url())
          return (
            url.pathname === group.root + '/messages' &&
            !url.searchParams.has('asEmployee') &&
            r.ok()
          )
        },
        { timeout: 30000 },
      ),
      page.goto(f.base + '/#groups?group=' + group.id, { waitUntil: 'domcontentloaded' }),
    ])
    assert.ok((await history.json()).messages.some((item) => item.id === message.id))
    const row = page.locator('[data-group-message="' + message.id + '"]')
    const dlg = page.getByRole('dialog'),
      button = (parent, name) => parent.getByRole('button', { name, exact: true })
    async function open() {
      await row.hover()
      await button(row, '创建任务').click()
      await dlg.waitFor()
    }
    await open()
    assert.equal(
      await dlg.getByRole('textbox', { name: '任务目标', exact: true }).inputValue(),
      '核对现场记录的读数。',
    )
    assert.equal(await dlg.getByLabel('任务名称').count(), 0)
    await dlg.getByText('选择员工', { exact: true }).click()
    const teamChoice = dlg.getByLabel('目标业务')
    const assignee = dlg.getByLabel('交给员工')
    await teamChoice.selectOption(other.team.id)
    assert.equal(await assignee.inputValue(), '')
    await teamChoice.selectOption(staff.team.id)
    assert.equal(await assignee.inputValue(), employee)
    await assignee.selectOption('')
    assert.ok(await button(dlg, '创建任务').isDisabled())
    await teamChoice.selectOption('')
    await assignee.selectOption(other.employee.id)
    await teamChoice.selectOption(other.team.id)
    assert.equal(await assignee.inputValue(), other.employee.id)
    await teamChoice.selectOption(staff.team.id)
    assert.equal(await assignee.inputValue(), employee)
    await button(dlg, '取消').click()
    assert.deepEqual((await f.json('GET', path)).tasks, [])
    await open()
    await dlg.getByText('调整归属', { exact: true }).waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [size, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await dlg.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-group-task-' + size + '.png'),
        })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    await button(dlg, '创建任务').click()
    await button(dlg, '确认交办').waitFor()
    assert.equal((await f.json('GET', path)).tasks.length, 0)
    assert.ok(await button(dlg, '确认交办').isDisabled())
    await dlg.getByLabel('任务名称').fill('仪表复核')
    await dlg.getByLabel('验收标准').fill('提交实际读数')
    await button(dlg, '取消').click()
    await open()
    assert.equal(await dlg.getByLabel('任务名称').inputValue(), '仪表复核')
    assert.equal(await dlg.getByRole('textbox', { name: '验收标准' }).inputValue(), '提交实际读数')
    const lost = f.dropNextResponse('POST', path)
    await button(dlg, '确认交办').click()
    assert.equal(await lost, 200)
    await dlg.getByRole('alert').waitFor()
    await button(dlg, '确认交办').click()
    await page.waitForURL(/#tasks\?/)
    const tasks = (await f.json('GET', path)).tasks
    assert.equal(tasks.length, 1)
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('item'),
      tasks[0].id,
    )
    await page.getByRole('link', { name: '来源消息', exact: true }).click()
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('message'),
      message.id,
    )
    await open()
    await dlg.getByRole('link', { name: '仪表复核', exact: true }).waitFor()
    assert.equal(await dlg.getByLabel('任务名称').count(), 0)
    await dlg.getByText('选择员工', { exact: true }).waitFor()
  },
)
