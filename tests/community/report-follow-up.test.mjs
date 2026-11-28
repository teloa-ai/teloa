import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { verifyReportReader } from './verify-report-reader.mjs'
import {
  activateTeamEmployee,
  officialTeam,
  publishRecords,
  recordSource,
  recordTeam,
} from './business-fixture.mjs'

test(
  'the released team counts accepted reports and open gaps across rounds at the same cutoff as its drilldown',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, endpoint, json, api, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '合成补证团队', { ...officialTeam, version: '1.1.0' })
    const root = '/api/teams/' + team.id
    const resource = (key) => team.resources.find((r) => r.resource.key === key).id
    const { peer, employee } = await activateTeamEmployee(json, team, endpoint)
    let browser
    closePeers(async () => {
      try {
        await browser?.close()
      } finally {
        await peer.stop()
      }
    })
    const first = await recordSource(json, team, '合成来源 A'),
      second = await recordSource(json, team, '合成来源 B')
    const grantPath = root + '/employees/' + employee.id + '/record-grants'
    const grant = await json('POST', grantPath, {
      recordTypeId: resource('alert'),
      sourceId: first.id,
      evidence: true,
    })
    const hot = {
      externalId: 'A1',
      fields: { title: '合成告警', severity: 'high', status: 'open' },
    }
    const [fact] = await publishRecords(ctx, json, team, first, [hot])
    await publishRecords(ctx, json, team, second, [
      { ...hot, fields: { ...hot.fields, severity: 'low' } },
    ])
    const boardPath = root + '/dashboards/' + resource('operations-overview')
    const board = (suffix = '') => json('GET', boardPath + suffix)
    const counts = (b) => b.cards.map((c) => c.view.count)
    assert.deepEqual(counts(await board()), [1, 1, 0])
    const assign = (action = 'assign') =>
      json('POST', root + '/assignments', {
        action,
        requestId: randomUUID(),
        planId: resource('triage-new-alerts'),
        factId: fact.id,
      })
    const task = await assign()
    const delivery = (id) => root + '/assignments/' + id + '/delivery'
    const command = (id, input) =>
      json('POST', delivery(id) + '/commands', { requestId: randomUUID(), ...input })
    const basis = { recordVersionId: fact.recordVersionId, factId: fact.id }
    const submit = (id, version, extra) =>
      command(id, {
        action: 'submit',
        expectedVersion: version,
        report: {
          title: '合成报告',
          body: '可回查的合成观察。',
          basis,
          gaps: [],
          evidence: [],
          ...extra,
        },
      })
    const accept = (id, entry, requestId = randomUUID()) =>
      command(id, {
        requestId,
        action: 'review',
        version: entry.version,
        reportId: entry.reportId,
        decision: 'accept',
        reason: '核对对应版本。',
      })
    const gaps = [
      { key: 'a', title: '时间线' },
      { key: 'b', title: '值班记录' },
    ]
    await command(task.taskId, { action: 'take-over' })
    const initial = await submit(task.taskId, 0, { gaps })
    assert.deepEqual(counts(await board()), [1, 1, 0])
    const requestId = randomUUID()
    const accepted = await accept(task.taskId, initial, requestId)
    assert.deepEqual(await accept(task.taskId, initial, requestId), accepted)
    const follow = (id) => json('GET', delivery(id) + '/follow-up')
    const linked = await follow(task.taskId)
    const child = linked.taskId
    assert.ok(child)
    assert.equal(linked.round, 1)
    assert.deepEqual(
      linked.gaps.map((g) => g.status),
      ['open', 'open'],
    )
    const childRecord = await json('GET', root + '/assignments/' + child)
    assert.equal(childRecord.parentTaskId, task.taskId)
    assert.equal(childRecord.employeeId, employee.id)
    assert.equal(childRecord.round, 1)
    assert.equal(childRecord.reviewer.kind, 'owner')
    assert.equal((await json('GET', root + '/assignments?record=' + fact.recordId)).tasks.length, 2)
    const captured = await board()
    assert.deepEqual(counts(captured), [1, 0, 1])
    const drill = (b, i, employeeQuery = '') =>
      json(
        'GET',
        root + '/views/' + b.cards[i].view.viewId + '?through=' + b.through + employeeQuery,
      )
    const firstLinks = (await drill(captured, 2)).rows[0].work
    assert.deepEqual(firstLinks, [
      {
        taskId: task.taskId,
        round: 1,
        reportId: initial.reportId,
        reportVersion: 1,
        followUpId: child,
        openGaps: 2,
      },
    ])
    const evidencePath =
      root + '/records/' + fact.recordId + '/versions/' + fact.recordVersionId + '/evidence'
    const upload = async (name) => {
      const e = await json('POST', evidencePath, {
        requestId: randomUUID(),
        title: name,
        digest: sha256(name),
        content: { kind: 'excerpt', text: name },
      })
      return { id: e.id, digest: e.digest, recordVersionId: e.recordVersionId }
    }
    const ref = await upload('合成时间线')
    await command(child, { action: 'take-over' })
    const gap = linked.gaps[0].id
    const resolution = { evidence: [ref], resolutions: [{ gapId: gap, evidence: [ref.id] }] }
    const partial = await submit(child, 0, resolution)
    assert.equal((await follow(child)).gaps[0].status, 'open')
    assert.deepEqual(counts(await board()), [1, 0, 1])
    await accept(child, partial)
    const after = await follow(child)
    assert.deepEqual(
      after.gaps.map((g) => g.status),
      ['verified', 'open'],
    )
    assert.deepEqual(after.gaps[0].evidence, [ref])
    assert.equal(after.gaps[0].acceptedReportId, partial.reportId)
    assert.equal((await json('GET', delivery(child))).task.state, 'waiting')
    assert.deepEqual((await drill(captured, 2)).rows[0].work, firstLinks)
    const atCapture = await json('GET', delivery(child) + '/follow-up?through=' + captured.through)
    assert.deepEqual(
      atCapture.gaps.map((g) => g.status),
      ['open', 'open'],
    )
    const secondRound = await assign('recheck')
    assert.equal(secondRound.round, 2)
    assert.equal(secondRound.previousTaskId, task.taskId)
    const reopened = await board()
    assert.deepEqual(counts(reopened), [1, 1, 1])
    assert.deepEqual(
      (await drill(reopened, 1)).rows[0].work.map((r) => r.taskId),
      [secondRound.taskId],
    )
    assert.deepEqual(
      (await drill(reopened, 2)).rows[0].work.map((r) => r.taskId),
      [task.taskId],
    )
    // Different rounds can coexist. Complete one by evidence and the other by an explicit end.
    await command(secondRound.taskId, { action: 'take-over' })
    const next = await submit(secondRound.taskId, 0, { gaps: [{ key: 'c', title: '独立资料' }] })
    await accept(secondRound.taskId, next)
    const nextLinked = await follow(secondRound.taskId)
    const both = await board()
    assert.deepEqual(counts(both), [1, 0, 1])
    assert.equal((await drill(both, 2)).rows[0].work.length, 2)
    await json('POST', grantPath, {
      recordTypeId: resource('alert'),
      sourceId: first.id,
      evidence: false,
    })
    assert.equal(
      (await api('GET', delivery(child) + '/follow-up?asEmployee=' + employee.id)).status,
      404,
    )
    await json('POST', grantPath, {
      recordTypeId: resource('alert'),
      sourceId: first.id,
      evidence: true,
    })

    browser = await firefox.launch()
    const context = await browser.newContext({ locale: 'zh-CN' })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor({ timeout: 30000 })
    await page.goto(
      base +
        '/#business?team=' +
        team.id +
        '&section=dashboards&board=' +
        resource('operations-overview'),
    )
    const widget = page.locator('[data-widget="' + resource('awaiting-evidence') + '"]')
    const evidenceDirectory = process.env.TELOA_UI_EVIDENCE
    if (evidenceDirectory) {
      await mkdir(evidenceDirectory, { recursive: true })
      await widget.waitFor()
      await page.screenshot({ path: join(evidenceDirectory, 'evidence-dashboard.png') })
    }
    await widget.getByRole('button').click()
    await page.locator('[data-follow-up-link="' + child + '"]').click()
    const panel = page.locator('[data-work-delivery="' + child + '"]')
    await panel.locator('[data-follow-up-gap="' + linked.gaps[1].id + '"]').waitFor()
    await panel.getByRole('link', { name: '打开当前任务', exact: true }).click()
    const evidenceTwo = await upload('合成值班记录')
    await page.reload()
    await panel.getByLabel('报告标题').fill('补齐第二项')
    await panel.getByLabel('报告正文').fill('已查回对应证据。')
    await panel
      .locator('[data-gap-evidence="' + linked.gaps[1].id + '"]')
      .getByRole('checkbox', { name: '合成值班记录' })
      .check()
    await panel.getByRole('button', { name: '提交报告', exact: true }).click()
    const review = panel
      .locator('form')
      .filter({ has: page.getByRole('button', { name: '验收通过', exact: true }) })
    await review.locator('textarea').fill('已核对值班记录。')
    await review.getByRole('button', { name: '验收通过', exact: true }).click()
    await panel
      .locator('[data-follow-up-gap="' + linked.gaps[1].id + '"][data-gap-status="verified"]')
      .waitFor()
    if (evidenceDirectory)
      await panel.screenshot({ path: join(evidenceDirectory, 'accepted-evidence.png') })
    assert.deepEqual((await follow(child)).gaps[1].evidence, [evidenceTwo])
    assert.equal((await json('GET', delivery(child))).task.state, 'completed')
    await verifyReportReader({
      page,
      base,
      panel,
      team: team.id,
      fact,
      employee: employee.id,
      source: first.id,
      file: evidenceTwo,
      earlier: ref,
      parentTask: task.taskId,
      view: resource('open-high'),
      json,
      api,
      directory: evidenceDirectory,
    })
    const one = await board()
    assert.deepEqual(
      (await drill(one, 2)).rows[0].work.map((r) => r.followUpId),
      [nextLinked.taskId],
    )
    await command(nextLinked.taskId, { action: 'take-over' })
    const unreviewed = await submit(nextLinked.taskId, 0, {
      evidence: [ref],
      resolutions: [{ gapId: nextLinked.gaps[0].id, evidence: [ref.id] }],
    })
    await page.goto(base + '/#tasks?team=' + team.id + '&item=' + nextLinked.taskId)
    const endPanel = page.locator('[data-work-delivery="' + nextLinked.taskId + '"]')
    const end = endPanel.locator('form[data-end-follow-up]')
    await end.getByRole('checkbox', { name: '独立资料' }).check()
    await end.getByRole('textbox').fill('合成来源确认该资料已过期。')
    let ending
    await page.route('**/follow-up/end', async (route) => {
      ending = route.request().postDataJSON()
      await route.continue()
    })
    await end.getByRole('button', { name: '结束所选追补', exact: true }).click()
    await endPanel.locator('[data-gap-status="ended"]').waitFor()
    const ended = await follow(nextLinked.taskId)
    assert.equal(ended.gaps[0].reason, ending.reason)
    assert.equal(ended.gaps[0].actor.kind, 'owner')
    const superseded = await json(
      'GET',
      delivery(nextLinked.taskId) + '/versions/' + unreviewed.version,
    )
    assert.equal(superseded.status, 'superseded')
    assert.equal(superseded.decisions[0].decision, 'end-follow-up')
    const historical = await json('GET', delivery(child) + '/follow-up?through=' + both.through)
    assert.deepEqual(
      historical.gaps.map((g) => g.status),
      ['verified', 'open'],
    )
    const endUrl = delivery(nextLinked.taskId) + '/follow-up/end'
    assert.deepEqual(await json('POST', endUrl, ending), ended)
    assert.equal((await api('POST', endUrl, { ...ending, reason: 'different' })).status, 409)
    assert.deepEqual(counts(await board()), [1, 0, 0])
    assert.deepEqual(
      (await drill(both, 2)).rows[0].work.map((r) => r.openGaps),
      [1, 1],
    )
    assert.equal((await json('GET', delivery(task.taskId) + '/versions/1')).status, 'accepted')
    const pageResult = await ctx.businessRecords.commitPage(
      await json('GET', '/api/session'),
      team.id,
      first.id,
      first.ruleId,
      { kind: 'platform' },
      {
        batchKey: 'explicit-withdrawal',
        cursor: 'end',
        nextCursor: '2',
        coverage: null,
        gaps: [],
        readings: [
          {
            externalId: 'A1',
            revision: '2',
            eventKey: 'withdrawal',
            order: '2',
            occurredAt: '2026-02-01T00:00:00Z',
            withdrawn: true,
            fields: {},
          },
        ],
      },
    )
    assert.equal(pageResult.factIds.length, 1)
    assert.deepEqual(counts(await board()), [0, 0, 0])
    assert.equal((await drill(both, 0)).count, 1)
    assert.equal((await follow(child)).gaps[1].evidence[0].digest, evidenceTwo.digest)
    await json('DELETE', grantPath + '/' + grant.id)
    const restricted = await drill(captured, 2, '&asEmployee=' + employee.id)
    assert.deepEqual(restricted.rows, [])
  },
)
