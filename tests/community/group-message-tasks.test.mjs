import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'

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
  // Put a timestamp tie across the page boundary; the smallest UUID has the newest timestamp.
  const sorted = ids.toSorted()
  await f.ctx.database.pool.query(
    `UPDATE work_tasks SET created_at = '2026-01-01 12:00:00+00'::timestamptz +
       CASE WHEN id=$2 THEN interval '1 microsecond' ELSE interval '0' END
     WHERE id=ANY($1::uuid[])`,
    [ids, sorted[0]],
  )
  const page = await f.json('GET', path),
    tail = await f.json('GET', path + '?cursor=' + page.next)
  assert.equal(page.tasks.length, 40)
  assert.equal(tail.next, null)
  assert.deepEqual(
    [...page.tasks, ...tail.tasks].map((t) => t.id),
    [sorted[0], ...sorted.slice(1).reverse()],
  )
  assert.equal((await f.api('GET', group.tasks(second.id) + '?cursor=' + page.next)).status, 400)

  const other = await groupFor(f, '核对群', [employee])
  const foreignMessage = await other.message('另一群的核对')
  const foreign = await f.json('POST', other.tasks(foreignMessage.id), brief(employee))
  const fromGroup = '/api/work/tasks?group=' + group.id
  const initial = await f.json('GET', fromGroup)
  const remainder = await f.json('GET', fromGroup + '&cursor=' + initial.next)
  assert.equal(initial.total, 41)
  assert.equal(initial.sourceGroupId, group.id)
  assert.equal(remainder.sourceGroupId, group.id)
  assert.equal(initial.items.length, 40)
  assert.equal(remainder.next, null)
  const all = [...initial.items, ...remainder.items]
  assert.deepEqual(new Set(all.map((row) => row.id)), new Set(ids))
  assert.ok(all.every((row) => row.sourceGroupId === group.id && row.sourceMessageId === first.id))
  const fromOther = '/api/work/tasks?group=' + other.id
  const empty = await groupFor(f, '尚未派活的群', [employee])
  assert.deepEqual(await f.json('GET', '/api/work/tasks?group=' + empty.id), {
    sourceGroupId: empty.id,
    items: [],
    total: 0,
    next: null,
  })
  assert.equal((await f.json('GET', fromOther)).items[0].id, foreign.taskId)
  assert.equal((await f.api('GET', fromOther + '&cursor=' + initial.next)).status, 400)
  assert.equal((await f.api('GET', '/api/work/plans?group=' + group.id)).status, 400)
  assert.equal((await f.api('GET', fromGroup, undefined, '')).status, 401)
  assert.equal((await f.api('GET', fromGroup + '&asEmployee=' + employee)).status, 403)
  assert.equal(
    (await f.api('GET', '/api/work/tasks/' + ids[0] + '?asEmployee=' + employee)).status,
    403,
  )
})

