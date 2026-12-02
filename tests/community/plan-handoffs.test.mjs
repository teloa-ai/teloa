import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { clickDuringUpdate } from './pointer-fixture.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { PlanSchedules } from '../../packages/teloa/platform/lib/domains/plan-schedules/index.js'
import {
  activateTeamEmployee,
  inventoryPackage,
  publishRecords,
  recordSource,
  recordTeam,
} from './business-fixture.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

function shiftPackage() {
  const doc = JSON.parse(inventoryPackage().document)
  const [editor, template, calendar] = JSON.parse(
    schedulePackage('0 8 * * *', { source: doc.source }).document,
  ).resources
  const successor = { ...editor, key: 'reviewer', title: '接班员' }
  const reserved = { ...editor, key: 'alternate', title: '备用员工' }
  const record = doc.resources.find((r) => r.kind === 'record-type')
  const def = {
    ...calendar.definition,
    trigger: 'record-changed',
    filters: [{ field: 'temperature', operator: 'eq', value: 30 }],
  }
  delete def.schedule
  const watch = {
    ...calendar,
    key: 'hot-work',
    title: '设备复核',
    definition: def,
    dependencies: [
      ...calendar.dependencies,
      {
        name: 'reading',
        required: true,
        resource: { source: doc.source, version: doc.version, kind: record.kind, key: record.key },
      },
    ],
  }
  const assign = {
    ...template,
    key: 'check-device',
    title: '安排复核',
    kind: 'business-action',
    definition: { template: 'digest', confirmation: 'inherited' },
    dependencies: [calendar.dependencies[1]],
  }
  doc.resources.push(editor, successor, reserved, template, calendar, watch, assign)
  return { kind: 'file', document: JSON.stringify(doc) }
}
async function fixture(t) {
  const f = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(f.json, '设备值班组', shiftPackage()),
    root = '/api/teams/' + team.id
  const employees = new Map(team.employees.map((x) => [x.name, x]))
  const original = employees.get('编辑'),
    next = employees.get('接班员'),
    alternate = employees.get('备用员工')
  const { peer } = await activateTeamEmployee(
    f.json,
    { ...team, employees: [original] },
    f.endpoint,
  )
  let browser
  f.closePeers(async () => {
    try {
      await browser?.close()
    } finally {
      await peer.stop()
    }
  })
  const readiness = () => f.json('GET', root + '/readiness')
  const model = (await readiness()).resources.find((r) => r.id === original.resourceId).bindings
    .model
  async function activate(person) {
    const account = await f.json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'account',
      name: person.name + '账号',
      settings: { principal: person.name, secret: { mode: 'none' } },
    })
    for (const [type, reference] of [
      ['model', model],
      ['account', account.id],
    ])
      await f.json('PUT', root + '/resources/' + person.resourceId + '/bindings', {
        type,
        reference,
      })
    await f.json('PUT', root + '/resources/' + person.resourceId + '/enabled', { enabled: true })
  }
  await activate(next)
  return {
    ...f,
    root,
    team,
    original,
    next,
    alternate,
    readiness,
    activate,
    async open(plan) {
      f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
      await f.ctx.lifecycle.flush()
      browser = await firefox.launch()
      const page = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width: 1366, height: 900 },
      })
      assert.equal(
        (
          await page.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).status(),
        200,
      )
      await page.goto(f.base + '/#plans?item=' + plan.id + '&team=' + team.id)
      await page.getByText('交接负责员工', { exact: true }).click()
      return page
    },
  }
}

