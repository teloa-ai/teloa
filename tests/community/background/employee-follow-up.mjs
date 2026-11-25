import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import { until } from '../compose-project.mjs'
import { pressMouseOn } from '../pointer-fixture.mjs'

const requestEvidence = '请补充本轮的合成值班记录。'
export function followUpAnswer(context) {
  const gaps = context.followUp.openGaps
  const item = context.evidence.find((e) => e.excerpt === '合成值班交接记录')
  if (!item)
    return { action: 'wait-for-evidence', gaps: gaps.map((g) => g.id), reason: requestEvidence }
  const gap = gaps.find((g) => g.title === '值班记录')
  assert.ok(gap)
  const { id, recordVersionId, digest } = item
  return {
    action: 'submit',
    report: {
      title: '值班记录补证',
      body: item.excerpt,
      basis: context.source.basis,
      evidence: [{ id, recordVersionId, digest }],
      resolutions: [{ gapId: gap.id, evidence: [id] }],
      gaps: [],
    },
  }
}

export async function verifyEmployeeFollowUp({ json, team, parent, page, base, fact, linked }) {
  const task = linked.taskId
  const root = '/api/teams/' + team.id
  const path = root + '/assignments/' + task
  const runs = () => json('GET', path + '/runs')
  const waiting = await until(
    runs,
    (r) => r.task.state === 'waiting' && r.turns[0]?.status === 'done',
    'employee awaiting evidence',
  )
  assert.equal(waiting.turns[0].reason, 'waiting_for_evidence')
  assert.equal(waiting.issued, 1)
  assert.equal(waiting.meter.inputTokens, 12)
  assert.equal((await json('GET', path + '/delivery')).latestVersion, 0)
  const history = () => json('GET', '/api/work/tasks/' + task + '/executions')
  const receipt = (await history()).items[0]
  assert.deepEqual(receipt.waitingForEvidence, {
    reason: requestEvidence,
    gaps: linked.gaps.map(({ id, title }) => ({ id, title })),
  })
  assert.equal(receipt.approvalId, null)
  assert.equal(receipt.reportId, null)
  await page.goto(base + '/#tasks?team=' + team.id + '&item=' + task)
  const detail = page.locator('[data-task-directory-mode="tasks"] article')
  const execution = detail.locator('[data-execution-id="' + receipt.id + '"]')
  const resume = detail.getByRole('button', { name: '继续任务', exact: true })
  const form = detail.locator('form').filter({ has: page.getByRole('textbox', { name: /原因/ }) })
  // Opening a form above the run while the mouse is stationary moves its button.
  const pressed = await pressMouseOn(page, execution)
  await resume.press('Enter')
  await form.waitFor()
  await until(
    () => execution.boundingBox(),
    (bounds) => bounds && Math.abs(bounds.y - pressed.top) > 1,
    'execution entry moved when the resume form opened',
  )
  await page.mouse.up()
  await detail.getByText(requestEvidence, { exact: true }).waitFor()
  assert.equal(await execution.getAttribute('aria-expanded'), 'true')
  await execution.press('Enter')
  assert.equal(await execution.getAttribute('aria-expanded'), 'false')
  await pressMouseOn(page, execution)
  await page.mouse.move(1, 1)
  await page.mouse.up()
  assert.equal(await execution.getAttribute('aria-expanded'), 'false')
  await execution.press('Space')
  await detail.getByText(requestEvidence, { exact: true }).waitFor()
  const ended = linked.gaps.find((g) => g.title === '时间线')
  await json('POST', path + '/delivery/follow-up/end', {
    requestId: randomUUID(),
    gaps: [ended.id],
    reason: '旧班次的合成时间线无法取得。',
  })
  const text = '合成值班交接记录'
  const evidence = await json(
    'POST',
    root + '/records/' + fact.recordId + '/versions/' + fact.recordVersionId + '/evidence',
    {
      requestId: randomUUID(),
      title: '合成值班记录',
      digest: sha256(text),
      content: { kind: 'excerpt', text },
    },
  )
  assert.equal((await runs()).issued, 1)
  await form.getByRole('textbox').fill('已补上合成值班记录。')
  await form.getByRole('button', { name: '继续任务', exact: true }).click()
  const submitted = await until(
    () => json('GET', path + '/delivery'),
    (r) => r.versions.length === 1,
    'same assigned employee submits the new evidence',
  )
  assert.equal(submitted.task.taskId, task)
  assert.equal(submitted.versions[0].author.id, team.employees[0].id)
  const follow = () => json('GET', path + '/delivery/follow-up')
  assert.equal((await follow()).gaps.find((g) => g.title === '值班记录').status, 'open')
  await json('POST', path + '/delivery/commands', {
    requestId: randomUUID(),
    action: 'review',
    version: 1,
    reportId: submitted.versions[0].id,
    decision: 'accept',
    reason: '已核验所引用的值班记录版本。',
  })
  const verified = await follow()
  assert.equal(verified.taskId, task)
  assert.equal(verified.gaps.find((g) => g.id === ended.id).status, 'ended')
  const settled = verified.gaps.find((g) => g.title === '值班记录')
  assert.equal(settled.status, 'verified')
  assert.deepEqual(settled.evidence, [
    { id: evidence.id, digest: evidence.digest, recordVersionId: evidence.recordVersionId },
  ])
  const done = await runs()
  assert.equal(done.task.state, 'completed')
  assert.equal(done.issued, 2)
  assert.equal(done.meter.inputTokens, 24)
  assert.equal((await json('GET', parent + '/delivery')).latestVersion, 1)
  assert.equal((await history()).items.filter((r) => r.waitingForEvidence).length, 1)
}
