import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'

test('a project has one final milestone by default and confirms a scoped initial plan once', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(f.json, '里程碑合成团队')
  const { employee, peer } = await activateTeamEmployee(f.json, team, f.endpoint)
  f.closePeers(() => peer.stop())
  const project = (title) =>
    f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title, goal: '核对交付', acceptance: '保存完成记录', employeeIds: [employee.id] },
    })
  const a = await project('甲项目'),
    b = await project('乙项目')
  const root = (p) => '/api/projects/' + p.id
  const milestones = (p) => root(p) + '/milestones'
  const taskInput = (expectedRevision, extra = {}) => ({
    requestId: randomUUID(),
    expectedRevision,
    employeeId: employee.id,
    title: '核对一期',
    goal: '核对数据',
    criteria: '写明依据',
    ...extra,
  })
  const first = await f.json('POST', root(a) + '/tasks', taskInput(0))
  const foreign = await f.json('POST', root(b) + '/tasks', taskInput(0))
  assert.equal((await f.api('GET', milestones(a), undefined, '')).status, 401)
  assert.equal((await f.api('GET', milestones(a) + '?asEmployee=' + employee.id)).status, 403)
  assert.deepEqual(await f.json('GET', milestones(a)), {
    projectId: a.id,
    revision: 0,
    canArrange: true,
    unassignedTaskIds: [],
    milestones: [
      {
        id: a.id,
        title: '甲项目',
        acceptance: '保存完成记录',
        implicit: true,
        final: true,
        taskIds: [first.taskId],
      },
    ],
  })
  const plan = {
    requestId: randomUUID(),
    expectedRevision: 0,
    milestones: [
      { title: '阶段核对', acceptance: '逐项比对', taskIds: [first.taskId] },
      { title: '最终成果', acceptance: '保存定稿' },
    ],
  }
  assert.equal(
    (await f.api('POST', milestones(a) + '?asEmployee=' + employee.id, plan)).status,
    403,
  )
  assert.equal(
    (
      await f.api('POST', milestones(a), {
        ...plan,
        requestId: randomUUID(),
        milestones: [{ ...plan.milestones[0], taskIds: [foreign.taskId] }],
      })
    ).status,
    404,
  )
  assert.equal((await f.json('GET', milestones(a))).revision, 0)
  const [confirmed, retry] = await Promise.all([
    f.json('POST', milestones(a), plan),
    f.json('POST', milestones(a), plan),
  ])
  assert.deepEqual(confirmed, { id: a.id, revision: 1 })
  assert.deepEqual(retry, confirmed)
  assert.equal((await f.json('GET', '/api/projects/requests/' + plan.requestId)).revision, 1)
  const saved = await f.json('GET', milestones(a))
  assert.deepEqual(saved.milestones, [
    {
      id: saved.milestones[0].id,
      title: '阶段核对',
      acceptance: '逐项比对',
      implicit: false,
      final: false,
      taskIds: [first.taskId],
    },
    {
      id: saved.milestones[1].id,
      title: '最终成果',
      acceptance: '保存定稿',
      implicit: false,
      final: true,
      taskIds: [],
    },
  ])
  assert.notEqual(saved.milestones[0].id, saved.milestones[1].id)
  assert.equal(
    (await f.api('POST', milestones(a), { ...plan, requestId: randomUUID(), expectedRevision: 1 }))
      .status,
    409,
  )
  const final = saved.milestones[1].id
  assert.equal(
    (await f.api('POST', root(b) + '/tasks', taskInput(0, { milestoneId: final }))).status,
    404,
  )
  const planned = await f.json('POST', root(a) + '/tasks', taskInput(1, { milestoneId: final }))
  const unassigned = await f.json('POST', root(a) + '/tasks', taskInput(1))
  const updated = await f.json('GET', milestones(a))
  assert.deepEqual(updated.milestones[1].taskIds, [planned.taskId])
  assert.deepEqual(updated.unassignedTaskIds, [unassigned.taskId])
  assert.deepEqual((await f.json('GET', milestones(b))).milestones[0].taskIds, [foreign.taskId])
  assert.equal((await f.json('GET', root(a))).state, 'planning')
})

test('the project workbench confirms one plan, recovers its receipt and dispatches into the selected stage', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const team = await recordTeam(f.json, '合成规划组')
  const { employee, peer } = await activateTeamEmployee(f.json, team, f.endpoint)
  f.closePeers(() => peer.stop())
  const project = await f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: { title: '分阶段项目', goal: '按两期交付', employeeIds: [employee.id] },
  })
  const root = '/api/projects/' + project.id
  const existing = await f.json('POST', root + '/tasks', {
    requestId: randomUUID(),
    expectedRevision: 0,
    employeeId: employee.id,
    title: '原任务',
    goal: '保留归属',
    criteria: '核对记录',
  })
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 390, height: 844 },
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
  await page.goto(f.base + '/#projects?project=' + project.id)
  const stages = page.getByRole('region', { name: '里程碑', exact: true })
  await stages.getByText('项目最终成果', { exact: true }).waitFor()
  await stages.getByRole('button', { name: '安排里程碑', exact: true }).press('Enter')
  const plan = page.getByRole('dialog', { name: '安排里程碑', exact: true })
  await plan.getByRole('textbox', { name: '里程碑', exact: true }).fill('阶段核对')
  await plan.getByRole('textbox', { name: '验收标准', exact: true }).fill('列出源记录')
  await plan.getByRole('button', { name: '添加里程碑', exact: true }).press('Enter')
  const final = plan.getByRole('group', { name: '里程碑 2' })
  await final.getByRole('textbox', { name: '里程碑', exact: true }).fill('合成定稿')
  await final.getByRole('textbox', { name: '验收标准', exact: true }).fill('核对指定版本')
  await plan
    .getByRole('combobox', { name: /^原任务 · 合成规划组/ })
    .selectOption({ label: '阶段核对' })
  const lost = f.dropNextResponse('POST', root + '/milestones')
  await plan.getByRole('button', { name: '确认安排', exact: true }).press('Enter')
  assert.equal(await lost, 200)
  const check = stages.getByRole('button', { name: '核对上次结果', exact: true })
  await page.reload()
  await check.press('Enter')
  await check.waitFor({ state: 'hidden' })
  await stages.getByText('合成定稿', { exact: true }).waitFor()
  const confirmed = await f.json('GET', root + '/milestones')
  assert.equal(confirmed.revision, 1)
  assert.deepEqual(confirmed.milestones[0].taskIds, [existing.taskId])
  await page.getByRole('button', { name: '创建任务', exact: true }).press('Enter')
  const task = page.getByRole('dialog')
  await task.getByRole('textbox', { name: '工作目标', exact: true }).fill('办理最终交付')
  await task.getByRole('textbox', { name: '验收标准', exact: true }).fill('保留固定回执')
  await task
    .getByRole('combobox', { name: '里程碑', exact: true })
    .selectOption({ label: '合成定稿' })
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === root + '/tasks' && r.request().method() === 'POST' && r.ok(),
    ),
    task.getByRole('button', { name: '创建任务', exact: true }).press('Enter'),
  ])
  const created = await response.json()
  assert.equal(response.request().postDataJSON().milestoneId, confirmed.milestones[1].id)
  assert.deepEqual((await f.json('GET', root + '/milestones')).milestones[1].taskIds, [
    created.taskId,
  ])
})