test(
  'a record plan hands off to one active employee, pauses for review, checks the new grants and preserves work already assigned',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t)
    const { team, original, next, alternate, root, json, api } = f
    const plan = team.resources.find((r) => r.resource.key === 'hot-work'),
      recordType = team.resources.find((r) => r.resource.kind === 'record-type')
    const history = root + '/plans/' + plan.id + '/handoffs',
      enable = root + '/resources/' + plan.id + '/enabled',
      directory = '/api/work/plans/' + plan.id
    const source = await recordSource(json, team, '设备来源', 'http://127.0.0.1:9/synthetic')
    const grant = (worker) =>
      json('POST', root + '/employees/' + worker.id + '/record-grants', {
        recordTypeId: recordType.id,
        sourceId: source.id,
        evidence: false,
      })
    await grant(original)
    const [first, second] = await publishRecords(f.ctx, json, team, source, [
      { externalId: 'one', fields: { temperature: 30, code: 'one' } },
      { externalId: 'two', fields: { temperature: 30, code: 'two' } },
    ])
    const assign = (fact) => ({
      requestId: randomUUID(),
      factId: fact.id,
      planId: plan.id,
      action: 'assign',
    })
    const task = await json('POST', root + '/assignments', assign(first))
    assert.equal(task.employeeId, original.id)
    await json('PUT', enable, { enabled: true })
    const foreign = await recordTeam(json, '另一值班组', shiftPackage())
    const input = (person, rev = 0) => ({
      requestId: randomUUID(),
      employeeId: person.id,
      expectedRevision: rev,
      note: '下个班次负责设备检查。',
    })
    assert.equal((await api('POST', history, input(next), '')).status, 401)
    assert.equal((await api('POST', history, input(foreign.employees[0]))).status, 404)
    assert.equal((await api('POST', history, input(alternate))).status, 409)
    const page = await f.open(plan),
      form = page
        .locator('details')
        .filter({ has: page.locator('summary', { hasText: '交接负责员工' }) })
    await form.getByRole('combobox', { name: '接任员工', exact: true }).selectOption(next.id)
    await form.getByLabel('交接说明').fill('下个班次负责设备检查。')
    if (process.env.TELOA_UI_EVIDENCE) {
      for (const [size, width] of [
        ['desktop', 1366],
        ['narrow', 390],
      ]) {
        await page.setViewportSize({ width, height: 900 })
        await form.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-plan-handoff-' + size + '.png'),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    const requests = [],
      heldPlan = f.holdSuccessfulResponses('GET', directory)
    try {
      await page.route('**' + history, async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        const attempt = requests.push(route.request().postDataJSON())
        const reply = await route.fetch()
        assert.equal(reply.status(), 200)
        if (attempt === 1) return route.abort()
        if (attempt === 2)
          return route.fulfill({ json: { error: 'receipt_unavailable' }, status: 503 })
        return route.fulfill({ response: reply })
      })
      await form.getByRole('button', { name: '保存交接', exact: true }).click()
      await form.getByRole('alert').waitFor()
      const retry = form.getByRole('button', { name: '重试原保存请求' })
      await clickDuringUpdate(page, retry, async () => {
        assert.equal(await heldPlan.received, 200)
        heldPlan.release()
        await form.getByText(/计划负责人已变更/).waitFor()
      })
      await form.getByRole('alert').filter({ hasText: 'receipt_unavailable' }).waitFor()
      await page.reload()
      await form.locator('summary').click()
      await retry.click()
      await form.getByText(/已保存交接/).waitFor()
    } finally {
      heldPlan.release()
      await page.unrouteAll({ behavior: 'wait' })
    }
    assert.equal(requests.length, 3)
    assert.deepEqual(requests, [requests[0], requests[0], requests[0]])
    const [saved] = (await json('GET', history)).items
    assert.deepEqual(
      [saved.previousEmployeeId, saved.employeeId, saved.revision],
      [original.id, next.id, 1],
    )
    assert.equal((await api('POST', history, { ...requests[0], note: '不同说明' })).status, 409)
    assert.equal((await api('POST', history, input(original))).status, 409)
    assert.equal((await api('PUT', enable, { enabled: true })).status, 409)
    let row = await json('GET', directory)
    assert.deepEqual([row.employeeId, row.assigneeRevision, row.state], [next.id, 1, 'paused'])
    assert.equal((await json('GET', root + '/assignments/' + task.taskId)).employeeId, original.id)
    assert.equal((await json('GET', root + '/assignments')).tasks.length, 1)
    await json('PUT', root + '/resources/' + original.resourceId + '/enabled', { enabled: false })
    const ready = (await f.readiness()).resources.find((r) => r.id === plan.id)
    assert.deepEqual(ready.missing, [])
    assert.equal(ready.assigneeRevision, 1)
    const choices = () =>
      json(
        'GET',
        root +
          '/records/' +
          second.recordId +
          '/versions/' +
          second.recordVersionId +
          '/assignment-actions?fact=' +
          second.id,
      )
    const receiver = async () =>
      (await choices()).actions[0].assignees.find((r) => r.planId === plan.id)
    assert.equal((await receiver()).employeeId, next.id)
    const responsibilities = (employee) =>
      json('GET', '/api/work/plans?' + new URLSearchParams({ team: team.id, employee }))
    assert.equal(
      (await responsibilities(original.id)).items.some((entry) => entry.id === plan.id),
      false,
    )
    assert.equal(
      (await responsibilities(next.id)).items.filter((entry) => entry.id === plan.id).length,
      1,
    )
    assert.equal((await receiver()).available, false)
    const refused = await api('POST', root + '/assignments', assign(second))
    assert.equal(refused.status, 404)
    assert.deepEqual(await refused.json(), { error: 'record_not_visible' })
    await grant(next)
    assert.equal((await receiver()).available, true)
    await json('PUT', enable, { enabled: true, expectedAssigneeRevision: 1 })
    const newer = await json('POST', root + '/assignments', assign(second))
    assert.equal(newer.employeeId, next.id)
    assert.equal((await json('GET', root + '/assignments/' + task.taskId)).employeeId, original.id)
    const now = new Date().toISOString()
    const automatic = await f.ctx.businessRecords.commitPage(
      await json('GET', '/api/session'),
      team.id,
      source.id,
      source.ruleId,
      { kind: 'platform' },
      {
        cursor: 'end',
        nextCursor: 'next-shift',
        batchKey: 'next-shift',
        coverage: { from: now, to: now },
        gaps: [],
        readings: [
          {
            eventKey: 'new-shift',
            externalId: 'three',
            revision: '1',
            order: '1',
            occurredAt: now,
            withdrawn: false,
            fields: { temperature: 30, code: 'three' },
          },
        ],
      },
    )
    const factId = automatic.factIds[0]
    const activity = await until(
      () => json('GET', root + '/plans/' + plan.id + '/activity'),
      (page) => page.inputs.some((input) => input.factId === factId),
      'the enabled plan to process the new source change',
    )
    const decision = activity.inputs.find((input) => input.factId === factId)
    assert.equal(decision.outcome, 'assigned', `Unexpected plan outcome: ${decision.reason}`)
    assert.ok(decision.taskId)
    const assigned = await json('GET', root + '/assignments')
    const newTask = assigned.tasks.find((task) => task.factId === factId)
    assert.equal(newTask?.taskId, decision.taskId)
    assert.equal(newTask.employeeId, next.id)
    const pkg = { title: '值班包', version: '1.0.0', description: '合成设备', materials: [] }
    const exportRoot = root + '/exports',
      preview = await json('POST', exportRoot + '/preview', pkg)
    const download = await api('POST', exportRoot + '/download', { ...pkg, digest: preview.digest })
    assert.equal(download.status, 200)
    const text = await download.text()
    assert.equal(text.includes(saved.note), false)
    assert.equal(text.includes(next.id), false)
    const exported = JSON.parse(text).resources.find((r) => r.key === 'hot-work')
    assert.equal(
      exported.dependencies.find((r) => r.name === exported.definition.employee).resource.key,
      'editor',
    )
    await json('PUT', root + '/resources/' + original.resourceId + '/enabled', { enabled: true })
    await f.activate(alternate)
    const race = await Promise.all([
      api('POST', history, input(original, 1)),
      api('POST', history, input(alternate, 1)),
    ])
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409])
    assert.deepEqual(
      (await json('GET', history)).items.map((x) => x.revision),
      [2, 1],
    )
    assert.equal((await json('POST', history, requests[0])).revision, 1)
    assert.equal((await json('GET', directory)).assigneeRevision, 2)
    assert.equal((await json('GET', root + '/assignments/' + newer.taskId)).employeeId, next.id)
  },
)

