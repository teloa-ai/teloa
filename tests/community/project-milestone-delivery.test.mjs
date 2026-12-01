import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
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
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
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
  await page.goto(f.base + '/#attention')
  const item = page.locator('[data-attention-id="' + revised.deliveryId + '"]')
  await item.getByRole('button', { name: /阶段成果修订/ }).press('Enter')
  const reviewCard = page.locator('[data-milestone-delivery="' + revised.deliveryId + '"]')
  await reviewCard.getByRole('link', { name: '甲项目的任务报告 · v2' }).waitFor()
  const acceptButton = reviewCard.getByRole('button', { name: '验收通过' })
  const reason = '已对照原报告第二版及两项标准'
  await reviewCard.getByRole('textbox', { name: '验收意见' }).fill(reason)
  await reviewCard.getByRole('checkbox', { name: '验收数据' }).check()
  assert.ok(await acceptButton.isDisabled())
  await reviewCard.getByRole('checkbox', { name: '验收依据' }).check()
  const lost = f.dropNextResponse('POST', revisedPath + '/review')
  await acceptButton.press('Enter')
  assert.equal(await lost, 200)
  await page.reload()
  const check = reviewCard.getByRole('button', { name: '核对上次结果' })
  await check.press('Enter')
  await check.waitFor({ state: 'hidden' })
  await reviewCard.getByText(reason, { exact: true }).waitFor()
  assert.deepEqual((await f.json('GET', revisedPath)).review.checks, [true, true])
  assert.ok((await f.json('GET', '/workbench/attention/' + revised.deliveryId)).resolvedAt)
  await item.waitFor({ state: 'hidden' })

  await page.route(
    (url) => url.pathname === firstPath && !url.search,
    async (route) => {
      const response = await route.fetch()
      const { items } = await response.json()
      await route.fulfill({ response, json: { items: [items[0]], next: items[0].version } })
    },
  )
  await page.goto(f.base + '/#projects?project=' + main.id)
  const milestones = page.getByRole('region', { name: '里程碑', exact: true })
  const firstStage = milestones.getByRole('listitem').filter({ hasText: '核对阶段' })
  await firstStage.getByRole('button', { name: '成果版本' }).press('Enter')
  const stageHistory = page.getByRole('dialog', { name: '成果版本' })
  const newer = stageHistory.getByRole('link', { name: '阶段成果修订 · v2', exact: true })
  const older = stageHistory.getByRole('link', { name: '阶段成果 · v1', exact: true })
  const next = stageHistory.getByRole('button', { name: '下一页', exact: true })
  await newer.waitFor()
  await next.press('Enter')
  await older.waitFor()
  await stageHistory.getByRole('button', { name: '上一页', exact: true }).press('Enter')
  await newer.waitFor()
  await next.press('Enter')
  const wrongVersion = await f.json('GET', revisedPath)
  await page.route(f.base + path, (route) => route.fulfill({ json: wrongVersion }))
  await older.press('Enter')
  const compare = stageHistory.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' })
  await compare.waitFor()
  assert.equal(await stageHistory.getByText('阶段成果修订', { exact: true }).count(), 0)
  assert.equal(await stageHistory.getByRole('link', { name: /报告/ }).count(), 0)
  assert.equal(await stageHistory.getByRole('button', { name: '验收通过' }).count(), 0)
  await page.unroute(f.base + path)
  await stageHistory.getByRole('button', { name: '重试', exact: true }).press('Enter')
  const earlier = page.locator('[data-milestone-delivery="' + delivered.deliveryId + '"]')
  const originalEvidence = earlier.getByRole('link', { name: '甲项目的任务报告 · v1' })
  await originalEvidence.waitFor()
  const evidenceHash = new URL(await originalEvidence.getAttribute('href'), f.base).hash
  assert.ok(evidenceHash.includes('report=1'))
  assert.ok(evidenceHash.includes(task.taskId))
  assert.equal(await earlier.getByRole('button', { name: '验收通过' }).count(), 0)

  const accepted = await f.json('GET', projectPath(main))
  assert.equal((await f.json('GET', projectPath(main))).state, 'running')
  const last = await asLead(final, submission(accepted.revision, { title: '最终成果' }))
  assert.equal((await f.json('GET', projectPath(main))).state, 'review')
  const accept = review('accept', [true])
  const completed = await f.json('POST', deliveryPath(main, last) + '/review', accept)
  assert.deepEqual(await f.json('POST', deliveryPath(main, last) + '/review', accept), completed)
  assert.equal((await f.json('GET', projectPath(main))).state, 'completed')
})