test(
  'the original group overview opens only work dispatched from that group on both viewports',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const { employee, team } = await f.staff('复核组')
    const first = await groupFor(f, '联合讨论', [employee.id])
    const second = await groupFor(f, '联合讨论', [employee.id])
    const source = await first.message('复核选中的读数。')
    const following = []
    for (let i = 1; i <= 83; i++) following.push((await first.message('后续讨论 ' + i)).id)
    const other = await second.message('另一个群的独立消息。')
    const target = await f.json('POST', first.tasks(source.id), brief(employee.id))
    await f.json('POST', second.tasks(other.id), { ...brief(employee.id), title: '其他群的工作' })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const entry = page.getByRole('button', { name: '工作概览', exact: true })
    const overview = page.getByRole('complementary', { name: '工作概览', exact: true })
    const work = overview.getByRole('tab', { name: /^关联工作/ })
    const task = overview.getByRole('button', { name: /^核对设备读数 · / })
    const path = f.base + '/api/work/tasks?group=' + first.id
    for (const [size, width, height] of [
      ['desktop', 1366, 900],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await page.goto(f.base + '/#groups?group=' + first.id)
      await entry.press('Enter')
      await task.waitFor()
      assert.equal(await work.getAttribute('aria-selected'), 'true')
      assert.equal(await overview.getByText('其他群的工作').count(), 0)
      await work.press('ArrowRight')
      const participant = overview.getByRole('button', { name: employee.name, exact: true })
      await participant.waitFor()
      const profile = page.waitForResponse(
        f.base + '/api/teams/' + team.id + '/employees/' + employee.id + '/grants',
      )
      await participant.press('Enter')
      await page.waitForURL(
        (url) =>
          url.hash.startsWith('#employees?') &&
          new URLSearchParams(url.hash.split('?')[1]).get('employee') === employee.id,
      )
      assert.equal((await profile).status(), 200)
      await page.goBack()
      await participant.waitFor()
      assert.equal(await overview.getByRole('tab', { selected: true }).textContent(), '参与员工 1')
      await overview.getByRole('tab', { selected: true }).press('Home')
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await overview.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-group-linked-work-' + size + '.png'),
        })
      }
      await task.press('Enter')
      await page.waitForURL(
        (url) => new URLSearchParams(url.hash.split('?')[1]).get('item') === target.taskId,
      )
      await page.goBack()
      await task.waitFor()
      const [reloaded] = await Promise.all([
        page.waitForResponse(path),
        page.reload({ waitUntil: 'domcontentloaded' }),
      ])
      assert.ok(reloaded.ok())
      const listing = await reloaded.json()
      assert.equal(listing.sourceGroupId, first.id)
      assert.deepEqual(
        listing.items.map((item) => item.id),
        [target.taskId],
      )
      await task.press('Enter')
      await page.getByRole('link', { name: '来源消息' }).click()
      await page.locator('[data-group-message="' + source.id + '"]').waitFor()
      assert.ok(page.url().includes('group=' + first.id))
      const visibleIds = () =>
        page
          .locator('[data-group-message]')
          .evaluateAll((rows) => rows.map((row) => row.dataset.groupMessage))
      const newer = page.getByRole('button', { name: '加载后续消息', exact: true })
      const older = page.getByRole('button', { name: '加载更早消息', exact: true })
      for (let start = 0; start < following.length; start += 40) {
        await newer.press('Enter')
        await page.locator('[data-group-message="' + following[start] + '"]').waitFor()
        assert.deepEqual(await visibleIds(), following.slice(start, start + 40))
      }
      assert.equal(await newer.count(), 0)
      await older.press('Enter')
      await page.locator('[data-group-message="' + following[40] + '"]').waitFor()
      assert.deepEqual(await visibleIds(), following.slice(40, 80))
    }
    await page.setViewportSize({ width: 1366, height: 900 })
    const wrong = await f.json('GET', '/api/work/tasks?group=' + second.id)
    await page.route(path, (route) => route.fulfill({ json: wrong }))
    await entry.click()
    await overview.getByRole('alert').waitFor()
    assert.equal(await overview.getByText('其他群的工作').count(), 0)
    await page.unroute(path)
    await page.route(path, (route) => route.fulfill({ json: { ...wrong, items: [], total: 0 } }))
    const emptyReply = page.waitForResponse(path)
    await overview.getByRole('button', { name: '重试', exact: true }).click()
    await emptyReply
    await overview.getByRole('alert').waitFor()
    assert.equal(await overview.getByText('核对设备读数', { exact: true }).count(), 0)
    await page.unroute(path)
    await overview.getByRole('button', { name: '重试', exact: true }).click()
    await task.waitFor()
    await work.press('Escape')
    await overview.waitFor({ state: 'detached' })
    const preview = page.getByRole('combobox', { name: '查看范围' })
    await preview.selectOption(employee.id)
    assert.equal(await entry.count(), 0)
    let reads = 0
    page.on('request', (request) => {
      if (request.url() === path) reads++
    })
    await page.evaluate(() => {
      globalThis.location.hash += '&panel=overview'
    })
    await page.waitForFunction(() => globalThis.location.hash.endsWith('panel=overview'))
    assert.equal(await overview.count(), 0)
    assert.equal(reads, 0)
  },
)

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
    const browser = await launchLoopbackFirefox()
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
    await dlg.getByRole('textbox', { name: '任务目标', exact: true }).fill('暂未指定经办人的草稿')
    await button(dlg, '取消').click()
    assert.deepEqual((await f.json('GET', path)).tasks, [])
    await open()
    await dlg.getByText('选择员工', { exact: true }).click()
    assert.equal(await assignee.inputValue(), '')
    assert.equal(
      await dlg.getByRole('textbox', { name: '任务目标', exact: true }).inputValue(),
      '暂未指定经办人的草稿',
    )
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

