import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { clickAcrossTaskLayouts, pressMouseOn } from './pointer-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'a final report can be reviewed separately; browser, retries and the second acceptance preserve the first decision',
  { timeout: 120000 },
  async (t) => {
    const { ctx, json, api, base, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const a = await recordTeam(json, '定稿的团队'),
      b = await recordTeam(json, '复核的团队'),
      peers = []
    let browser
    closePeers(async () => {
      await browser?.close()
      for (const p of peers) await p.stop()
    })
    for (const team of [a, b]) peers.push((await activateTeamEmployee(json, team, endpoint)).peer)
    const { task, sourceTask, actions, send, submitted } = await sourceReport(ctx, json, a)
    const route = sourceTask + '/handoffs',
      reportPath = sourceTask + '/delivery/versions/1'
    const form = {
      requestId: randomUUID(),
      finalReview: true,
      employeeId: b.employees[0].id,
      title: '重读定稿',
      goal: '核对定稿',
      criteria: '记录意见',
      share: { report: { id: submitted.reportId, version: 1, includeBody: true } },
    }
    assert.equal((await api('POST', route, form)).status, 409)
    await send(actions, {
      action: 'review',
      decision: 'accept',
      reportId: submitted.reportId,
      version: 1,
      reason: '首轮验收通过',
    })
    const original = await json('GET', reportPath)
    assert.equal(original.status, 'accepted')
    assert.equal(original.decisions[0].reason, '首轮验收通过')
    assert.equal((await api('POST', route, { ...form, finalReview: undefined })).status, 409)
    assert.equal((await api('POST', route, { ...form, share: {} })).status, 409)
    assert.equal(
      (
        await api('POST', route, {
          ...form,
          share: { report: { ...form.share.report, id: randomUUID() } },
        })
      ).status,
      409,
    )
    const [x, y] = await Promise.all([json('POST', route, form), json('POST', route, form)])
    assert.deepEqual(x, y)
    assert.notEqual(x.sourceTask, x.childTask)
    assert.equal((await json('GET', sourceTask)).state, 'completed')
    const related = await json('GET', '/api/handoffs/' + x.id + '?asEmployee=' + b.employees[0].id)
    assert.equal(related.handoff.finalReportId, submitted.reportId)
    assert.equal(related.materials[0].report.body, original.report.body)
    assert.deepEqual(related.materials[0].files, [])
    const child = '/api/teams/' + b.id + '/assignments/' + x.childTask + '/delivery/commands'
    await send(child, { action: 'take-over' })
    const newVersion = await send(child, {
      action: 'submit',
      expectedVersion: 0,
      report: {
        title: '复核意见',
        body: '固定版本已读。',
        basis: { briefId: x.id },
        gaps: [],
        evidence: [],
      },
    })
    await send(child, {
      action: 'review',
      decision: 'accept',
      reason: '复核意见已验收',
      version: 1,
      reportId: newVersion.reportId,
    })
    assert.notEqual(newVersion.reportId, original.id)
    assert.equal((await json('GET', sourceTask)).state, 'completed')
    assert.deepEqual(await json('GET', reportPath), original)
    const holds = await ctx.database.pool.query(
      'SELECT 1 FROM work_handoff_holds WHERE source_task=$1',
      [task.taskId],
    )
    assert.equal(holds.rowCount, 0)

    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    await page.request.post(base + '/api/session/login', { data: { password: 'synthetic owner' } })
    await page.goto(base + '/#tasks?' + new URLSearchParams({ item: task.taskId, team: a.id }))
    const startReview = page.getByRole('button', { name: '另建复核任务', exact: true })
    const pressed = await pressMouseOn(page, startReview)
    await page.mouse.move(pressed.x + pressed.width + 30, pressed.y + pressed.height + 30)
    await page.mouse.up()
    assert.equal(await page.getByRole('dialog').count(), 0)
    await clickAcrossTaskLayouts(page, startReview)
    const dialog = page.getByRole('dialog'),
      sendReview = dialog.getByRole('button', { name: '另建复核任务', exact: true })
    await dialog.getByLabel('任务名称', { exact: true }).fill('二次独立复核')
    await dialog.getByLabel('工作目标', { exact: true }).fill('检查另一个问题')
    await dialog.getByLabel('验收标准', { exact: true }).fill('写清依据')
    await dialog.getByLabel('接手员工', { exact: true }).selectOption(b.employees[0].id)
    assert.equal(await sendReview.isDisabled(), true)
    await dialog.getByLabel('报告版本', { exact: true }).selectOption('1')
    await dialog.getByRole('checkbox', { name: '共享该版报告正文' }).check()
    await sendReview.click()
    await page.getByRole('button', { name: /二次独立复核/ }).click()
    await dialog.getByText(original.report.body, { exact: true }).waitFor()
    const list = (await json('GET', route)).items
    assert.equal(list.length, 2)
    assert.ok(list.every((h) => h.finalReportId === original.id))
    const second = list.find((h) => h.id !== x.id)
    await send('/api/teams/' + b.id + '/assignments/' + second.childTask + '/control', {
      action: 'cancel',
      reason: '第二项收回',
    })
    assert.equal((await json('GET', sourceTask)).state, 'completed')
    assert.deepEqual(await json('GET', reportPath), original)
  },
)
