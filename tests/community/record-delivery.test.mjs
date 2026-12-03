import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import {
  recordTeam,
  recordSource,
  publishRecords,
  activateTeamEmployee,
} from './business-fixture.mjs'

test(
  'fixed evidence, explicit handler and version-specific review survive a return, revision and revoked grant',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, api, base, endpoint, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, 'Synthetic delivery team'),
      other = await recordTeam(json, 'Other delivery team')
    const root = '/api/teams/' + team.id,
      employee = team.employees[0],
      plan = team.resources.find((r) => r.resource.kind === 'plan'),
      type = team.resources.find((r) => r.resource.kind === 'record-type')
    const { peer } = await activateTeamEmployee(json, team, endpoint)
    let browser
    closePeers(async () => {
      try {
        await browser?.close()
      } finally {
        await peer.stop()
      }
    })
    const source = await recordSource(json, team, 'test history')
    const grantPath = root + '/employees/' + employee.id + '/record-grants'
    await json('POST', grantPath, { recordTypeId: type.id, sourceId: source.id, evidence: true })
    const [fact, unrelated] = await publishRecords(
      ctx,
      json,
      team,
      source,
      ['Alert', 'Unrelated'].map((name) => ({
        externalId: name,
        fields: { title: name, status: 'open', severity: 'high' },
      })),
    )
    const task = await json('POST', root + '/assignments', {
      requestId: randomUUID(),
      action: 'assign',
      planId: plan.id,
      factId: fact.id,
    })
    const path = root + '/assignments/' + task.taskId + '/delivery',
      cmd = path + '/commands'
    const evidencePath =
      root + '/records/' + fact.recordId + '/versions/' + fact.recordVersionId + '/evidence'
    const text = 'Synthetic evidence used by this version.'
    const evidence = await json('POST', evidencePath, {
      requestId: randomUUID(),
      title: '合成证据',
      digest: sha256(text),
      content: { kind: 'excerpt', text },
    })
    const basis = { factId: fact.id, recordVersionId: fact.recordVersionId },
      ref = { id: evidence.id, digest: evidence.digest, recordVersionId: fact.recordVersionId }
    const input = {
      requestId: randomUUID(),
      action: 'submit',
      expectedVersion: 0,
      report: {
        title: 'First assessment',
        body: 'Synthetic observation.',
        basis,
        evidence: [ref],
        gaps: [],
      },
    }
    assert.equal((await api('POST', cmd, input)).status, 403)
    await json('POST', cmd, { action: 'take-over', requestId: randomUUID() })
    assert.equal(
      (
        await api('POST', cmd, {
          ...input,
          report: {
            ...input.report,
            basis: { factId: unrelated.id, recordVersionId: unrelated.recordVersionId },
          },
        })
      ).status,
      409,
    )
    assert.equal(
      (
        await api('POST', cmd, {
          ...input,
          report: { ...input.report, evidence: [{ ...ref, digest: '0'.repeat(64) }] },
        })
      ).status,
      404,
    )
    const first = await json('POST', cmd, input)
    assert.equal(first.state, 'awaiting-review')
    assert.deepEqual(await json('POST', cmd, input), first)
    assert.equal(
      (await api('POST', cmd, { ...input, report: { ...input.report, body: 'Changed' } })).status,
      409,
    )
    assert.equal(
      (
        await api(
          'GET',
          '/api/teams/' + other.id + '/assignments/' + task.taskId + '/delivery/versions/1',
        )
      ).status,
      404,
    )
    assert.equal((await api('GET', path + '/versions/1', undefined, '')).status, 401)
    const scope = '?asEmployee=' + employee.id
    const employeeFiles = await json('GET', evidencePath + scope)
    assert.equal(employeeFiles.employeeId, employee.id)
    assert.deepEqual((await json('GET', path + '/versions/1' + scope)).report.evidence, [ref])
    await json('POST', grantPath, { recordTypeId: type.id, sourceId: source.id, evidence: false })
    assert.deepEqual((await json('GET', path + scope)).versions, [])
    assert.equal((await api('GET', path + '/versions/1' + scope)).status, 404)
    assert.equal((await api('GET', root + '/evidence/' + ref.id + '/content' + scope)).status, 404)
    assert.equal((await json('GET', '/workbench/attention')).pending, 1)
    const owner = await json('GET', '/api/session')
    const updated = await ctx.businessRecords.commitPage(
      owner,
      team.id,
      source.id,
      source.ruleId,
      { kind: 'platform' },
      {
        batchKey: 'later-reading',
        cursor: 'end',
        nextCursor: 'revised',
        coverage: null,
        gaps: [],
        readings: [
          {
            externalId: fact.externalId,
            eventKey: 'updated',
            revision: '2',
            order: '2',
            occurredAt: '2026-02-01T00:00:00Z',
            withdrawn: false,
            fields: { ...fact.fields, title: '更新后的合成告警' },
          },
        ],
      },
    )
    const latest = await json(
      'GET',
      root + '/sources/' + source.id + '/facts/' + updated.factIds[0],
    )
    assert.equal(latest.recordId, fact.recordId)
    assert.notEqual(latest.recordVersionId, fact.recordVersionId)
    await json(
      'POST',
      root + '/records/' + latest.recordId + '/versions/' + latest.recordVersionId + '/evidence',
      {
        requestId: randomUUID(),
        title: '新版独有证据',
        digest: sha256('second'),
        content: { kind: 'excerpt', text: 'second' },
      },
    )
    browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    const page = await browser.newPage({ locale: 'zh-CN' })
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    const recordLink = (row, focus) =>
      base +
      '/#business?' +
      new URLSearchParams({
        team: team.id,
        section: 'data',
        type: type.id,
        record: row.recordId,
        version: row.recordVersionId,
        fact: row.id,
        ...(focus ? { task: task.taskId } : {}),
      })
    await page.goto(recordLink(latest))
    await page.getByRole('heading', { name: '更新后的合成告警', exact: true }).waitFor()
    await page.getByRole('button', { name: /第 1 轮/ }).click()
    const panel = page.locator('[data-work-delivery]')
    const savedVersion = panel.locator('[data-report-version="1"]')
    await savedVersion.waitFor()
    const evidenceLink = savedVersion.getByRole('link', { name: '合成证据', exact: true })
    await evidenceLink.waitFor()
    assert.ok((await evidenceLink.getAttribute('href')).includes(evidence.id))
    assert.ok(!(await savedVersion.innerText()).includes(evidence.digest))
    const checksum = savedVersion.locator('details').filter({ hasText: '校验信息' }).first()
    await checksum.locator('summary').click()
    await checksum.getByText('SHA-256 · ' + evidence.digest, { exact: true }).waitFor()
    const reviewReason = panel
      .locator('form')
      .filter({ has: page.getByRole('button', { name: '退回修改', exact: true }) })
      .locator('textarea')
    const candidatePath = (url) => url.pathname === evidencePath && !url.search
    await page.route(candidatePath, (route) => route.fulfill({ json: employeeFiles }))
    await reviewReason.fill('请补充引用依据。')
    await panel.getByRole('button', { name: '退回修改', exact: true }).click()
    await panel.getByLabel('报告标题').fill('Second assessment')
    await panel.getByLabel('报告正文').fill('Revised synthetic finding.')
    const choices = panel.getByRole('group', { name: '本次引用的证据' })
    const evidenceRetry = panel
      .getByRole('alert')
      .filter({ hasText: '本次引用的证据' })
      .getByRole('button', { name: '重试', exact: true })
    await evidenceRetry.waitFor()
    assert.equal(await choices.count(), 0, 'another reader cannot supply the report evidence')
    await page.unroute(candidatePath)
    await evidenceRetry.click()
    await choices.waitFor()
    assert.deepEqual(await choices.locator('label').allTextContents(), ['合成证据'])
    await panel.getByRole('checkbox', { name: '合成证据' }).check()
    await panel.getByLabel('仍待核实的事项，每行一项').fill('Missing evidence A')
    const reportUrl = base + path + '/versions/2'
    const readMethods = []
    let wrongField = 'taskId'
    await page.route(reportUrl, async (route) => {
      readMethods.push(route.request().method())
      const response = await route.fetch()
      const edition = await response.json()
      await route.fulfill({
        response,
        json: {
          ...edition,
          [wrongField]: wrongField === 'status' ? 'accepted' : randomUUID(),
          report: { ...edition.report, body: 'Mismatched report must stay hidden.' },
        },
      })
    })
    await panel.getByRole('button', { name: '提交报告', exact: true }).click()
    const retryReport = panel.getByRole('button', { name: '重试', exact: true })
    await retryReport.or(panel.locator('[data-report-version="2"]')).first().waitFor()
    for (const field of ['taskId', 'id', 'status']) {
      if (field !== 'taskId') {
        wrongField = field
        await Promise.all([page.waitForResponse(reportUrl), retryReport.click()])
        await retryReport.waitFor()
      }
      assert.equal(await panel.getByText('Mismatched report must stay hidden.').count(), 0)
      assert.equal(await panel.getByRole('button', { name: '验收通过', exact: true }).count(), 0)
    }
    const unreviewed = await json('GET', path + '/versions/2')
    assert.equal(unreviewed.taskId, task.taskId)
    assert.equal(unreviewed.decisions.length, 0)
    assert.deepEqual(readMethods, ['GET', 'GET', 'GET'])
    await page.unroute(reportUrl)
    await retryReport.click()
    await panel.locator('[data-report-version="2"]').waitFor()
    const review = panel
      .locator('form')
      .filter({ has: page.getByRole('button', { name: '验收通过', exact: true }) })
    await review.locator('textarea').fill('已核对来源版本与证据。')
    await review.getByRole('button', { name: '验收通过', exact: true }).click()
    await panel.getByRole('button', { name: '要求修订', exact: true }).waitFor()
    const history = await json('GET', path)
    assert.equal(history.task.state, 'completed')
    assert.deepEqual(
      history.versions.map((r) => [r.version, r.status]),
      [
        [2, 'accepted'],
        [1, 'returned'],
      ],
    )
    assert.equal((await json('GET', '/workbench/attention')).pending, 0)
    const old = await json('GET', path + '/versions/1'),
      second = await json('GET', path + '/versions/2')
    assert.deepEqual(old.report, input.report)
    assert.equal(old.decisions[0].reason, '请补充引用依据。')
    assert.equal(second.report.body, 'Revised synthetic finding.')
    assert.deepEqual(second.report.basis, basis)
    assert.deepEqual(second.report.evidence, [ref])
    assert.equal(second.decisions[0].actor.kind, 'owner')
    const download = panel.locator('a[download]')
    assert.equal(
      await (
        await page.request.get(new URL(await download.getAttribute('href'), base).href)
      ).text(),
      text,
    )
    assert.equal(
      (
        await api('POST', cmd, {
          action: 'review',
          requestId: randomUUID(),
          reportId: first.reportId,
          version: 1,
          decision: 'accept',
          reason: 'late',
        })
      ).status,
      409,
    )
    const assignment = page.locator('[data-assignment="' + task.taskId + '"]')
    const fixed = assignment.getByRole('link', { name: '查看派发时的记录' })
    await fixed.click()
    await page.getByRole('heading', { name: fact.fields.title, exact: true }).waitFor()
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('fact'), fact.id)
    await page.goto(recordLink(unrelated, true))
    await page.getByText('这项任务与当前记录无关。', { exact: true }).waitFor()
    assert.equal(await page.locator('[data-work-delivery]').count(), 0)
    const amend = {
      action: 'request-revision',
      requestId: randomUUID(),
      reportId: second.id,
      version: 2,
      reason: 'Add a new finding.',
    }
    await json('POST', cmd, amend)
    assert.equal((await json('GET', path + '/versions/2')).status, 'accepted')
    assert.equal((await json('GET', path)).task.state, 'running')
  },
)
