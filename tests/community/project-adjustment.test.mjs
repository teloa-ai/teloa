import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { resolve } from 'node:path'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { submitProjectAdjustment } from '../../packages/teloa/protocol/lib/index.js'
import { proposeAdjustment } from '../../packages/teloa/platform/lib/domains/projects/adjustments.js'
import { submitProjectMilestone } from '../../packages/teloa/platform/lib/domains/projects/milestone-deliveries.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openProjectReportTask } from './project-report-fixture.mjs'

test('only the owner adopts an exact project adjustment and a changed project rejects older proposals', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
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
  const competing = await submit(
    proposal({ settings: { scope: '第二种范围' }, reason: '另一份范围申请' }),
  )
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
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(12000)
  assert.ok(
    (
      await page.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  await page.goto(f.base + '/#projects?project=' + current.id, {
    waitUntil: 'domcontentloaded',
  })
  const history = page.getByRole('region', { name: '调整申请' })
  await history.getByRole('link', { name: firstCommand.reason }).press('Enter')
  await page.waitForURL((url) => url.hash === '#attention?item=' + applied.adjustmentId)
  const card = page.locator('[data-project-adjustment="' + applied.adjustmentId + '"]')
  await card.getByText('原值 · 原项目目标').waitFor()
  await card.getByText('申请值 · 修订目标').waitFor()
  assert.match(
    await card.getByRole('link', { name: '受影响任务' }).getAttribute('href'),
    new RegExp(task.taskId),
  )
  await card.getByRole('textbox', { name: '验收意见' }).fill(approve.reason)
  const posted = page.waitForRequest(
    (req) => req.method() === 'POST' && req.url().endsWith(item + '/review'),
  )
  const lost = f.dropNextResponse('POST', item + '/review')
  await card.getByRole('button', { name: '采用这份修改' }).press('Enter')
  assert.equal(await lost, 200)
  const command = (await posted).postDataJSON()
  await page.reload({ waitUntil: 'domcontentloaded' })
  const check = card.getByRole('button', { name: '核对上次结果' })
  await check.press('Enter')
  await check.waitFor({ state: 'hidden' })
  await card.getByText(/已采纳/).waitFor()
  const receipt = await f.json('POST', item + '/review', command)
  assert.equal(receipt.revision, 1)
  assert.deepEqual(await f.json('POST', item + '/review', command), receipt)
  const originalReceipt = await f.json('GET', '/api/projects/requests/' + command.requestId)
  assert.equal(originalReceipt.adjustmentId, applied.adjustmentId)
  const saved = await f.json('GET', root)
  assert.equal(saved.goal, '修订目标')
  assert.equal(saved.scope, '原范围')
  assert.equal(saved.outOfScope, '二期事项')
  assert.equal(saved.dueDate, null)
  assert.equal((await f.json('GET', item)).review.appliedRevision, 1)
  assert.ok((await f.json('GET', noticePath)).resolvedAt)
  const otherReview = root + '/adjustments/' + competing.adjustmentId + '/review'
  await page.goto(f.base + '/#attention?item=' + competing.adjustmentId, {
    waitUntil: 'domcontentloaded',
  })
  const stale = page.locator('[data-project-adjustment="' + competing.adjustmentId + '"]')
  await stale.getByRole('textbox', { name: '验收意见' }).fill('已在另一份申请中确认')
  assert.ok(await stale.getByRole('button', { name: '采用这份修改' }).isDisabled())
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

  const planPath = root + '/milestones'
  const assign = (title, expectedRevision, milestoneId) =>
    f.json('POST', root + '/tasks', {
      requestId: randomUUID(),
      expectedRevision,
      employeeId: employee.id,
      milestoneId,
      title,
      goal: '补齐一期依据',
      criteria: '核对完整',
    })
  const unsorted = await assign('移除阶段后仍留在项目的任务', 1)
  await f.json('POST', planPath, {
    requestId: randomUUID(),
    expectedRevision: 1,
    milestones: [
      { title: '初审', acceptance: '比对原记录', taskIds: [task.taskId] },
      { title: '原定稿阶段', acceptance: '保存定稿', taskIds: [unsorted.taskId] },
    ],
  })
  const originalPlan = await f.json('GET', planPath)
  const originalStage = originalPlan.milestones[0]
  const stageProposal = (milestones, expectedRevision = originalPlan.revision) =>
    proposal({ expectedRevision, settings: { milestones }, reason: '按新顺序完成阶段核对' })
  const replacement = [
    { title: '新增交接', acceptance: '核对交接人' },
    { id: originalStage.id, title: '复核阶段', acceptance: '写明复核依据' },
  ]
  await assert.rejects(
    submit(stageProposal([{ ...replacement[1], id: randomUUID() }])),
    /project_milestone_not_found/,
  )
  await assert.rejects(
    submit(stageProposal([{ ...replacement[0], taskIds: [external.taskId] }])),
    /project_task_not_found/,
  )
  await assert.rejects(
    submit(stageProposal([{ ...replacement[0], taskIds: [task.taskId] }, replacement[1]])),
    /project_task_multiple_milestones/,
  )
  const outdated = await submit(stageProposal(replacement))
  assert.deepEqual(await f.json('GET', planPath), originalPlan)
  const later = await assign('期间交办的任务', originalPlan.revision, originalStage.id)
  const outdatedPath = root + '/adjustments/' + outdated.adjustmentId
  assert.equal((await f.json('GET', outdatedPath)).milestonePlanChanged, true)
  assert.equal(
    (await f.api('POST', outdatedPath + '/review', { ...approve, requestId: randomUUID() })).status,
    409,
  )
  const planCommand = stageProposal(replacement)
  const planRequest = await submit(planCommand)
  assert.deepEqual(await submit(planCommand), planRequest)
  const planReview = root + '/adjustments/' + planRequest.adjustmentId
  const planDetail = await f.json('GET', planReview)
  assert.equal(planDetail.milestonePlanChanged, false)
  assert.deepEqual(
    new Set(planDetail.settings.milestones[1].taskIds),
    new Set([task.taskId, later.taskId]),
  )
  await page.goto(f.base + '/#attention?item=' + planRequest.adjustmentId, {
    waitUntil: 'domcontentloaded',
  })
  const planCard = page.locator('[data-project-adjustment="' + planRequest.adjustmentId + '"]')
  const comparison = planCard.getByRole('group', { name: '里程碑' })
  await comparison.getByText('初审', { exact: true }).waitFor()
  await comparison.getByText('复核阶段', { exact: true }).waitFor()
  await comparison.getByText('写明复核依据', { exact: true }).waitFor()
  assert.equal(await comparison.getByRole('link', { name: '期间交办的任务' }).count(), 2)
  await planCard.getByRole('textbox', { name: '验收意见' }).fill('确认新顺序与任务归属')
  await planCard.getByRole('button', { name: '采用这份修改' }).press('Enter')
  await planCard.getByText(/已采纳/).waitFor()
  const acceptedPlan = await f.json('GET', planPath)
  assert.equal(acceptedPlan.revision, originalPlan.revision + 1)
  assert.deepEqual(
    acceptedPlan.milestones.map((stage) => stage.title),
    ['新增交接', '复核阶段'],
  )
  assert.equal(acceptedPlan.milestones[1].id, originalStage.id)
  assert.deepEqual(acceptedPlan.unassignedTaskIds, [unsorted.taskId])
  assert.deepEqual(
    new Set(acceptedPlan.milestones[1].taskIds),
    new Set([task.taskId, later.taskId]),
  )
  assert.equal((await f.json('GET', root)).goal, '修订目标')
  assert.equal((await f.json('GET', planReview)).review.appliedRevision, acceptedPlan.revision)
  const deliver = (id, expectedRevision, title, baseVersion = 0) =>
    f.ctx.database.transaction((client) =>
      submitProjectMilestone(
        client,
        owner,
        current.id,
        id,
        { kind: 'employee', id: employee.id },
        {
          requestId: randomUUID(),
          expectedRevision,
          baseVersion,
          title,
          body: '已按要求核对并形成成果。',
          reports: [],
        },
      ),
    )
  const [middle, final] = acceptedPlan.milestones.map(({ id, title, acceptance }) => ({
    id,
    title,
    acceptance,
  }))
  const middleTask = await assign('已提交阶段的任务', acceptedPlan.revision, middle.id)
  const sent = await deliver(middle.id, acceptedPlan.revision, '交接成果')
  const deliveryPath = (receipt) => root + '/milestone-deliveries/' + receipt.deliveryId
  const originalDelivery = await f.json('GET', deliveryPath(sent))
  const frozen = [
    [final],
    [final, middle],
    [{ ...middle, title: '另起名称' }, final],
    [{ ...middle, acceptance: '更换验收要求' }, final],
    [{ ...middle, taskIds: [] }, final],
  ]
  for (const draft of frozen) {
    await assert.rejects(submit(stageProposal(draft, sent.revision)), /project_milestone_fixed/)
  }
  assert.equal((await f.json('GET', planPath)).revision, sent.revision)
  const newFinal = { ...final, title: '汇总复核与交付', acceptance: '汇总全部复核依据' }
  const future = [middle, { title: '补充核对', acceptance: '覆盖新增线索' }, newFinal]
  const update = await submit(stageProposal(future, sent.revision))
  const adjustPath = (receipt) => root + '/adjustments/' + receipt.adjustmentId + '/review'
  assert.deepEqual(await f.json('GET', deliveryPath(sent)), originalDelivery)
  const updated = await f.json('POST', adjustPath(update), { ...approve, requestId: randomUUID() })
  assert.equal(updated.revision, sent.revision + 1)
  const planAfterSubmission = await f.json('GET', planPath)
  assert.deepEqual(planAfterSubmission.milestones[0].taskIds, [middleTask.taskId])
  assert.equal(planAfterSubmission.milestones[0].title, middle.title)
  assert.deepEqual(
    planAfterSubmission.milestones.map((stage) => stage.title),
    [middle.title, '补充核对', newFinal.title],
  )
  assert.deepEqual(await f.json('GET', deliveryPath(sent)), originalDelivery)
  const { id, title, acceptance } = planAfterSubmission.milestones[1]
  const secondMiddle = { id, title, acceptance }
  const secondDelivery = await deliver(id, updated.revision, '补充核对成果')
  await assert.rejects(
    submit(stageProposal([secondMiddle, middle, newFinal], secondDelivery.revision)),
    /project_milestone_fixed/,
  )
  const currentStages = [middle, secondMiddle, newFinal]
  const waiting = await submit(
    stageProposal(
      [middle, secondMiddle, { ...newFinal, title: '另一版未采纳的安排' }],
      secondDelivery.revision,
    ),
  )
  const finalDelivery = await deliver(final.id, secondDelivery.revision, '最终成果')
  assert.equal((await f.json('GET', root)).state, 'review')
  assert.equal(
    (await f.api('POST', adjustPath(waiting), { ...approve, requestId: randomUUID() })).status,
    409,
  )
  await assert.rejects(
    submit(stageProposal(currentStages, finalDelivery.revision)),
    /project_milestone_plan_fixed/,
  )
  const reviewDelivery = (receipt, decision) =>
    f.json('POST', deliveryPath(receipt) + '/review', {
      requestId: randomUUID(),
      decision,
      checks: [decision === 'accept'],
      reason: decision === 'accept' ? '逐条核对后通过' : '补充最后一项依据',
    })
  const finalReturn = await reviewDelivery(finalDelivery, 'return')
  assert.equal((await f.json('GET', root)).state, 'running')
  await assert.rejects(
    submit(stageProposal(currentStages, finalReturn.revision)),
    /project_milestone_plan_fixed/,
  )
  const revised = await deliver(final.id, finalReturn.revision, '最终成果修订版', 1)
  assert.equal(revised.version, 2)
  assert.deepEqual((await f.json('GET', deliveryPath(revised))).criteria, [newFinal.acceptance])
  assert.equal((await f.json('GET', deliveryPath(finalDelivery))).status, 'returned')
  await reviewDelivery(sent, 'accept')
  await reviewDelivery(secondDelivery, 'accept')
  await reviewDelivery(revised, 'accept')
  assert.equal((await f.json('GET', root)).state, 'completed')
})
