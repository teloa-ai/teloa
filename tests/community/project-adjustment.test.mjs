import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { submitProjectAdjustment } from '../../packages/teloa/protocol/lib/index.js'
import { proposeAdjustment } from '../../packages/teloa/platform/lib/domains/projects/adjustments.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openProjectReportTask } from './project-report-fixture.mjs'

test('only the owner adopts an exact project adjustment and a changed project rejects older proposals', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(f.json, '调整申请合成团队')
  const { employee, peer } = await activateTeamEmployee(f.json, team, f.endpoint)
  f.closePeers(() => peer.stop())
  const create = (title) =>
    f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: {
        title,
        goal: '原项目目标',
        scope: '原范围',
        dueDate: '2027-01-20',
        employeeIds: [employee.id],
      },
    })
  const current = await create('甲项目')
  const other = await create('乙项目')
  const root = '/api/projects/' + current.id
  const task = await openProjectReportTask(f.json, current, team, '受影响任务')
  const external = await openProjectReportTask(f.json, other, team, '其他项目任务')
  const {
    id: workspaceId,
    userId,
    membership,
  } = (
    await f.ctx.database.pool.query(
      `SELECT w.id,w.owner_id AS "userId",m.membership_id AS membership
       FROM projects p JOIN workspaces w ON w.id=p.workspace_id
       JOIN project_members m ON m.project_id=p.id WHERE p.id=$1 AND m.employee_id=$2`,
      [current.id, employee.id],
    )
  ).rows[0]
  const owner = { userId, workspace: { id: workspaceId } }
  const proposal = (options = {}) =>
    submitProjectAdjustment.parse({
      requestId: randomUUID(),
      expectedRevision: 0,
      settings: { goal: '修订目标', outOfScope: '二期事项', dueDate: null },
      reason: '原期限已无适用依据',
      impact: { taskIds: [task.taskId], budget: '额度不变' },
      ...options,
    })
  const submit = (cmd, member = membership) =>
    f.ctx.database.transaction((client) =>
      proposeAdjustment(client, owner, current.id, { id: employee.id, membership: member }, cmd),
    )
  await assert.rejects(submit(proposal(), randomUUID()), /project_adjustment_leader_required/)
  await assert.rejects(
    submit(proposal({ impact: { taskIds: [external.taskId], budget: '' } })),
    /project_task_not_found/,
  )
  assert.deepEqual(await f.json('GET', root + '/adjustments'), { items: [], next: null })
  const firstCommand = proposal()
  const applied = await submit(firstCommand)
  assert.deepEqual(await submit(firstCommand), applied)
  const competing = await submit(proposal({ settings: { scope: '第二种范围' } }))
  const item = root + '/adjustments/' + applied.adjustmentId
  assert.equal((await f.json('GET', root)).goal, '原项目目标')
  assert.deepEqual((await f.json('GET', item)).previous, {
    goal: '原项目目标',
    outOfScope: '',
    dueDate: '2027-01-20',
  })
  assert.equal((await f.api('GET', item + '?asEmployee=' + employee.id)).status, 403)
  assert.equal(
    (await f.api('GET', '/api/projects/' + other.id + '/adjustments/' + applied.adjustmentId))
      .status,
    404,
  )
  const noticePath = '/workbench/attention/' + applied.adjustmentId
  const notice = await f.json('GET', noticePath)
  assert.equal(notice.projectId, current.id)
  assert.equal(notice.sourceKind, 'project-adjustment')
  const approve = { requestId: randomUUID(), decision: 'adopt', reason: '确认调整说明与影响' }
  assert.equal(
    (await f.api('POST', item + '/review?asEmployee=' + employee.id, approve)).status,
    403,
  )
  assert.equal((await f.api('POST', item + '/review', approve, '')).status, 401)
  const receipt = await f.json('POST', item + '/review', approve)
  assert.equal(receipt.revision, 1)
  assert.deepEqual(await f.json('POST', item + '/review', approve), receipt)
  const originalReceipt = await f.json('GET', '/api/projects/requests/' + approve.requestId)
  assert.equal(originalReceipt.adjustmentId, applied.adjustmentId)
  const saved = await f.json('GET', root)
  assert.equal(saved.goal, '修订目标')
  assert.equal(saved.scope, '原范围')
  assert.equal(saved.outOfScope, '二期事项')
  assert.equal(saved.dueDate, null)
  assert.equal((await f.json('GET', item)).review.appliedRevision, 1)
  assert.ok((await f.json('GET', noticePath)).resolvedAt)
  const otherReview = root + '/adjustments/' + competing.adjustmentId + '/review'
  assert.equal(
    (await f.api('POST', otherReview, { ...approve, requestId: randomUUID() })).status,
    409,
  )
  const returned = await f.json('POST', otherReview, {
    ...approve,
    requestId: randomUUID(),
    decision: 'return',
  })
  assert.equal(returned.revision, 1)
  assert.equal((await f.json('GET', root)).scope, '原范围')
})
