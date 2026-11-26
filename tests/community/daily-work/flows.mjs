import assert from 'node:assert/strict'
import { until } from '../compose-project.mjs'

export async function exerciseDailyWork(page, f, input) {
  const { activate, replaceText, observe, dismiss } = input
  const title = 'Confirm the shift handover'
  await page.goto(f.base + '/#conversation=' + f.chat.id + '&message=' + f.reply.id, {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  })
  const source = page
    .locator('[data-side-source]')
    .filter({ has: page.locator('[data-message-id="' + f.reply.id + '"]') })
  const createTask = source.getByRole('button', { name: /^(新建任务|New task|Create task)$/i })
  await createTask.waitFor({ state: 'visible', timeout: 30000 })
  await activate(createTask)
  const create = page.getByRole('dialog')
  const fields = create.getByRole('textbox')
  await replaceText(fields.nth(0), title)
  await replaceText(fields.nth(1), 'Check the current shift record')
  await replaceText(fields.nth(2), 'One signed report')
  await activate(create.getByRole('button', { name: /^(创建任务|Create task)$/i }))
  await page.waitForURL((url) => url.hash.startsWith('#tasks?'), { waitUntil: 'domcontentloaded' })
  const created = await f.json('GET', f.messageTasks)
  assert.equal(created.total, 1)
  const task = created.items[0]
  const detail = page.locator('[data-teloa-pane="detail"]')
  await observe(detail.getByRole('heading', { name: title, exact: true }))

  await activate(detail.getByRole('button', { name: /^(返回目录|Back to directory)$/i }))
  const row = page.locator('[data-teloa-entry="' + task.id + '"]')
  await activate(row.getByRole('button', { name: title, exact: true }))
  const current = await until(
    () => f.json('GET', '/api/work/tasks/' + task.id),
    (r) => r.state === 'awaiting-review',
    'employee task reaching review',
  )
  assert.equal(current.sourceMessageId, f.reply.id)
  await observe(
    detail
      .locator('header p')
      .filter({ hasText: /待验收|Awaiting review/i })
      .first(),
  )

  const attention = page
    .getByRole('navigation', { name: /^(工作台|Workspace)$/i })
    .getByRole('button', { name: /^(需要你|Needs your attention|Needs you|Needs your decision)$/i })
  await activate(attention, true)
  const approval = page.locator('[data-attention-id="' + f.approval.approvalId + '"]')
  await activate(approval.getByRole('button'))
  const dialog = page.getByRole('dialog')
  await observe(dialog.getByText(/测试单据簿.*本班经办人/), '测试单据簿')
  await observe(dialog.locator('pre').filter({ hasText: '设备交接签收' }), '设备交接签收')
  await observe(dialog.getByText(f.approval.digest, { exact: false }).first(), f.approval.digest)
  assert.equal(f.target.record(f.approval.operationId), undefined)
  await activate(dialog.getByRole('button', { name: /^(允许一次|Allow once)$/i }))
  await until(() => f.target.record(f.approval.operationId), Boolean, 'original ticket target')
  assert.equal(
    f.target.calls(f.approval.operationId).filter((call) => call.method === 'POST').length,
    1,
  )
  await observe(dialog.getByText(/已批准|已允许|Approved|Allowed/i).first())
  await dismiss(dialog.getByRole('button', { name: /^(关闭|Close)$/i }).first())

  const items = (await f.json('GET', '/workbench/attention')).items
  const review = items.find((item) => item.sourceId === f.report.reportId)
  assert.ok(review)
  await activate(page.locator('[data-attention-id="' + review.id + '"]').getByRole('button'))
  const panel = page.locator('[data-work-delivery="' + f.assigned.taskId + '"]')
  await activate(panel.locator('[data-report-preview]'))
  const reader = page.locator('[data-artifact-reader="' + f.report.reportId + '"]')
  await activate(reader.getByRole('button', { name: '设备签收记录', exact: true }))
  await observe(reader.getByText(f.evidenceText, { exact: true }), f.evidenceText)
  await dismiss(page.locator('[data-artifact-close]'))
  const reviewForm = panel
    .locator('form')
    .filter({ has: page.getByRole('button', { name: /^(验收通过|Accept this version)$/i }) })
  await replaceText(reviewForm.getByRole('textbox'), 'Checked the signed record')
  await activate(reviewForm.getByRole('button', { name: /^(验收通过|Accept this version)$/i }))
  const result = await until(
    () => f.json('GET', f.delivery + '/versions/1'),
    (v) => v.status === 'accepted',
    'recorded version acceptance',
  )
  assert.equal(result.id, f.report.reportId)
  assert.equal(result.decisions[0].reason, 'Checked the signed record')
  assert.equal(result.report.evidence[0].id, f.file.id)
  await observe(panel.getByText(/Checked the signed record/).first())
  return {
    taskId: task.id,
    sourceMessage: f.reply.id,
    progress: current.state,
    approvalId: f.approval.approvalId,
    operationId: f.approval.operationId,
    evidenceDigest: f.file.digest,
    reportId: result.id,
    version: result.version,
    decision: result.status,
  }
}