test(
  'one group confirmation assigns separate tasks to two employees with the same source and independent acceptance',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const source = schedulePackage('0 9 * * *')
    const pack = JSON.parse(source.document)
    const template = pack.resources.find((r) => r.kind === 'employee-template')
    template.title = '读数核对员'
    pack.resources.push({ ...template, key: 'second', title: '旁路核对员' })
    const received = []
    const staff = await f.staff('现场核对', {
      source: { ...source, document: JSON.stringify(pack) },
      driver: async (turn) => {
        const work = JSON.parse(turn.text.split('\nWork context: ')[1])
        received.push(work)
        return JSON.stringify({
          action: 'submit',
          report: {
            title: '核对结果',
            body: '已检查。',
            basis: work.source.basis,
            evidence: [],
            gaps: [],
          },
        })
      },
    })
    const other = await f.staff('另一个组')
    const second = staff.team.employees.find((e) => e.id !== staff.employee.id)
    assert.ok(second)
    const teamRoot = '/api/teams/' + staff.team.id
    const model = (await f.json('GET', teamRoot + '/readiness')).resources.find(
      (r) => r.id === staff.employee.resourceId,
    ).bindings.model
    const account = await f.json('POST', '/api/accounts', {
      teamId: staff.team.id,
      kind: 'account',
      name: second.name,
      settings: { principal: second.name, secret: { mode: 'none' } },
    })
    const secondResource = teamRoot + '/resources/' + second.resourceId
    await f.json('PUT', secondResource + '/bindings', { type: 'account', reference: account.id })
    await f.json('PUT', secondResource + '/bindings', { type: 'model', reference: model })
    await f.json('PUT', secondResource + '/enabled', { enabled: true })
    const group = await groupFor(f, '交接群', [staff.employee.id, second.id, other.employee.id])
    const body = '本次只核对设备的合成读数 81。'
    const message = await group.message(body)
    const list = group.tasks(message.id)
    const endpoint = list.replace(/\/tasks$/, '/task-batches')
    const crossTeam = {
      requestId: randomUUID(),
      teamId: staff.team.id,
      expectedRevision: 0,
      employeeIds: [staff.employee.id, other.employee.id],
      title: '现场读数',
      goal: body,
      criteria: '各自核对并提交一份报告',
    }
    assert.equal((await f.api('POST', endpoint, crossTeam)).status, 404)
    assert.equal(
      (
        await f.api('POST', endpoint, {
          ...crossTeam,
          employeeIds: [staff.employee.id, staff.employee.id],
        })
      ).status,
      422,
    )
    assert.equal((await f.json('GET', list)).tasks.length, 0)

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 900 } })
    page.setDefaultTimeout(16000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const postBodies = []
    let confirmed,
      lookupCount = 0
    await page.route(f.base + endpoint, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      postBodies.push(route.request().postDataJSON())
      const response = await route.fetch()
      assert.ok(response.ok(), await response.text())
      confirmed = await response.json()
      await response.dispose()
      await route.abort('connectionreset')
    })
    await page.route(f.base + endpoint + '/*', async (route) => {
      lookupCount++
      return route.continue()
    })
    await page.goto(f.base + '/#groups?group=' + group.id, { waitUntil: 'domcontentloaded' })
    const row = page.locator('[data-group-message="' + message.id + '"]')
    await row.hover()
    await row.getByRole('button', { name: '创建任务', exact: true }).click()
    const drawer = page.getByRole('dialog')
    await drawer.getByText('选择员工', { exact: true }).click()
    await drawer.getByLabel('目标业务').selectOption(staff.team.id)
    await drawer.getByLabel('交给员工').selectOption(staff.employee.id)
    await drawer.getByRole('checkbox', { name: second.name, exact: true }).check()
    assert.equal(await drawer.getByRole('checkbox', { name: other.employee.name }).count(), 0)
    await drawer.getByRole('button', { name: '创建任务', exact: true }).click()
    await drawer.getByLabel('任务名称').fill('现场读数')
    await drawer.getByLabel('验收标准').fill('各自核对并提交一份报告')
    assert.equal((await f.json('GET', list)).tasks.length, 0)
    const confirm = drawer.getByRole('button', { name: '确认交办', exact: true })
    await confirm.click()
    await drawer.getByRole('alert').waitFor()
    await confirm.click()
    await drawer.getByText('已交办，任务分别办理和验收。', { exact: true }).waitFor()
    assert.equal(postBodies.length, 1)
    assert.equal(lookupCount, 1)
    assert.deepEqual(
      confirmed.tasks.map((entry) => entry.employeeId),
      [staff.employee.id, second.id],
    )
    assert.equal(new Set(confirmed.tasks.map((entry) => entry.taskId)).size, 2)
    assert.equal(
      (
        await f.api(
          'GET',
          endpoint + '/' + confirmed.requestId + '?asEmployee=' + staff.employee.id,
        )
      ).status,
      403,
    )
    assert.deepEqual(await f.json('POST', endpoint, postBodies[0]), confirmed)
    assert.equal(
      (
        await f.api('POST', endpoint, {
          ...postBodies[0],
          employeeIds: [second.id, staff.employee.id],
        })
      ).status,
      409,
    )
    const paths = confirmed.tasks.map((task) => teamRoot + '/assignments/' + task.taskId)
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      for (const path of paths)
        await until(
          () => f.json('GET', path),
          (task) => task.state === 'awaiting-review',
          'independent group report',
        )
      assert.equal(received.length, 2)
      for (const work of received)
        assert.deepEqual(
          work.sharedGroupMessages.messages.map((item) => item.messageId),
          [message.id],
        )
      const first = await f.json('GET', paths[0] + '/delivery/versions/1')
      const otherReport = await f.json('GET', paths[1] + '/delivery/versions/1')
      assert.notEqual(first.id, otherReport.id)
      await f.json('POST', paths[0] + '/delivery/commands', {
        requestId: randomUUID(),
        action: 'review',
        decision: 'accept',
        reportId: first.id,
        version: 1,
        reason: '读数已核对',
      })
      const saved = await f.json('GET', list)
      const states = new Map(saved.tasks.map((task) => [task.id, task.state]))
      assert.deepEqual(
        confirmed.tasks.map((task) => states.get(task.taskId)),
        ['completed', 'awaiting-review'],
      )
      await drawer.getByText(staff.employee.name + ' · 已完成').waitFor()
      await drawer.getByText(second.name + ' · 待验收').waitFor()
    } finally {
      await worker.close()
    }
  },
)
