import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { openProjectReportTask, reviewReport } from './project-report-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

const projectPath = (project) => '/api/projects/' + project.id
const stagePath = (project, stage) => projectPath(project) + '/milestones/' + stage + '/deliveries'
const deliveryPath = (project, delivery) =>
  projectPath(project) + '/milestone-deliveries/' + delivery.deliveryId
const submission = (expectedRevision, options = {}) => ({
  requestId: randomUUID(),
  expectedRevision,
  baseVersion: 0,
  title: '阶段成果',
  body: '这是负责人整理的独立成果。',
  reports: [],
  ...options,
})
const review = (decision, checks) => ({
  requestId: randomUUID(),
  decision,
  checks,
  reason: '按阶段验收标准核对',
})

test('a stage delivery pins the chosen report and only the owner can settle its fixed criteria', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(f.json, '阶段成果合成团队')
  const { employee, peer } = await activateTeamEmployee(f.json, team, f.endpoint)
  f.closePeers(() => peer.stop())
  const create = (title) =>
    f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title, goal: '按阶段交付', employeeIds: [employee.id], leaderId: employee.id },
    })
  const main = await create('甲项目')
  const other = await create('乙项目')
  const task = await openProjectReportTask(f.json, main, team, '甲项目的任务报告')
  const foreignTask = await openProjectReportTask(f.json, other, team, '乙项目的任务报告')
  const originalReport = await task.submit(0, '既定选择的依据')
  const foreignReport = await foreignTask.submit(0, '无关项目的依据')
  const planPath = projectPath(main) + '/milestones'
  await f.json('POST', planPath, {
    requestId: randomUUID(),
    expectedRevision: 0,
    milestones: [
      { title: '核对阶段', acceptance: '验收数据\n验收依据', taskIds: [task.taskId] },
      { title: '项目定稿', acceptance: '验收最终成果' },
    ],
  })
  const {
    milestones: [first, final],
  } = await f.json('GET', planPath)
  const firstPath = stagePath(main, first.id)
  const initial = submission(1, { reports: [{ taskId: task.taskId, version: 1 }] })
  assert.deepEqual(await f.json('GET', firstPath), { items: [], next: null })
  assert.equal((await f.api('POST', firstPath, initial)).status, 403)
  assert.equal((await f.api('POST', firstPath + '?asEmployee=' + employee.id, initial)).status, 403)
  const { submitProjectMilestone } =
    await import('../../packages/teloa/platform/lib/domains/projects/milestone-deliveries.js')
  const { id: workspaceId, userId } = (
    await f.ctx.database.pool.query('SELECT id,owner_id AS "userId" FROM workspaces')
  ).rows[0]
  const owner = { userId, workspace: { id: workspaceId } }
  const asLead = (stage, input, actorId = employee.id) =>
    f.ctx.database.transaction((client) =>
      submitProjectMilestone(
        client,
        owner,
        main.id,
        stage.id,
        { kind: 'employee', id: actorId },
        input,
      ),
    )
  await assert.rejects(asLead(first, initial, randomUUID()), /milestone_leader_required/)
  await assert.rejects(
    asLead(
      first,
      submission(1, { reports: [{ taskId: foreignTask.taskId, version: foreignReport.version }] }),
    ),
    /milestone_report_not_found/,
  )
  assert.equal((await f.json('GET', planPath)).revision, 1)
  assert.deepEqual(await f.json('GET', firstPath), { items: [], next: null })

  const delivered = await asLead(first, initial)
  assert.deepEqual(await asLead(first, initial), delivered)
  const command = await f.json('GET', '/api/projects/requests/' + initial.requestId)
  assert.equal(command.deliveryId, delivered.deliveryId)
  assert.equal(command.version, 1)
  assert.equal((await f.json('GET', projectPath(main))).state, 'running')
  const path = deliveryPath(main, delivered)
  assert.equal((await f.api('GET', deliveryPath(other, delivered))).status, 404)
  assert.equal((await f.api('GET', path, undefined, '')).status, 401)
  const attention = '/workbench/attention/' + delivered.deliveryId
  const notice = await f.json('GET', attention)
  assert.equal(notice.sourceKind, 'project-milestone')
  assert.equal(notice.sourceId, delivered.deliveryId)
  assert.equal(notice.projectId, main.id)

  await task.command(reviewReport(originalReport, 'return'))
  const secondReport = await task.submit(1, '任务报告新版本')
  const pinned = await f.json('GET', path)
  assert.equal(pinned.body, initial.body)
  assert.deepEqual(pinned.criteria, ['验收数据', '验收依据'])
  assert.deepEqual(
    pinned.reports.map(({ reportId, version }) => [reportId, version]),
    [[originalReport.reportId, 1]],
  )
  const reviewPath = path + '/review'
  assert.equal(
    (await f.api('POST', reviewPath + '?asEmployee=' + employee.id, review('accept', [true, true])))
      .status,
    403,
  )
  assert.equal((await f.api('POST', reviewPath, review('accept', [true, false]))).status, 422)
  assert.equal((await f.json('GET', path)).status, 'submitted')
  await f.json('POST', reviewPath, review('return', [true, false]))
  assert.ok((await f.json('GET', attention)).resolvedAt)
  const revised = await asLead(
    first,
    submission(delivered.revision + 1, {
      baseVersion: 1,
      title: '阶段成果修订',
      reports: [{ taskId: task.taskId, version: 2 }],
    }),
  )
  const revisedPath = deliveryPath(main, revised)
  const revisedContent = await f.json('GET', revisedPath)
  assert.equal(revisedContent.reports[0].reportId, secondReport.reportId)
  assert.equal((await f.json('GET', path)).status, 'returned')
  const history = await f.json('GET', firstPath)
  assert.deepEqual(
    history.items.map(({ version, status }) => [version, status]),
    [
      [2, 'submitted'],
      [1, 'returned'],
    ],
  )
  const accept = review('accept', [true, true])
  const accepted = await f.json('POST', revisedPath + '/review', accept)
  assert.deepEqual(await f.json('POST', revisedPath + '/review', accept), accepted)
  assert.equal((await f.json('GET', projectPath(main))).state, 'running')
  const last = await asLead(final, submission(accepted.revision, { title: '最终成果' }))
  assert.equal((await f.json('GET', projectPath(main))).state, 'review')
  await f.json('POST', deliveryPath(main, last) + '/review', review('accept', [true]))
  assert.equal((await f.json('GET', projectPath(main))).state, 'completed')
})

test('an owner-led project delivers an implicit final milestone and retains it after return', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const project = await f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: {
      title: '本人负责的项目',
      goal: '统一验收',
      acceptance: '确认成果正文',
      employeeIds: [],
    },
  })
  const path = stagePath(project, project.id)
  const first = await f.json('POST', path, submission(0))
  const content = await f.json('GET', deliveryPath(project, first))
  assert.equal(content.author.kind, 'owner')
  assert.equal(content.final, true)
  assert.equal((await f.json('GET', projectPath(project))).state, 'review')
  const returned = await f.json(
    'POST',
    deliveryPath(project, first) + '/review',
    review('return', [false]),
  )
  const plan = {
    requestId: randomUUID(),
    expectedRevision: returned.revision,
    milestones: [{ title: '替换已送审的范围', acceptance: '重新安排' }],
  }
  assert.equal((await f.api('POST', projectPath(project) + '/milestones', plan)).status, 409)
  const second = await f.json('POST', path, submission(returned.revision, { baseVersion: 1 }))
  assert.equal(second.version, 2)
  await f.json('POST', deliveryPath(project, second) + '/review', review('accept', [true]))
  assert.equal((await f.json('GET', projectPath(project))).state, 'completed')
})
