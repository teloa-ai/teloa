import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { until } from './compose-project.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'retirement checks the named employee and only their remaining duties; retried requests preserve the original decision',
  { timeout: 100000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const a = await f.staff('合成执勤甲组'),
      b = await recordTeam(f.json, '合成执勤乙组')
    const person = a.employee,
      team = a.team,
      root = '/api/teams/' + team.id
    const path = root + '/employees/' + person.id + '/retirement'
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + person.id)).status, 403)
    assert.equal((await f.api('GET', path.replace(team.id, b.id))).status, 404)
    const original = await f.json('GET', path)
    assert.equal(original.name, person.name)
    assert.equal(original.retirement, null)
    assert.equal(original.impact.tasks, 0)
    assert.ok(original.impact.plans >= 1)
    const command = {
      requestId: randomUUID(),
      expectedRevision: original.revision,
      confirmName: person.name,
      reason: '调整合成轮值',
    }
    assert.equal(
      (await f.api('POST', path, { ...command, confirmName: person.name + 'x' })).status,
      409,
    )
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '合成交接', goal: '确认责任', employeeIds: [person.id] },
    })
    const assignment = () => ({
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: person.id,
      title: '确认当前轮值',
      goal: '核对记录',
      criteria: '确认已交接',
    })
    const create = '/api/projects/' + project.id + '/tasks'
    const task = await f.json('POST', create, assignment())
    const [first, repeated] = await Promise.all([
      f.json('POST', path, command),
      f.json('POST', path, command),
    ])
    assert.deepEqual(first.retirement, repeated.retirement)
    assert.equal(first.impact.tasks, 1)
    assert.equal(first.retirement.requestId, command.requestId)
    assert.equal(first.retirement.completedAt, null)
    const integrations = await f.json('GET', '/api/employee-integrations')
    assert.equal(integrations.employees.find((e) => e.id === person.id).active, false)
    assert.equal((await f.api('POST', path, { ...command, reason: '另一项决定' })).status, 409)
    assert.equal((await f.api('POST', create, assignment())).status, 409)
    const work = await f.json('GET', '/api/work/tasks/' + task.taskId)
    assert.equal(work.employeeId, person.id)
    assert.equal((await f.json('GET', path)).retirement.requestId, command.requestId)
  },
)

