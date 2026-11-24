import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { clickDuringUpdate } from './pointer-fixture.mjs'

async function openTask(json, project, team, title) {
  const { taskId } = await json('POST', '/api/projects/' + project.id + '/tasks', {
    requestId: randomUUID(),
    expectedRevision: 0,
    employeeId: team.employees[0].id,
    title,
    goal: '提交定稿',
    criteria: '本人逐版验收',
  })
  const path = '/api/teams/' + team.id + '/assignments/' + taskId
  const { brief } = await json('GET', path)
  const command = (cmd) =>
    json('POST', path + '/delivery/commands', { requestId: randomUUID(), ...cmd })
  await command({ action: 'take-over' })
  return {
    taskId,
    command,
    submit: (previous, body, evidence = []) =>
      command({
        action: 'submit',
        expectedVersion: previous,
        report: { title, body, basis: { briefId: brief.id }, gaps: [], evidence },
      }),
  }
}
const review = (r, decision) => ({
  requestId: randomUUID(),
  action: 'review',
  decision,
  reportId: r.reportId,
  version: r.version,
  reason: decision === 'accept' ? '依约验收' : '请修订正文',
})

test(
  'reviewed project rules publish one accepted version with only approved evidence and preserve manual publication',
  { timeout: 120000 },
  async (t) => {
    const { ctx, json, api, endpoint, base, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '编写报告团队'),
      receiving = await recordTeam(json, '接收定稿团队')
    const peers = []
    let browser
    closePeers(async () => {
      await browser?.close()
      for (const p of peers) await p.stop()
    })
    for (const target of [team, receiving])
      peers.push((await activateTeamEmployee(json, target, endpoint)).peer)
    const { main, privateFile } = await sourceReport(ctx, json, team)
    const employee = team.employees[0].id,
      destination = { kind: 'team', id: receiving.id }
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '项目成果', goal: '核对版本和收件人', employeeIds: [employee] },
    })
    const projectTask = (title) => openTask(json, project, team, title)
    const historical = await projectTask('规则启用前定稿')
    await historical.command(review(await historical.submit(0, '已经验收的旧报告'), 'accept'))
    const task = await projectTask('项目分批成果')
    const first = await task.submit(0, '人工核对的草稿正文。', [main, privateFile])
    const rules = '/api/publication-rules'
    const evidence = rules + '/projects/' + project.id + '/evidence'
    assert.deepEqual(
      (await json('GET', evidence + '?ids=' + main.id)).items.map((f) => f.id),
      [main.id],
    )
    assert.equal((await api('GET', evidence + '?ids=' + randomUUID())).status, 422)
    assert.equal((await api('GET', evidence + '?ids=bad')).status, 400)
    assert.equal((await api('GET', rules + '?asEmployee=' + employee)).status, 403)
    assert.equal((await api('GET', rules, undefined, '')).status, 401)
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1300, height: 900 } })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await page.goto(base + '/#materials')
    await page.getByRole('link', { name: '发布记录', exact: true }).click()
    const open = () => page.getByRole('button', { name: '发布规则', exact: true }).click()
    await open()
    await page.getByLabel('规则名称', { exact: true }).fill('按验收发布')
    await page.getByLabel('来源项目', { exact: true }).selectOption(project.id)
    await page.getByLabel('发布目标业务范围', { exact: true }).selectOption(receiving.id)
    await page.getByLabel('准许交接的材料.txt').check()
    await page.getByRole('button', { name: '核对发布规则', exact: true }).click()
    const panel = page.getByRole('region', { name: '核对发布规则' })
    await panel.getByText(main.digest, { exact: true }).waitFor()
    assert.equal(await panel.getByText(privateFile.digest, { exact: true }).count(), 0)
    await panel.getByRole('checkbox').check()
    const sent = []
    const committed = Promise.withResolvers(),
      deliverReceipt = Promise.withResolvers()
    await page.route('**/api/publication-rules', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const attempt = sent.push(route.request().postDataJSON())
      const response = await route.fetch()
      if (attempt === 1) {
        assert.equal(response.status(), 200)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'receipt_unavailable' }),
        })
      }
      if (attempt === 2) {
        committed.resolve(response.status())
        await deliverReceipt.promise
      }
      return route.fulfill({ response })
    })
    const recover = page.getByRole('button', { name: '核对原规则请求' })
    await panel.getByRole('button', { name: '确认保存规则' }).click()
    await page.getByRole('alert').filter({ hasText: 'receipt_unavailable' }).waitFor()
    const releaseList = Promise.withResolvers(),
      releaseRules = Promise.withResolvers()
    t.after(() => {
      releaseList.resolve()
      releaseRules.resolve()
    })
    await page.route(
      (url) => url.pathname === '/api/publications',
      async (route) => {
        await releaseList.promise
        await route.continue()
      },
    )
    await page.route(
      (url) => url.pathname === rules,
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        await releaseRules.promise
        await route.continue()
      },
    )
    await page.reload()
    const rulesEntry = page.getByRole('button', { name: '发布规则', exact: true })
    await clickDuringUpdate(page, rulesEntry, async () => {
      releaseList.resolve()
      await page.getByText('没有符合当前筛选的发布记录。', { exact: true }).waitFor()
    })
    assert.equal(await rulesEntry.getAttribute('aria-expanded'), 'true')
    await clickDuringUpdate(page, recover, async () => {
      releaseRules.resolve()
      await page.getByRole('heading', { name: '按验收发布', exact: true }).waitFor()
    })
    assert.equal(await committed.promise, 200)
    // Leave just before the successful receipt arrives. The command must still be recoverable
    // when the generic write hook has consumed its receipt while the editor was unmounted.
    await open()
    const acknowledged = page.waitForResponse(
      (r) => new URL(r.url()).pathname === rules && r.request().method() === 'POST' && r.ok(),
    )
    deliverReceipt.resolve()
    await acknowledged
    await page.waitForFunction(
      () =>
        !Object.keys(sessionStorage).some((k) => k.startsWith('teloa:publication-rule-request:')),
    )
    await open()
    await recover.click()
    await recover.waitFor({ state: 'hidden' })
    assert.deepEqual(sent, [sent[0], sent[0], sent[0]])
    const [rule] = (await json('GET', rules)).items
    assert.equal(rule.revision, 1)
    const change = (extra) => ({ ...sent[0], requestId: randomUUID(), ...extra })
    assert.equal((await api('POST', rules, change({}))).status, 409)
    assert.equal((await api('POST', rules, change({ ruleId: randomUUID() }))).status, 409)
    assert.equal(
      (
        await api(
          'POST',
          rules,
          change({
            expectedRevision: 1,
            definition: { ...sent[0].definition, evidenceIds: [randomUUID()] },
          }),
        )
      ).status,
      422,
    )
    const jobs = () => json('GET', rules + '/jobs')
    assert.equal((await jobs()).items.length, 0)
    await task.command(review(first, 'return'))
    assert.equal((await jobs()).items.length, 0)
    const source = { kind: 'report', teamId: team.id, taskId: task.taskId, version: 1 }
    const choice = { source, target: destination, fields: [], attachments: [] }
    const manual = await json('POST', '/api/publications/preview', choice)
    const draftCopy = await json('POST', '/api/publications', {
      ...choice,
      requestId: randomUUID(),
      digest: manual.digest,
    })
    const second = await task.submit(1, '本人已核对的修订版本。', [main, privateFile])
    assert.equal((await jobs()).items.length, 0)
    const accept = review(second, 'accept')
    assert.deepEqual(await task.command(accept), await task.command(accept))
    const [job] = (
      await until(
        jobs,
        (r) => r.items.some((j) => j.state === 'completed'),
        'the accepted version to be published',
      )
    ).items
    assert.equal(job.reportId, second.reportId)
    assert.equal(job.ruleId, rule.id)
    assert.equal(job.attempts, 1)
    assert.equal(job.version, 2)
    const history = page.getByRole('region', { name: '规则执行记录' })
    await history.getByRole('link', { name: '打开发布副本' }).click()
    await page
      .locator('[data-published-copy]')
      .getByText('本人已核对的修订版本。', { exact: true })
      .waitFor()
    const recipient = '?asEmployee=' + receiving.employees[0].id
    const copy = await json('GET', '/api/publications/' + job.publicationId + recipient)
    assert.equal(copy.source, null)
    assert.deepEqual(
      copy.content.files.map((f) => f.title),
      ['准许交接的材料.txt'],
    )
    assert.equal(
      (await json('GET', '/api/publications/' + draftCopy.id + recipient)).content.body,
      '人工核对的草稿正文。',
    )
    const disabled = await json(
      'POST',
      rules,
      change({ expectedRevision: 1, definition: { ...sent[0].definition, enabled: false } }),
    )
    assert.equal(disabled.revision, 2)
    const later = await projectTask('停用后定稿')
    await later.command(review(await later.submit(0, '停用后的报告'), 'accept'))
    assert.equal((await jobs()).items.length, 1)
    assert.equal((await json('GET', '/api/publications')).items.length, 2)
    assert.equal(
      (await json('GET', '/api/publications/' + job.publicationId + recipient)).content.body,
      copy.content.body,
    )
    assert.deepEqual(errors, [])
  },
)