test('an owner-led project delivers an implicit final milestone and retains it after return', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const team = await recordTeam(f.json, '留存原报告的团队')
  const { employee, peer } = await activateTeamEmployee(f.json, team, f.endpoint)
  f.closePeers(() => peer.stop())
  const fields = {
    title: '本人负责的项目',
    goal: '统一验收',
    acceptance: '确认成果正文',
    employeeIds: [employee.id],
  }
  const project = await f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields,
  })
  const task = await openProjectReportTask(f.json, project, team, '旧任务报告')
  const original = await task.submit(0, '保留的第一版')
  await task.command(reviewReport(original, 'return'))
  await task.submit(1, '第二版')
  const handedBack = await f.json('POST', projectPath(project) + '/changes', {
    requestId: randomUUID(),
    expectedRevision: 0,
    change: { kind: 'settings', fields: { ...fields, employeeIds: [] } },
  })
  const path = stagePath(project, project.id)
  const first = await f.json('POST', path, submission(handedBack.revision))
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
  await page.goto(f.base + '/#projects?project=' + project.id)
  const milestones = page.getByRole('region', { name: '里程碑', exact: true })
  const versions = milestones.getByRole('button', { name: '成果版本', exact: true })
  await versions.waitFor()
  assert.equal(await milestones.getByRole('button', { name: '安排里程碑' }).count(), 0)
  await versions.press('Enter')
  const history = page.getByRole('dialog', { name: '成果版本' })
  const submit = history.getByRole('button', { name: '提交阶段成果', exact: true })
  await submit.press('Enter')
  await history.getByRole('textbox', { name: '成果标题' }).fill('本人提交的确定版')
  await history.getByRole('textbox', { name: '成果正文' }).fill('保留任务第一版作为依据。')
  const reportsPath = '/api/teams/' + team.id + '/assignments/' + task.taskId + '/delivery'
  await page.route(
    (url) => url.pathname === reportsPath && !url.search,
    async (route) => {
      const response = await route.fetch()
      const delivery = await response.json()
      const latest = delivery.versions[0]
      await route.fulfill({
        response,
        json: { ...delivery, versions: [latest], nextBefore: latest.version },
      })
    },
  )
  await history.getByRole('combobox', { name: '来自项目任务' }).selectOption(task.taskId)
  const next = history.getByRole('button', { name: '下一页', exact: true })
  await next.press('Enter')
  await history
    .getByRole('option', { name: '旧任务报告 · v1', includeHidden: true })
    .waitFor({ state: 'attached' })
  await history.getByRole('button', { name: '上一页', exact: true }).press('Enter')
  await history
    .getByRole('option', { name: '旧任务报告 · v2', includeHidden: true })
    .waitFor({ state: 'attached' })
  await next.press('Enter')
  await history.getByRole('combobox', { name: '报告版本' }).selectOption('1')
  await history.getByRole('button', { name: '引用此版本' }).press('Enter')
  await history.getByRole('listitem').getByText('旧任务报告 · v1', { exact: true }).waitFor()
  const lost = f.dropNextResponse('POST', path)
  await submit.press('Enter')
  assert.equal(await lost, 200)
  await page.reload()
  await versions.press('Enter')
  await history.getByRole('button', { name: '核对上次结果' }).press('Enter')
  const saved = (await f.json('GET', path)).items[0]
  assert.equal(saved.version, 2)
  await page.waitForURL((url) => url.hash.includes('delivery=' + saved.id))
  const secondPath = deliveryPath(project, { deliveryId: saved.id })
  const second = await f.json('GET', secondPath)
  assert.equal(second.title, '本人提交的确定版')
  assert.deepEqual(
    second.reports.map((ref) => ref.reportId),
    [original.reportId],
  )
  await f.json('POST', secondPath + '/review', review('accept', [true]))
  assert.equal((await f.json('GET', projectPath(project))).state, 'completed')
})