test(
  'a retiring employee can finish the accepted Node dialogue, then retires automatically without losing its history',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const source = schedulePackage('0 9 * * *')
    const pack = JSON.parse(source.document)
    pack.resources = pack.resources.filter((r) => r.kind === 'employee-template')
    source.document = JSON.stringify(pack)
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers(),
      sideEntered = Promise.withResolvers(),
      sideRelease = Promise.withResolvers()
    t.signal.addEventListener(
      'abort',
      () => {
        release.resolve()
        sideRelease.resolve()
      },
      { once: true },
    )
    const driver = async (turn) => {
      if (!turn.text.includes('交接前已受理的工作')) return '供摘录的上次回答'
      entered.resolve()
      await release.promise
      const list = await turn.materials.call({ kind: 'list' })
      assert.ok(Array.isArray(list.items))
      return '已完成这轮答复'
    }
    driver.answerQuestion = async (turn) => {
      sideEntered.resolve()
      await sideRelease.promise
      assert.equal(turn.materials, undefined)
      return '私人侧聊收尾'
    }
    const a = await f.staff('合成编辑组', { source, driver })
    const conversation = await f.open(a),
      messages = '/conversations/' + conversation.id + '/messages'
    const seed = await f.send(conversation.id, '准备合成摘录')
    const list = '/conversations/' + conversation.id + '/side-chats'
    const side = await f.json('POST', list, {
      requestId: randomUUID(),
      source: { kind: 'message', messageId: seed.reply.id },
      quote: '上次回答',
    })
    const sidePath = list + '/' + side.id + '/questions'
    const run = await f.json('POST', messages, {
      requestId: randomUUID(),
      text: '交接前已受理的工作',
    })
    await entered.promise
    await f.json('POST', sidePath, { requestId: randomUUID(), text: '只解释摘录' })
    const path = a.root.replace(/dialogues$/, 'retirement'),
      current = await f.json('GET', path)
    assert.deepEqual(current.impact, { tasks: 0, plans: 0, reviews: 0, executions: 2, groups: 0 })
    const command = {
      requestId: randomUUID(),
      expectedRevision: current.revision,
      confirmName: current.name,
      reason: '原答复结束后交接',
    }
    try {
      const pending = await f.json('POST', path, command)
      assert.equal(pending.status, 'active')
      assert.equal(pending.retirement.completedAt, null)
      assert.equal(
        (await f.api('POST', a.root, { mode: 'new', requestId: randomUUID() })).status,
        409,
      )
      assert.equal(
        (await f.api('POST', messages, { requestId: randomUUID(), text: '请求另开一轮' })).status,
        409,
      )
      assert.equal(
        (await f.api('POST', sidePath, { requestId: randomUUID(), text: '新的私问' })).status,
        409,
      )
      const checked = await f.json('POST', path + '/' + command.requestId + '/check', {})
      assert.deepEqual(checked.retirement, pending.retirement)
    } finally {
      release.resolve()
    }
    await until(
      () => f.json('GET', messages),
      (h) =>
        h.messages.some(
          (m) =>
            m.role === 'assistant' &&
            m.executionId === run.executionId &&
            m.body === '已完成这轮答复',
        ),
      'accepted answer from the original employee',
    )
    try {
      await sideEntered.promise
      const remaining = await f.json('POST', path + '/' + command.requestId + '/check', {})
      assert.equal(remaining.impact.executions, 1)
      assert.equal(remaining.retirement.completedAt, null)
    } finally {
      sideRelease.resolve()
    }
    const done = await until(
      () => f.json('GET', path),
      (r) => r.status === 'retired',
      'retirement follows completion of the accepted execution',
      25000,
    )
    assert.ok(done.retirement.completedAt)
    assert.equal(done.revision, current.revision + 2)
    assert.equal(done.impact.executions, 0)
    assert.deepEqual((await f.json('POST', path, command)).retirement, done.retirement)
    assert.deepEqual(
      (await f.json('POST', path + '/' + command.requestId + '/check', {})).retirement,
      done.retirement,
    )
    const enabled = '/api/teams/' + a.team.id + '/resources/' + a.employee.resourceId + '/enabled'
    assert.equal((await f.api('PUT', enabled, { enabled: true })).status, 409)
    assert.equal(
      (await f.json('GET', messages)).messages.filter((m) => m.role === 'assistant').length,
      2,
    )
  },
)

test(
  'the original retirement dialog verifies the employee name, shows live responsibilities and recovers the same decision after reload',
  { timeout: 100000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const a = await f.staff('合成轮值团队')
    const root = '/api/teams/' + a.team.id,
      path = a.root.replace(/dialogues$/, 'retirement')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(
      f.base + '/#employees?' + new URLSearchParams({ team: a.team.id, employee: a.employee.id }),
    )
    const panel = page.getByRole('region', { name: '员工状态管理' })
    await panel.getByRole('button', { name: '退役', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '退役「' + a.employee.name + '」？' })
    await dialog.getByText('待改派的持续计划 · 1', { exact: true }).waitFor()
    const reason = dialog.getByRole('textbox', { name: '变更说明' }),
      name = dialog.getByPlaceholder(a.employee.name, { exact: true })
    const confirm = dialog.getByRole('button', { name: '确认退役', exact: true })
    assert.ok(await confirm.isDisabled())
    await reason.fill('本轮工作收尾，转交持续计划')
    await name.fill(a.employee.name + '甲')
    assert.ok(await confirm.isDisabled())
    await name.fill(a.employee.name)
    assert.ok(await confirm.isEnabled())
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [width, height, tag] of [
        [1366, 900, 'desktop'],
        [390, 844, 'narrow'],
      ]) {
        await page.setViewportSize({ width, height })
        await dialog.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-employee-retirement-' + tag + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    const attempts = []
    await page.route('**' + path, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      attempts.push(route.request().postDataJSON())
      const response = await route.fetch()
      assert.ok(response.ok())
      if (attempts.length === 1)
        return route.fulfill({ status: 503, json: { error: 'receipt_unavailable' } })
      return route.fulfill({ response })
    })
    await confirm.click()
    await panel.getByRole('alert').filter({ hasText: 'receipt_unavailable' }).waitFor()
    await page.reload()
    await panel.getByRole('button', { name: '核对变更' }).click()
    const check = panel.getByRole('button', { name: '核对归档进度' })
    await check.click()
    await panel.getByText('待改派的持续计划 · 1', { exact: true }).waitFor()
    assert.equal(attempts.length, 2)
    assert.deepEqual(attempts[0], attempts[1])
    const stored = await f.json('GET', path)
    assert.equal(stored.retirement.requestId, attempts[0].requestId)
    assert.equal(stored.retirement.reason, '本轮工作收尾，转交持续计划')
    assert.equal(stored.retirement.completedAt, null)
    assert.equal(
      (
        await f.api('PUT', root + '/resources/' + a.employee.resourceId + '/enabled', {
          enabled: true,
        })
      ).status,
      409,
    )
    assert.deepEqual(errors, [])
  },
)