test(
  'a paused schedule rejects its previous occurrence and the reviewed schedule assigns the next occurrence to the successor',
  { timeout: 90000 },
  async (t) => {
    const f = await fixture(t),
      { json, root, team, next } = f
    const plan = team.resources.find((r) => r.resource.key === 'daily'),
      enable = root + '/resources/' + plan.id + '/enabled',
      history = root + '/plans/' + plan.id + '/handoffs'
    await json('PUT', enable, { enabled: true, timezone: 'UTC' })
    const saved = await json('POST', history, {
      employeeId: next.id,
      expectedRevision: 0,
      requestId: randomUUID(),
      note: '下一次简报由接班员整理。',
    })
    const schedules = new PlanSchedules(f.ctx.database)
    const first = new Date().toISOString()
    await schedules.fire(plan.id, 1, 'old-schedule', randomUUID(), first, first)
    assert.equal((await json('GET', root + '/assignments')).tasks.length, 0)
    await json('PUT', enable, { enabled: true, expectedAssigneeRevision: saved.revision })
    const revision = (
      await f.ctx.database.pool.query('SELECT revision FROM work_plan_schedules WHERE plan_id=$1', [
        plan.id,
      ])
    ).rows[0].revision
    const when = new Date().toISOString(),
      run = randomUUID()
    await Promise.all([
      schedules.fire(plan.id, revision, 'current', run, when, when),
      schedules.fire(plan.id, revision, 'current', run, when, when),
    ])
    const tasks = await until(
      () => json('GET', root + '/assignments'),
      (page) => page.tasks.length === 1,
      'the next scheduled task',
    )
    assert.equal(tasks.tasks[0].employeeId, next.id)
    assert.equal(tasks.tasks[0].planId, plan.id)
  },
)