test(
  'a blocked publication keeps its acceptance and retry binds to the original rule revision',
  { timeout: 90000 },
  async (t) => {
    const { json, api, endpoint, closePeers } = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(json, '项目报告组')
    const { peer, employee } = await activateTeamEmployee(json, team, endpoint)
    closePeers(() => peer.stop())
    const project = (title) =>
      json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title, goal: '定稿交付', employeeIds: [employee.id] },
      })
    const source = await project('来源项目'),
      target = await project('接收项目')
    const gate = (revision, action) =>
      json('POST', '/api/projects/' + target.id + '/changes', {
        requestId: randomUUID(),
        expectedRevision: revision,
        change: { kind: 'state', action, reason: '核对接收范围' },
      })
    const path = '/api/publication-rules',
      save = {
        ruleId: randomUUID(),
        requestId: randomUUID(),
        expectedRevision: 0,
        definition: {
          name: '仅发布正文',
          projectId: source.id,
          target: { kind: 'project', id: target.id },
          enabled: true,
          evidenceIds: [],
        },
      }
    await json('POST', path, save)
    await gate(0, 'archive')
    async function accepted(title) {
      const task = await openTask(json, source, team, title)
      const submitted = await task.submit(0, title)
      assert.equal((await task.command(review(submitted, 'accept'))).state, 'completed')
      const page = await until(
        () => json('GET', path + '/jobs'),
        (r) => r.items.some((j) => j.reportId === submitted.reportId && j.state === 'failed'),
        'a blocked destination',
      )
      const job = page.items.find((j) => j.reportId === submitted.reportId)
      assert.equal(job.reason, 'publication_target_unavailable')
      assert.equal(job.attempts, 1)
      return job
    }
    const blocked = await accepted('归档前已约定的工作')
    assert.equal((await json('GET', '/api/publications')).items.length, 0)
    await gate(1, 'restore')
    const retry = { requestId: randomUUID(), expectedAttempts: 1 },
      retryPath = path + '/jobs/' + blocked.id + '/retry'
    assert.deepEqual(await json('POST', retryPath, retry), await json('POST', retryPath, retry))
    const finished = (
      await until(
        () => json('GET', path + '/jobs'),
        (r) => r.items[0].state === 'completed',
        'retry after restoring the receiver',
      )
    ).items[0]
    assert.equal(finished.id, blocked.id)
    assert.equal(finished.attempts, 2)
    const published = (await json('GET', '/api/publications')).items
    assert.equal(published.length, 1)
    assert.equal(published[0].id, finished.publicationId)
    await gate(2, 'archive')
    const second = await accepted('旧配置待办')
    await json('POST', path, {
      ...save,
      requestId: randomUUID(),
      expectedRevision: 1,
      definition: { ...save.definition, enabled: false },
    })
    const cancelled = (await json('GET', path + '/jobs')).items.find((j) => j.id === second.id)
    assert.equal(cancelled.state, 'cancelled')
    assert.equal(cancelled.reason, 'rule_changed')
    await gate(3, 'restore')
    assert.equal(
      (
        await api('POST', path + '/jobs/' + second.id + '/retry', {
          requestId: randomUUID(),
          expectedAttempts: 1,
        })
      ).status,
      409,
    )
    assert.equal((await json('GET', '/api/publications')).items.length, 1)
  },
)