test(
  'an existing task can be taken over and a plan reassigned before its original employee completes retirement',
  { timeout: 85000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const source = schedulePackage('0 9 * * *')
    const pack = JSON.parse(source.document)
    const original = pack.resources.find((r) => r.kind === 'employee-template')
    original.title = 'A 原员工'
    pack.resources.push({ ...original, key: 'successor', title: 'B 接班员工' })
    source.document = JSON.stringify(pack)
    const a = await f.staff('排期交接', { source }),
      root = '/api/teams/' + a.team.id
    assert.equal(a.employee.name, original.title)
    const successor = a.team.employees.find((e) => e.id !== a.employee.id)
    const readiness = (await f.json('GET', root + '/readiness')).resources
    const model = readiness.find((r) => r.id === a.employee.resourceId).bindings.model
    const account = await f.json('POST', '/api/accounts', {
      teamId: a.team.id,
      kind: 'account',
      name: '接班账号',
      settings: { principal: 'successor', secret: { mode: 'none' } },
    })
    for (const [type, reference] of [
      ['account', account.id],
      ['model', model],
    ])
      await f.json('PUT', root + '/resources/' + successor.resourceId + '/bindings', {
        type,
        reference,
      })
    await f.json('PUT', root + '/resources/' + successor.resourceId + '/enabled', { enabled: true })
    const plan = root + '/plans/' + a.team.resources.find((r) => r.resource.kind === 'plan').id
    await f.json('PUT', plan + '/reviewer', { kind: 'employee', employeeId: a.employee.id })
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '本周交接', goal: '书面交付', employeeIds: [a.employee.id] },
    })
    const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: a.employee.id,
      title: '审阅交班说明',
      goal: '核对记录',
      criteria: '本人验收',
    })
    const path = a.root.replace(/dialogues$/, 'retirement'),
      before = await f.json('GET', path)
    const command = {
      requestId: randomUUID(),
      expectedRevision: before.revision,
      confirmName: a.employee.name,
      reason: '调换本周排班',
    }
    let receipt = await f.json('POST', path, command)
    assert.equal(receipt.impact.plans, 1)
    assert.equal(receipt.impact.tasks, 1)
    await f.json('POST', root + '/assignments/' + task.taskId + '/delivery/commands', {
      requestId: randomUUID(),
      action: 'take-over',
    })
    assert.equal((await f.json('GET', path)).impact.tasks, 0)
    await f.json('POST', plan + '/handoffs', {
      requestId: randomUUID(),
      employeeId: successor.id,
      expectedRevision: 0,
      note: '交由接班员工后重新检查',
    })
    assert.equal((await f.json('GET', path)).impact.plans, 1)
    await f.json('PUT', plan + '/reviewer', { kind: 'owner' })
    assert.equal(
      (await f.api('PUT', plan + '/reviewer', { kind: 'employee', employeeId: a.employee.id }))
        .status,
      409,
    )
    receipt = await f.json('POST', path + '/' + command.requestId + '/check', {})
    assert.ok(receipt.retirement.completedAt)
    assert.equal(receipt.status, 'retired')
    assert.equal(receipt.impact.plans, 0)
    assert.equal(
      (await f.json('GET', root + '/employees/' + successor.id + '/lifecycle')).status,
      'active',
    )
    const originalTask = await f.json('GET', '/api/work/tasks/' + task.taskId)
    assert.equal(originalTask.employeeId, a.employee.id)
    assert.equal(originalTask.ownerHandles, true)
  },
)
