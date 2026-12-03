import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { recordSource, publishRecords } from './business-fixture.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

const overview = (conversation, section) =>
  '/conversations/' + conversation + '/overview/' + section
test(
  'the work overview keeps source tasks and report versions scoped, including a returned edition when the team Node is offline',
  { timeout: 105000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const staff = await f.staff('交付团队'),
      other = await f.staff('另一团队')
    const chat = await f.open(staff),
      outsider = await f.open(other)
    const source = (await f.send(chat.id, '核对合成资料')).reply
    const assignments = '/conversations/' + chat.id + '/messages/' + source.id + '/tasks'
    const assign = (title) =>
      f.json('POST', assignments, {
        requestId: randomUUID(),
        title,
        goal: '整理合成资料',
        criteria: '写出核对结果',
      })
    const first = await assign('检查正式交付'),
      second = await assign('等待后续交办')
    const taskPanePath = overview(chat.id, 'tasks/' + first.taskId)
    const selection = await f.json('GET', taskPanePath)
    assert.equal(selection.conversationId, chat.id)
    assert.deepEqual(
      [selection.task.id, selection.task.teamId, selection.task.title],
      [first.taskId, staff.team.id, '检查正式交付'],
    )
    assert.equal((await f.api('GET', overview(outsider.id, 'tasks/' + first.taskId))).status, 404)
    assert.equal(
      (await f.api('GET', taskPanePath + '?asEmployee=' + staff.employee.id)).status,
      403,
    )
    assert.equal(selection.edition, null)
    const feed = await recordSource(f.json, staff.team, '合成工作来源')
    const [fact] = await publishRecords(f.ctx, f.json, staff.team, feed, [
      {
        externalId: 'sample-42',
        fields: { title: '合成样品', severity: 'low', status: 'open' },
      },
    ])
    async function pin(title) {
      const content = title + '的合成摘录'
      const saved = await f.json(
        'POST',
        '/api/teams/' +
          staff.team.id +
          '/records/' +
          fact.recordId +
          '/versions/' +
          fact.recordVersionId +
          '/evidence',
        {
          requestId: randomUUID(),
          title,
          digest: sha256(content),
          content: { kind: 'excerpt', text: content },
        },
      )
      return { id: saved.id, recordVersionId: fact.recordVersionId, digest: saved.digest }
    }
    const cited = await pin('报告引用的依据')
    await pin('记录中另存的依据')
    const task = await f.json('GET', '/api/work/tasks/' + first.taskId)
    const deliveries = '/api/teams/' + staff.team.id + '/assignments/' + first.taskId + '/delivery'
    const command = (v) =>
      f.json('POST', deliveries + '/commands', { requestId: randomUUID(), ...v })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1440, height: 900 },
    })
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel' })
    })
    await context.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    const failures = [],
      reads = [],
      writes = []
    page.on('pageerror', (e) => failures.push(e.message))
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (path.startsWith(deliveries + '/versions/')) reads.push(path)
      if (path === deliveries + '/commands') writes.push(request.method())
    })
    page.setDefaultTimeout(10000)
    await command({ action: 'take-over' })
    const one = await command({
      action: 'submit',
      expectedVersion: 0,
      report: {
        basis: { briefId: task.briefId },
        title: '核对报告',
        body: '第一版保留的正文',
        evidence: [],
        gaps: [],
      },
    })
    await page.goto(f.base + '/#conversation=' + chat.id, { waitUntil: 'commit' })
    const card = page.locator('[data-object-id="' + first.taskId + '"]')
    const result = card.locator('details')
    const toggle = result.locator('summary')
    await toggle.waitFor()
    assert.deepEqual(reads, [])
    assert.equal(await page.locator('[data-object-id="' + second.taskId + '"] summary').count(), 0)
    await toggle.focus()
    await toggle.press('Enter')
    await result.getByText('第一版保留的正文', { exact: true }).waitFor()
    assert.match(await result.textContent(), /第 1 版.*待验收/u)
    await command({
      action: 'review',
      reportId: one.reportId,
      version: 1,
      decision: 'return',
      reason: '补入核对结果',
    })
    await result.getByText(/第 1 版.*已退回/u).waitFor()
    const two = await command({
      action: 'submit',
      expectedVersion: 1,
      report: {
        basis: { briefId: task.briefId },
        title: '核对报告',
        body: '第二版验收的正文',
        evidence: [cited],
        gaps: [],
      },
    })
    await result.getByText('第二版验收的正文', { exact: true }).waitFor()
    assert.match(await result.textContent(), /第 2 版.*待验收/u)
    assert.doesNotMatch(await result.textContent(), /第一版保留的正文/u)
    await command({
      action: 'review',
      reportId: two.reportId,
      version: 2,
      decision: 'accept',
      reason: '已逐条核对',
    })
    await result.getByText(/第 2 版.*已验收/u).waitFor()
    assert.deepEqual(
      new Set(reads),
      new Set([deliveries + '/versions/1', deliveries + '/versions/2']),
    )
    assert.deepEqual(writes, [])
    await toggle.click()
    const third = await assign('另一项待处理')
    const active = overview(chat.id, 'active')
    const page1 = await f.json('GET', active + '?limit=1'),
      page2 = await f.json('GET', active + '?limit=1&cursor=' + page1.next)
    assert.equal(page1.total, 2)
    assert.deepEqual(
      new Set([page1.items[0].id, page2.items[0].id]),
      new Set([second.taskId, third.taskId]),
    )
    assert.equal(page2.next, null)
    assert.equal(
      (await f.api('GET', overview(outsider.id, 'active') + '?cursor=' + page1.next)).status,
      409,
    )
    assert.equal((await f.api('GET', active + '?asEmployee=' + other.employee.id)).status, 403)
    assert.equal((await f.api('GET', active, undefined, '')).status, 401)
    assert.equal((await f.api('GET', overview(randomUUID(), 'reports'))).status, 404)
    for (const [section, id, status] of [
      ['reports', two.reportId, 'accepted'],
      ['history', one.reportId, 'returned'],
    ]) {
      const { items, total } = await f.json('GET', overview(chat.id, section))
      assert.equal(total, 1)
      assert.equal(items[0].id, id)
      assert.equal(items[0].status, status)
      assert.equal(items[0].taskId, first.taskId)
      assert.ok(!('body' in items[0]))
      assert.equal((await f.api('GET', overview(task.conversationId, section))).status, 404)
      assert.equal((await f.json('GET', overview(outsider.id, section))).total, 0)
    }
    await staff.stop()
    await page.reload()
    await page.route(
      f.base + deliveries + '/versions/2',
      async (route) => {
        const prior = await route.fetch({ url: f.base + deliveries + '/versions/1' })
        assert.ok(prior.ok())
        await route.fulfill({ response: prior })
      },
      { times: 1 },
    )
    await toggle.click()
    await result.getByRole('alert').waitFor()
    assert.doesNotMatch(await result.textContent(), /第一版保留的正文|第二版验收的正文/u)
    await result.getByRole('button', { name: '重试' }).click()
    await result.getByText('第二版验收的正文', { exact: true }).waitFor()
    await toggle.click()
    const entry = page.getByRole('button', { name: '工作概览', exact: true })
    await entry.click()
    const pane = page.locator('[data-work-overview="' + chat.id + '"]')
    await pane.locator('[data-work-task="' + second.taskId + '"]').waitFor()
    await pane.locator('summary').filter({ hasText: '已结束' }).click()
    await pane.locator('[data-work-task="' + first.taskId + '"]').waitFor()
    const opener = pane
      .locator('[data-work-task="' + first.taskId + '"]')
      .getByRole('button')
      .first()
    const taskTab = page.getByRole('tab', { name: '检查正式交付', exact: true })
    const taskPanel = page.locator('[data-conversation-task-tab="' + first.taskId + '"]')
    await opener.focus()
    await opener.press('Enter')
    await taskPanel.getByRole('heading', { name: '检查正式交付', exact: true }).waitFor()
    assert.equal(
      await taskTab.evaluate((element) => element === element.ownerDocument.activeElement),
      true,
    )
    assert.equal(new URL(page.url()).hash, '#conversation=' + chat.id)
    await taskPanel
      .getByRole('navigation')
      .getByRole('button', { name: '依据', exact: true })
      .click()
    await taskPanel.getByRole('heading', { name: '报告引用的依据' }).waitFor()
    assert.match(await taskPanel.innerText(), new RegExp(cited.digest))
    assert.doesNotMatch(await taskPanel.innerText(), /记录中另存的依据/)
    const downloadEvidence = page.waitForEvent('download')
    await taskPanel.getByRole('link').click()
    const evidenceBytes = await readFile(await (await downloadEvidence).path())
    assert.equal(evidenceBytes.toString('utf8'), '报告引用的依据的合成摘录')
    assert.equal(sha256(evidenceBytes), cited.digest)
    assert.deepEqual((await f.json('GET', taskPanePath)).edition, { id: two.reportId, version: 2 })
    const sidebar = page.getByRole('complementary', { name: '工具侧栏', exact: true })
    await taskTab.press('Meta+Alt+Enter')
    await sidebar.getByRole('button', { name: '退出全屏', exact: true }).waitFor()
    assert.equal((await sidebar.boundingBox()).width, page.viewportSize().width)
    await taskPanel.getByRole('heading', { name: '报告引用的依据' }).waitFor()
    await taskTab.press('Meta+Alt+Enter')
    await sidebar.getByRole('button', { name: '全屏', exact: true }).waitFor()
    await taskPanel.getByRole('heading', { name: '报告引用的依据' }).waitFor()
    await taskTab.press('Meta+Alt+KeyW')
    await taskPanel.waitFor({ state: 'detached' })
    assert.equal(
      await opener.evaluate((element) => element === element.ownerDocument.activeElement),
      true,
    )
    // A valid page from another conversation cannot supply the selected tab's title or actions.
    await page.route(
      (url) => url.pathname === taskPanePath,
      async (route) => {
        const real = await route.fetch()
        const value = await real.json()
        await route.fulfill({ response: real, json: { ...value, conversationId: outsider.id } })
      },
      { times: 1 },
    )
    await opener.click()
    await taskPanel.getByRole('alert').waitFor()
    assert.equal(await taskTab.count(), 0)
    assert.equal(await taskPanel.getByRole('heading').count(), 0)
    await taskPanel.getByRole('button', { name: '重试' }).click()
    await taskTab.waitFor()
    await page.getByRole('tab', { name: '工作概览', exact: true }).click()
    await pane
      .locator('[data-work-task="' + second.taskId + '"]')
      .getByRole('button')
      .first()
      .click()
    const secondPanel = page.locator('[data-conversation-task-tab="' + second.taskId + '"]')
    await secondPanel.getByRole('heading', { name: '等待后续交办', exact: true }).waitFor()
    assert.equal(await secondPanel.getByRole('button', { name: '依据', exact: true }).count(), 0)
    assert.equal(await taskTab.count(), 0)
    await page.getByRole('tab', { name: '工作概览', exact: true }).click()
    const current = pane.locator('[data-teloa-artifact-row]').filter({ hasText: 'v2' })
    await current.getByRole('button').first().click()
    const reader = page.locator('[data-artifact-reader]')
    await reader.getByText('第二版验收的正文', { exact: true }).waitFor()
    assert.equal(await reader.getAttribute('data-artifact-reader'), two.reportId)
    await page.locator('[data-artifact-close]').click()
    const old = pane.locator('details').filter({ has: page.locator('[data-teloa-artifact-row]') })
    await old.locator('summary').click()
    const oldRow = old.locator('[data-teloa-artifact-row]').filter({ hasText: 'v1' })
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await page.evaluate(() => globalThis.document.fonts.ready.then(() => undefined))
      await page.locator('[data-environment-files]').screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-conversation-work-overview.png'),
        animations: 'disabled',
      })
    }
    await oldRow.getByRole('button').first().click()
    await reader.getByText('第一版保留的正文', { exact: true }).waitFor()
    assert.equal(await reader.getAttribute('data-artifact-reader'), one.reportId)
    assert.doesNotMatch(await reader.textContent(), /第二版验收的正文/)
    await page.locator('[data-artifact-close]').click()
    const downloaded = page.waitForEvent('download')
    await oldRow.getByRole('button').last().click()
    const file = await downloaded
    assert.equal(file.suggestedFilename(), 'teloa-' + first.taskId + '-v1.md')
    assert.equal(await readFile(await file.path(), 'utf8'), '# 核对报告\n\n第一版保留的正文\n')
    const files = page.locator('[data-environment-files]')
    await files.getByRole('button', { name: '新标签页', exact: true }).click()
    await files.getByRole('button', { name: '工作区文件', exact: true }).click()
    await files.getByRole('status').filter({ hasText: '离线' }).waitFor()
    assert.equal(await pane.isVisible(), false)
    await files.getByRole('tab', { name: '工作概览', exact: true }).click()
    await pane.waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await files.waitFor({ state: 'hidden' })
    assert.equal(await entry.isDisabled(), true)
    assert.equal(new URL(page.url()).hash, '#conversation=' + chat.id)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(f.base + '/#conversation=' + outsider.id)
    await entry.click()
    const otherPane = page.locator('[data-work-overview="' + outsider.id + '"]')
    await otherPane.getByText('这段会话还没有工作记录。').waitFor()
    assert.doesNotMatch(await otherPane.textContent(), /核对报告|检查正式交付/)
    assert.deepEqual(failures, [])
  },
)
