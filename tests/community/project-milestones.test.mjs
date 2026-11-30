import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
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