test(
  'handing off an already assigned record task rechecks the successor grant for that source without changing the plan',
  { timeout: 85000 },
  async (t) => {
    const f = await fixture(t)
    const { team, original, next, root, json, api } = f
    const plan = team.resources.find((r) => r.resource.key === 'hot-work')
    const type = team.resources.find((r) => r.resource.kind === 'record-type')
    const source = await recordSource(json, team, '值班来源', 'http://127.0.0.1:9/synthetic')
    const other = await recordSource(json, team, '另一来源', 'http://127.0.0.1:9/unrelated')
    const grant = (person, src) =>
      json('POST', root + '/employees/' + person.id + '/record-grants', {
        recordTypeId: type.id,
        sourceId: src.id,
        evidence: false,
      })
    await grant(original, source)
    await grant(next, other)
    const [fact] = await publishRecords(f.ctx, json, team, source, [
      { externalId: 'shift', fields: { temperature: 30, code: 'handover' } },
    ])
    const task = await json('POST', root + '/assignments', {
      requestId: randomUUID(),
      factId: fact.id,
      planId: plan.id,
      action: 'assign',
    })
    const path = root + '/assignments/' + task.taskId + '/responsibility'
    const view = () => json('GET', path)
    assert.deepEqual((await view()).candidates, [])
    const access = await grant(next, source)
    const reviewed = await view(),
      candidate = reviewed.candidates.find((row) => row.employeeId === next.id)
    assert.ok(candidate)
    const command = {
      requestId: randomUUID(),
      expected: reviewed.expected,
      target: {
        kind: 'employee',
        employeeId: next.id,
        profileRevision: candidate.profileRevision,
        lifecycleRevision: candidate.lifecycleRevision,
      },
      note: '只转交本项设备复核',
    }
    await json('DELETE', root + '/employees/' + next.id + '/record-grants/' + access.id)
    assert.equal((await api('POST', path, command)).status, 409)
    await grant(next, source)
    const moved = await json('POST', path, command)
    assert.equal(moved.employeeId, next.id)
    assert.equal((await json('GET', '/api/work/plans/' + plan.id)).employeeId, original.id)
    assert.equal((await json('GET', root + '/assignments/' + task.taskId)).factId, fact.id)
    assert.deepEqual(
      (await json('GET', root + '/employees/' + next.id + '/record-grants')).grants.map(
        (g) => g.evidence,
      ),
      [false, false],
    )
  },
)

test('employee view cannot administer a plan or dispatch work from an owner record', async (t) => {
  const { ctx, json, api } = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(json, '计划权限核对')
  const employee = team.employees[0]
  const plan = team.resources.find((row) => row.resource.kind === 'plan')
  const root = '/api/teams/' + team.id
  const path = root + '/plans/' + plan.id
  const resource = root + '/resources/' + plan.id
  const fact = randomUUID()
  const requestId = randomUUID()
  const scoped = '?asEmployee=' + employee.id
  const stored = async () =>
    (
      await ctx.database.pool.query('SELECT enabled,settings FROM team_resources WHERE id=$1', [
        plan.id,
      ])
    ).rows[0]
  const initial = await stored()
  for (const [method, endpoint, body] of [
    ['PUT', path + '/reviewer', { kind: 'owner' }],
    [
      'POST',
      path + '/handoffs',
      { employeeId: employee.id, expectedRevision: 0, note: '交接', requestId },
    ],
    ['GET', path + '/handoffs'],
    ['GET', path + '/occurrences'],
    ['GET', path + '/activity'],
    ['GET', path + '/schedule'],
    ['GET', path + '/inputs/' + fact],
    [
      'GET',
      root + '/records/' + randomUUID() + '/versions/' + randomUUID() + '/assignment-actions',
    ],
    ['POST', root + '/assignments', { planId: plan.id, factId: fact, action: 'assign', requestId }],
    ['PUT', resource + '/enabled', { enabled: true }],
    ['PUT', resource + '/bindings', { type: 'account', reference: randomUUID() }],
  ]) {
    assert.equal((await api(method, endpoint + scoped, body, '')).status, 401, endpoint)
    assert.equal((await api(method, endpoint + scoped, body)).status, 403, endpoint)
  }
  assert.deepEqual(await stored(), initial)
  assert.deepEqual((await json('GET', path + '/handoffs')).items, [])
  assert.equal(
    (
      await ctx.database.pool.query('SELECT 1 FROM work_assignment_requests WHERE request_id=$1', [
        requestId,
      ])
    ).rowCount,
    0,
  )
  assert.deepEqual(await json('PUT', path + '/reviewer', { kind: 'owner' }), { kind: 'owner' })
  assert.deepEqual((await stored()).settings.reviewer, { kind: 'owner' })
})
