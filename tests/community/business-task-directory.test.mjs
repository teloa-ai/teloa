import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'the business task card opens its pinned source and accepted report, isolates records and pages through the team',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, endpoint, json, api, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '合成记录团队'),
      other = await recordTeam(json, '另一合成团队')
    const { peer, employee } = await activateTeamEmployee(json, team, endpoint)
    let browser
    closePeers(async () => {
      await browser?.close()
      await peer.stop()
    })
    const { root, task, fact, actions, send, submitted } = await sourceReport(ctx, json, team)
    const teamPath = '/api/work/tasks?team=' + team.id
    const recordPath = teamPath + '&record=' + fact.recordId
    assert.equal((await json('GET', recordPath)).items[0].acceptedReport, null)
    const receipt = await send(actions, {
      action: 'review',
      reportId: submitted.reportId,
      version: 1,
      decision: 'accept',
      reason: '核对原版',
    })
    const saved = await json('GET', recordPath)
    assert.equal(saved.total, 1)
    assert.deepEqual(saved.items[0].acceptedReport, {
      id: receipt.reportId,
      title: '原报告',
      version: 1,
    })
    assert.equal(saved.items[0].ownerHandles, true)
    assert.equal(saved.items[0].factId, fact.id)
    assert.equal((await api('GET', recordPath, undefined, '')).status, 401)
    assert.equal((await api('GET', '/api/work/tasks?record=' + fact.recordId)).status, 400)
    assert.equal(
      (await api('GET', '/api/work/plans?team=' + team.id + '&record=' + fact.recordId)).status,
      400,
    )
    assert.equal(
      (await json('GET', '/api/work/tasks?team=' + other.id + '&record=' + fact.recordId)).total,
      0,
    )

    browser = await firefox.launch()
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 850 },
    })
    await context.request.post(base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    const teamUrl = base + '/#business?' + new URLSearchParams({ team: team.id, section: 'data' })
    await page.goto(teamUrl)
    const card = page.getByRole('region', { name: '业务任务进度', exact: true })
    const row = card.locator('[data-business-task="' + task.taskId + '"]')
    await row.getByText('原报告 · 第 1 版').waitFor()
    await row.getByText('本人', { exact: true }).waitFor()
    const directory = process.env.TELOA_UI_EVIDENCE
    if (directory) {
      await mkdir(directory, { recursive: true })
      const widths = {}
      for (const [label, width] of [
        ['desktop', 1280],
        ['narrow', 390],
      ]) {
        await page.setViewportSize({ width, height: 850 })
        await row.getByRole('button', { name: '查看成果' }).waitFor()
        widths[label] = (await card.boundingBox()).width
        await card.screenshot({
          path: join(directory, 'current-business-task-list-' + label + '.png'),
          animations: 'disabled',
        })
      }
      await writeFile(
        join(directory, 'business-task-sample.json'),
        JSON.stringify({ row: saved.items[0], widths }),
      )
    }
    await page.setViewportSize({ width: 390, height: 850 })
    assert.ok((await row.getByRole('button', { name: '查看成果' }).boundingBox()).height >= 44)
    await row.getByRole('button', { name: '查看成果' }).press('Enter')
    await page
      .locator('[data-artifact-reader="' + receipt.reportId + '"][data-artifact-version="1"]')
      .getByText('以这个版本作复核。', { exact: true })
      .waitFor()
    await page.locator('[data-artifact-close]').click()
    await row.getByRole('button', { name: '查看来源对象' }).click()
    const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
    for (const [key, value] of Object.entries({
      team: team.id,
      record: fact.recordId,
      version: fact.recordVersionId,
      fact: fact.id,
      task: task.taskId,
    }))
      assert.equal(params.get(key), value)
    const related = page.getByRole('region', { name: '对象相关任务', exact: true })
    await related.locator('[data-business-task="' + task.taskId + '"]').waitFor()
    await page.reload()
    await page.locator('[data-work-delivery="' + task.taskId + '"]').waitFor()
    const check = () =>
      json('POST', root + '/assignments', {
        requestId: randomUUID(),
        planId: task.planId,
        factId: fact.id,
        action: 'recheck',
      })
    // Each new round is requested explicitly, including when a previous round remains open.
    for (let n = 0; n < 20; n++) await check()
    const top = await json('GET', recordPath + '&limit=20')
    assert.equal(top.total, 21)
    assert.ok(top.next)
    const next = await json('GET', recordPath + '&limit=20&cursor=' + encodeURIComponent(top.next))
    assert.equal(next.items.length, 1)
    assert.ok(!top.items.some((v) => v.id === next.items[0].id))
    assert.equal(
      (await api('GET', teamPath + '&cursor=' + encodeURIComponent(top.next))).status,
      400,
    )
    await related.getByRole('button', { name: '加载更多任务' }).click()
    await related.locator('[data-business-task]').nth(20).waitFor()
    assert.equal(
      new Set(
        await related
          .locator('[data-business-task]')
          .evaluateAll((rows) => rows.map((row) => row.dataset.businessTask)),
      ).size,
      21,
    )
    const secondRound = top.items.find((r) => r.round === 2) ?? next.items[0]
    await related
      .locator('[data-business-task="' + secondRound.id + '"]')
      .getByRole('button', { name: '查看任务与成果' })
      .click()
    await page.locator('[data-work-delivery="' + secondRound.id + '"]').waitFor()
    await page.goBack()
    await related.getByRole('heading', { name: '对象相关任务', exact: true }).waitFor()
    // Open an owner-only source bookmark in employee view and wait for the employee's own record.
    const reads = []
    const ownerPaths = new Set([
      '/api/work/tasks',
      root + '/sources',
      root + '/accounts',
      root + '/readiness',
    ])
    page.on('request', (req) => {
      if (ownerPaths.has(new URL(req.url()).pathname)) reads.push(req.url())
    })
    await page.goto(
      base +
        '/#business?' +
        new URLSearchParams({
          team: team.id,
          section: 'sources',
          employee: employee.id,
          type: fact.recordTypeId,
        }),
    )
    await page
      .locator('[data-business-workspace]')
      .getByRole('heading', { name: team.name, exact: true })
      .waitFor()
    await page.locator('[data-business-workspace] [data-record="' + fact.recordId + '"]').waitFor()
    assert.equal(await page.locator('[data-business-task-list]').count(), 0)
    assert.deepEqual(reads, [])
    await send(actions, {
      action: 'request-revision',
      reportId: receipt.reportId,
      version: 1,
      reason: '继续补正文',
    })
    const reopened = await json('GET', '/api/work/tasks/' + task.taskId)
    assert.equal(reopened.acceptedReport, null)
    assert.equal(reopened.state, 'running')
    assert.equal(
      (await json('GET', root + '/assignments/' + task.taskId + '/delivery/versions/1')).status,
      'accepted',
    )
  },
)
