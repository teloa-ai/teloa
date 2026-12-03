import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { clickAcrossTaskLayouts, clickDuringUpdate, pressMouseOn } from './pointer-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import {
  recordTeam,
  recordSource,
  publishRecords,
  activateTeamEmployee,
} from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'

test(
  'archives an individual paused plan, preserves its history and links, and restores it without resuming',
  { timeout: 95000 },
  async (t) => {
    const f = await protocolFixture(t)
    const team = await recordTeam(f.json, '归档计划组', schedulePackage('30 9 * * *'))
    const other = await recordTeam(f.json, '其他计划组', schedulePackage('30 9 * * *'))
    const plan = team.resources.find(({ resource }) => resource.kind === 'plan')
    const id = plan.id,
      directory = '/api/work/plans?team=' + team.id
    const detail = '/api/work/plans/' + id
    const root = '/api/teams/' + team.id + '/plans/' + id
    const history = await f.json('GET', root + '/occurrences')
    const before = await f.json('GET', detail)
    const command = {
      requestId: randomUUID(),
      action: 'archive',
      expectedArchiveRevision: before.archiveRevision,
      expectedVersionId: before.versionId,
      expectedAssigneeRevision: before.assigneeRevision ?? 0,
      expectedTimezone: before.timezone,
    }
    assert.equal(
      (await f.api('POST', root + '/archive', { ...command, expectedArchiveRevision: 10 })).status,
      409,
    )
    assert.equal(
      (await f.api('POST', root.replace(team.id, other.id) + '/archive', command)).status,
      404,
    )
    assert.equal(
      (await f.api('POST', root + '/archive?asEmployee=' + team.employees[0].id, command)).status,
      403,
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(13000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const url = f.base + '/#plans?team=' + team.id + '&item=' + id
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    const writes = [],
      archivePath = root + '/archive'
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === archivePath && request.method() === 'POST')
        writes.push(request.postDataJSON())
    })
    const archive = page.getByRole('button', { name: '归档计划', exact: true })
    await archive.waitFor()
    const response = page.waitForResponse(
      (entry) =>
        new URL(entry.url()).pathname === archivePath && entry.request().method() === 'POST',
    )
    await archive.click()
    const receipt = await (await response).json()
    assert.equal(receipt.planId, id)
    assert.ok(receipt.archivedAt)
    assert.equal((await f.json('GET', directory)).total, 0)
    assert.equal((await f.json('GET', directory + '&archived=yes')).items[0].id, id)
    const snapshot = await f.json('GET', detail)
    assert.equal(snapshot.state, 'paused')
    assert.deepEqual(await f.json('POST', archivePath, writes[0]), receipt)
    assert.equal(
      (
        await f.api('PUT', '/api/teams/' + team.id + '/resources/' + id + '/enabled', {
          enabled: true,
        })
      ).status,
      409,
    )
    assert.deepEqual(await f.json('GET', root + '/occurrences'), history)
    await page.reload({ waitUntil: 'domcontentloaded' })
    const restore = page.waitForResponse(
      (entry) =>
        new URL(entry.url()).pathname === archivePath && entry.request().method() === 'POST',
    )
    await page.getByRole('button', { name: '撤销', exact: true }).click()
    assert.ok((await restore).ok())
    const restored = await f.json('GET', detail)
    assert.deepEqual([restored.archivedAt, restored.state], [null, 'paused'])
    assert.deepEqual(await f.json('POST', archivePath, writes[0]), receipt)
    assert.equal((await f.json('GET', directory)).items[0].id, id)
  },
)

test(
  'original task and plan directories preserve team filters, pinned sources and deliberate catch-up with the Worker offline',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, endpoint, json, api, closePeers, dropNextResponse } =
      await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    let browser,
      peers = []
    closePeers(async () => {
      await browser?.close()
      await Promise.all(peers.map((p) => p.stop()))
    })
    const left = await recordTeam(json, '值班甲组'),
      right = await recordTeam(json, '值班乙组'),
      getPlan = (t) => t.resources.find((r) => r.resource.kind === 'plan')
    const selected = getPlan(left),
      root = '/api/teams/' + left.id,
      planPath = root + '/plans/' + selected.id,
      taskPath = root + '/assignments'
    for (const [team, keys] of [
      [left, ['first', 'second']],
      [right, ['third']],
    ]) {
      const source = await recordSource(json, team, 'Synthetic source')
      const { peer, employee } = await activateTeamEmployee(json, team, endpoint)
      peers.push(peer)
      await json('POST', '/api/teams/' + team.id + '/employees/' + employee.id + '/record-grants', {
        recordTypeId: team.resources.find((r) => r.resource.kind === 'record-type').id,
        sourceId: source.id,
        evidence: true,
      })
      const facts = await publishRecords(
        ctx,
        json,
        team,
        source,
        keys.map((externalId) => ({
          externalId,
          occurredAt: externalId === 'second' ? '2026-01-05T09:00:00Z' : '2026-01-04T09:00:00Z',
          fields: { title: externalId, severity: 'high', status: 'open' },
        })),
      )
      if (team.id === right.id)
        await json('POST', '/api/teams/' + right.id + '/assignments', {
          requestId: randomUUID(),
          action: 'assign',
          planId: getPlan(team).id,
          factId: facts[0].id,
          goal: 'Right team only',
        })
    }
    const otherPlan = getPlan(right).id
    const otherRoot = '/api/teams/' + right.id
    await json('PUT', otherRoot + '/resources/' + otherPlan + '/enabled', { enabled: true })
    const otherActivity = await until(
      () => json('GET', otherRoot + '/plans/' + otherPlan + '/activity'),
      (r) => r.inputs.some((row) => row.externalId === 'third'),
      'the other team’s original plan activity',
    )
    const list = '/api/work/plans?limit=1'
    assert.equal((await api('GET', list, undefined, '')).status, 401)
    assert.equal((await api('GET', '/api/work/plans/' + randomUUID())).status, 404)
    const first = await json('GET', list),
      next = await json('GET', list + '&cursor=' + encodeURIComponent(first.next))
    assert.equal(first.total, 2)
    assert.notEqual(first.items[0].id, next.items[0].id)
    assert.equal(next.next, null)
    assert.equal(
      (await api('GET', list + '&team=' + left.id + '&cursor=' + encodeURIComponent(first.next)))
        .status,
      400,
    )
    const plan = await json('GET', '/api/work/plans/' + selected.id)
    assert.equal(plan.employeeId, left.employees[0].id)
    assert.ok(plan.templateVersionId)
    assert.equal(plan.state, 'paused')
    assert.deepEqual((await json('GET', '/api/work/tasks?team=' + left.id)).items, [])
    assert.equal((await json('GET', '/api/work/tasks?query=Right')).items[0].teamId, right.id)
    browser = await firefox.launch()
    const context = await browser.newContext({
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      viewport: { width: 1360, height: 900 },
    })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await openWorkbenchPage(page, base, 'signed-out')
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.goto(base + '/#plans?team=' + left.id)
    const directoryView = page.locator('[data-task-directory-mode="plans"]')
    await directoryView.getByRole('heading', { name: '自动化', level: 1, exact: true }).waitFor()
    page.setDefaultTimeout(13000)
    const search = directoryView.getByRole('searchbox')
    const filters = directoryView.locator('button[aria-haspopup="dialog"]').first()
    const targetRow = directoryView.locator('[data-teloa-entry="' + selected.id + '"]')
    await targetRow.waitFor()
    const previousHistoryLength = await page.evaluate(() => globalThis.history.length)
    await search.pressSequentially(plan.title)
    await filters.focus()
    await filters.press('Enter')
    const filterPanel = directoryView.getByRole('dialog')
    const employeeChoice = filterPanel.getByRole('combobox', { name: '负责人', exact: true })
    await filterPanel
      .getByRole('combobox', { name: '全部状态', exact: true })
      .selectOption('paused')
    await employeeChoice.selectOption(plan.employeeId)
    await employeeChoice.press('Escape')
    const scopedList = new URL(page.url())
    const filterValues = new URLSearchParams(scopedList.hash.split('?')[1])
    assert.deepEqual(
      [filterValues.get('q'), filterValues.get('state'), filterValues.get('employee')],
      [plan.title, 'paused', plan.employeeId],
    )
    assert.equal(await page.evaluate(() => globalThis.history.length), previousHistoryLength + 2)
    await targetRow.focus()
    await targetRow.press('Enter')
    await page.waitForURL(
      (url) => new URLSearchParams(url.hash.split('?')[1]).get('item') === selected.id,
    )
    const selectedUrl = page.url()
    assert.equal(new URLSearchParams(new URL(selectedUrl).hash.split('?')[1]).get('q'), plan.title)
    await page.goBack()
    await targetRow.waitFor()
    await page.waitForFunction(
      (id) => globalThis.document.activeElement?.getAttribute('data-teloa-entry') === id,
      selected.id,
    )
    assert.equal(page.url(), scopedList.href)
    await page.goForward()
    await page.reload()
    const copied = await context.newPage()
    await copied.setViewportSize({ width: 390, height: 844 })
    await openWorkbenchPage(copied, selectedUrl, 'signed-in')
    const copiedPane = copied.locator('article[data-teloa-pane="detail"]')
    await copiedPane.getByRole('heading', { name: plan.title, exact: true }).waitFor()
    await copiedPane.getByRole('button', { name: /返回/ }).first().click()
    assert.equal(await copied.getByRole('searchbox').inputValue(), plan.title)
    await copied.locator('[data-teloa-entry="' + selected.id + '"]').waitFor()
    assert.equal(await copied.locator('[data-teloa-entry="' + getPlan(right).id + '"]').count(), 0)
    await copied.close()
    const planUrl = base + '/#plans?team=' + left.id + '&item=' + selected.id
    await page.goto(planUrl)
    const detail = page.locator('article[data-teloa-pane="detail"]')
    await detail
      .getByRole('heading', { name: plan.title })
      .waitFor()
      .catch(async (e) => {
        throw new Error(
          [
            e.message,
            page.url(),
            (await page.locator('body').innerText()).slice(-2000),
            ...pageErrors,
          ].join('\n'),
        )
      })
    const enablePlan = detail.getByRole('button', { name: /恢复|启动|启用/ })
    const enablePath = root + '/resources/' + selected.id + '/enabled'
    const planChanges = []
    page.on('request', (request) => {
      if (request.url() === base + enablePath && request.method() === 'PUT')
        planChanges.push(request.postDataJSON().enabled)
    })
    const [enabled] = await Promise.all([
      page.waitForResponse(
        (r) => new URL(r.url()).pathname === enablePath && r.request().method() === 'PUT',
      ),
      clickAcrossTaskLayouts(page, enablePlan),
    ])
    assert.equal(enabled.status(), 200)
    const firstActivity = await until(
      () => json('GET', planPath + '/activity?optional=true'),
      (r) => r.inputs.length === 2,
      'two explicitly optional old events',
    )
    assert.equal(firstActivity.enabled, true)
    await until(
      () => json('GET', '/api/work/plans/' + selected.id),
      (r) => r.state === 'active' && r.optionalCount === 2,
      'plan read model',
    )
    const candidate = firstActivity.inputs.find((x) => x.externalId === 'first')
    const activity = detail.getByRole('region', { name: '计划触发记录' })
    for (const query of [
      'fromAt=2026-01-04T09:00:00Z',
      'fromAt=2026-01-05T09:00:00Z&throughAt=2026-01-04T09:00:00Z',
      'limit=101',
    ])
      assert.equal((await api('GET', planPath + '/activity?' + query)).status, 400)
    assert.equal(
      (await api('GET', planPath + '/activity?asEmployee=' + plan.employeeId)).status,
      403,
    )
    const bounded = await json('GET', planPath + '/activity?limit=1')
    assert.ok(bounded.next)
    const older = await json('GET', planPath + '/activity?limit=1&before=' + bounded.next)
    assert.equal(older.next, null)
    assert.notEqual(bounded.inputs[0].factId, older.inputs[0].factId)
    await activity.locator('summary').click()
    await activity.getByText(/Asia\/Shanghai/).waitFor()
    await activity.getByLabel('开始时间', { exact: true }).fill('2026-01-04T17:00')
    await activity.getByLabel('截至时间（包含）', { exact: true }).fill('2026-01-04T17:00')
    const previewLimit = activity.getByRole('spinbutton', { name: /最多预览/ })
    for (const name of [
      '批次 Token 上限',
      '批次推进轮次上限',
      '累计模型耗时上限（分钟）',
      '批次并发上限',
    ]) {
      const limit = activity.getByRole('spinbutton', { name, exact: true })
      assert.ok(await limit.isDisabled())
      assert.equal(await limit.inputValue(), '')
    }
    await previewLimit.fill('1')
    assert.equal(await activity.locator('li').first().getByRole('checkbox').isDisabled(), true)
    const rangeRead = (url) =>
      url.pathname === planPath + '/activity' &&
      url.searchParams.get('fromAt') === '2026-01-04T09:00:00.000Z'
    let failedPreview
    await page.route(
      rangeRead,
      (route) => {
        failedPreview = route.request().url()
        return route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
      },
      { times: 1 },
    )
    await activity.getByRole('button', { name: '预览可补跑项' }).click()
    await activity.getByRole('alert').waitFor()
    assert.equal(await activity.locator('li').count(), 0)
    assert.equal(await previewLimit.inputValue(), '1')
    assert.deepEqual((await json('GET', '/api/work/tasks?team=' + left.id)).items, [])
    const retryPreview = activity.getByRole('button', { name: '重试', exact: true })
    await retryPreview.waitFor()
    const wrongPreview = activity.locator('li').filter({ hasText: 'third' })
    const mismatched = activity.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' })
    await page.route(rangeRead, (route) => route.fulfill({ json: otherActivity }))
    await retryPreview.press('Enter')
    await mismatched.or(wrongPreview).first().waitFor()
    assert.equal(await wrongPreview.count(), 0)
    assert.equal(await activity.getByRole('link', { name: '打开来源记录' }).count(), 0)
    assert.equal(await previewLimit.inputValue(), '1')
    assert.deepEqual((await json('GET', '/api/work/tasks?team=' + left.id)).items, [])
    await page.unroute(rangeRead)
    const [preview] = await Promise.all([
      page.waitForResponse((q) => q.url() === failedPreview && q.ok()),
      retryPreview.press('Enter'),
    ])
    const fixedPreview = await preview.json()
    assert.equal(fixedPreview.planId, selected.id)
    assert.equal(fixedPreview.teamId, left.id)
    assert.deepEqual(
      fixedPreview.inputs.map((row) => row.factId),
      [candidate.factId],
    )
    await activity.locator('li').filter({ hasText: 'first' }).getByRole('checkbox').waitFor()
    assert.equal(await activity.locator('li').filter({ hasText: 'second' }).count(), 0)
    const recordLink = activity.getByRole('link', { name: '打开来源记录', exact: true })
    const source = new URL(await recordLink.getAttribute('href'), base)
    const recordQuery = new URLSearchParams(source.hash.split('?')[1])
    assert.equal(recordQuery.get('record'), candidate.recordId)
    assert.equal(recordQuery.get('version'), candidate.recordVersionId)
    assert.equal(recordQuery.get('fact'), candidate.factId)
    assert.deepEqual((await json('GET', '/api/work/tasks?team=' + left.id)).items, [])
    await detail.locator('li').filter({ hasText: 'first' }).getByRole('checkbox').check()
    for (const [width, height, name] of [
      [1360, 900, 'desktop'],
      [390, 844, 'narrow'],
    ]) {
      await page.setViewportSize({ width, height })
      assert.ok(await activity.evaluate((el) => el.scrollWidth <= el.clientWidth))
      if (process.env.TELOA_TEST_CAPTURE_DIR) {
        await mkdir(process.env.TELOA_TEST_CAPTURE_DIR, { recursive: true })
        const path = join(process.env.TELOA_TEST_CAPTURE_DIR, 'plan-history-' + name + '.png')
        const capture =
          name === 'desktop' ? activity : activity.getByRole('group', { name: /勾选要补办/ })
        await capture.screenshot({ path })
      }
    }
    await page.setViewportSize({ width: 1360, height: 900 })
    let request, receipt
    const submissions = []
    await page.route('**' + taskPath, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      submissions.push(route.request().postDataJSON())
      if (submissions.length === 1) {
        request = submissions[0]
        return route.abort('connectionreset')
      }
      const accepted = await route.fetch()
      assert.equal(accepted.status(), 200)
      receipt = await accepted.json()
      return route.abort('connectionreset')
    })
    await activity.getByRole('button', { name: /确认补|确认.*办理/ }).click()
    await activity.getByRole('alert').waitFor()
    const historyReady = Promise.withResolvers()
    const historyPath = (url) => url.pathname === planPath + '/activity'
    await page.route(historyPath, async (route) => {
      await historyReady.promise
      await route.continue()
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    const recover = activity.getByRole('button', { name: '核对原确认', exact: true })
    const resubmit = activity.getByRole('button', { name: '重新提交原请求' })
    const lookup = taskPath + '/requests/' + request.requestId
    await page.route(
      '**' + lookup + '?*',
      async (route) => {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        const missing = await response.json()
        assert.equal(missing.state, 'missing')
        await route.fulfill({ json: { ...missing, teamId: right.id } })
      },
      { times: 1 },
    )
    // The recovery control is available before the reloaded plan history has been painted.
    const point = await pressMouseOn(page, recover)
    historyReady.resolve()
    await activity.locator('li').filter({ hasText: 'first' }).waitFor()
    assert.equal(
      await recover.evaluate(
        (button, { clientX, clientY }) =>
          button.contains(button.ownerDocument.elementFromPoint(clientX, clientY)),
        point,
      ),
      false,
      'the history moved the control away from the stationary pointer',
    )
    const [wrongTeam] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === lookup),
      page.mouse.up(),
    ])
    assert.equal((await wrongTeam.json()).teamId, right.id)
    await page.unroute(historyPath)
    await activity.getByRole('alert').waitFor()
    assert.equal(await resubmit.count(), 0)
    await recover.click()
    await resubmit.waitFor()
    assert.deepEqual(submissions, [request])
    assert.deepEqual((await json('GET', '/api/work/tasks?team=' + left.id)).items, [])
    await resubmit.click()
    await activity.getByRole('alert').waitFor()
    const received = page.waitForResponse(
      (r) => new URL(r.url()).pathname === lookup && r.request().method() === 'GET',
    )
    await recover.click()
    const response = await received
    const saved = await response.json()
    assert.equal(saved.state, 'received')
    assert.equal(saved.taskId, receipt.taskId)
    await recover.waitFor({ state: 'hidden' })
    assert.deepEqual(submissions, [request, request])
    const query = '?proof=' + saved.proof
    assert.equal((await api('GET', lookup + query + '&asEmployee=' + plan.employeeId)).status, 403)
    assert.equal((await api('GET', lookup + '?proof=' + '0'.repeat(64))).status, 409)
    assert.equal((await json('GET', lookup.replace(left.id, right.id) + query)).state, 'missing')
    await until(
      () => json('GET', planPath + '/activity'),
      (r) => r.inputs.find((x) => x.factId === candidate.factId)?.taskId === receipt.taskId,
      'catchup receipt',
    )
    const one = (await json('GET', '/api/work/tasks?team=' + left.id)).items
    assert.equal(one.length, 1)
    assert.equal(one[0].sourceConversationId, null)
    assert.ok(
      !(await json('GET', '/conversations')).conversations.some(
        (row) => row.id === one[0].conversationId,
      ),
    )
    assert.ok(
      !(await json('GET', '/api/work/conversations')).items.some(
        (row) => row.id === one[0].conversationId,
      ),
    )
    assert.equal(one[0].factId, candidate.factId)
    assert.equal(one[0].recordVersionId, candidate.recordVersionId)
    assert.equal(request.action, 'backfill')
    assert.deepEqual(Object.keys(request).sort(), ['action', 'factId', 'planId', 'requestId'])
    assert.equal((await json('GET', '/api/work/plans/' + selected.id)).optionalCount, 1)
    await detail
      .locator('li')
      .filter({ hasText: 'first' })
      .getByRole('link', { name: '打开来源记录' })
      .click()
    await page
      .locator('[data-record-detail="' + candidate.recordId + '"]')
      .getByRole('heading', { name: 'first', exact: true })
      .waitFor()
    await page.goBack()
    await activity.locator('li').filter({ hasText: 'first' }).waitFor()
    assert.equal(await previewLimit.inputValue(), '1')
    assert.equal(await activity.locator('li').filter({ hasText: 'second' }).count(), 0)
    await detail
      .locator('li')
      .filter({ hasText: 'first' })
      .getByRole('link', { name: '任务', exact: true })
      .click()
    await page
      .locator('[data-task-directory-mode="tasks"] article')
      .getByRole('heading', { name: one[0].title, exact: true })
      .waitFor()
    assert.equal((await json('GET', '/api/work/tasks/' + receipt.taskId)).teamName, '值班甲组')
    assert.deepEqual(
      (await json('GET', '/api/work/tasks/' + receipt.taskId + '/executions')).items,
      [],
    )
    assert.equal(
      await detail.locator('a[href="#conversation=' + one[0].conversationId + '"]').count(),
      0,
    )
    const sourceLink = detail.getByRole('link', { name: '业务记录', exact: true })
    assert.ok((await sourceLink.getAttribute('href')).includes(candidate.recordVersionId))
    await clickAcrossTaskLayouts(
      page,
      detail.getByRole('button', { name: '暂停任务', exact: true }),
    )
    const control = detail
      .locator('form')
      .filter({ has: page.getByRole('textbox', { name: /原因/ }) })
    await control.getByRole('textbox').fill('原工作台暂停操作。')
    const controlPath = taskPath + '/' + receipt.taskId + '/control'
    const controls = []
    page.on('request', (request) => {
      if (request.url() === base + controlPath && request.method() === 'POST')
        controls.push(request.postDataJSON())
    })
    const pauseReceiptLost = dropNextResponse('POST', controlPath)
    await control.getByRole('button', { name: '暂停任务', exact: true }).click()
    assert.equal(await pauseReceiptLost, 200)
    await until(
      () => json('GET', '/api/work/tasks/' + receipt.taskId),
      (r) => r.state === 'paused',
      'persisted with Worker offline',
    )
    await page.reload()
    const checkPause = detail.getByRole('button', { name: '核对未完成请求', exact: true })
    await checkPause.waitFor()
    assert.equal(controls.length, 1)
    const [checked] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === 'GET' &&
          new URL(r.url()).pathname === controlPath + '/requests/' + controls[0].requestId,
      ),
      clickAcrossTaskLayouts(page, checkPause),
    ])
    assert.equal(checked.status(), 200)
    const resume = detail.getByRole('button', { name: '继续任务', exact: true })
    await resume.waitFor()
    assert.equal(controls.length, 1)
    assert.deepEqual(
      (
        await ctx.database.pool.query(
          "SELECT request_id AS id, note FROM work_delivery_requests WHERE task_id=$1 AND command='pause'",
          [receipt.taskId],
        )
      ).rows,
      [{ id: controls[0].requestId, note: '原工作台暂停操作。' }],
    )
    await page.reload()
    await resume.waitFor()
    const taskFilters = new URLSearchParams({
      team: left.id,
      employee: one[0].employeeId,
      state: 'paused',
      plan: selected.id,
      q: one[0].title,
    })
    await page.goto(base + '/#tasks?' + taskFilters)
    const taskView = page.locator('[data-task-directory-mode="tasks"]')
    const taskButton = taskView.locator(
      '[data-teloa-entry="' + receipt.taskId + '"] [data-teloa-task-open]',
    )
    await taskButton.click()
    await page.waitForURL(
      (url) => new URLSearchParams(url.hash.split('?')[1]).get('item') === receipt.taskId,
    )
    const chosenTask = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
    for (const [key, value] of taskFilters) assert.equal(chosenTask.get(key), value)
    assert.equal(chosenTask.get('item'), receipt.taskId)
    await detail.getByRole('button', { name: /返回/ }).first().click()
    await taskView.locator('[data-teloa-entry="' + receipt.taskId + '"]').waitFor()
    await page.waitForFunction(
      (id) =>
        globalThis.document.activeElement
          ?.closest('[data-teloa-entry]')
          ?.getAttribute('data-teloa-entry') === id,
      receipt.taskId,
    )
    const taskFilter = taskView.locator('button[aria-haspopup="dialog"]').first()
    await taskFilter.press('Enter')
    await taskView.getByRole('dialog').getByRole('combobox').first().selectOption(right.id)
    const switched = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
    assert.equal(switched.get('team'), right.id)
    for (const field of ['employee', 'plan', 'project', 'item'])
      assert.equal(switched.get(field), null)
    assert.equal(await taskView.locator('[data-teloa-entry="' + receipt.taskId + '"]').count(), 0)
    assert.equal((await json('GET', taskPath + '/' + receipt.taskId + '/runs')).issued, 0)
    assert.equal(
      (await api('GET', '/api/work/tasks/' + receipt.taskId + '/executions', undefined, '')).status,
      401,
    )
    const [readiness] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === root + '/readiness' && response.ok(),
      ),
      page.goto(planUrl),
    ])
    assert.deepEqual(
      (await readiness.json()).resources.find((resource) => resource.id === selected.id)?.missing,
      [],
    )
    const pausePlan = detail.getByRole('button', { name: '暂停后续触发', exact: true })
    await pausePlan.evaluate((button) => {
      button.addEventListener('click', () => (button.dataset.heldClickDelivered = 'true'), {
        once: true,
      })
    })
    await pressMouseOn(page, pausePlan)
    try {
      await json('PUT', enablePath, { enabled: false })
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await enablePlan.waitFor()
      await until(() => enablePlan.isEnabled(), Boolean, 'resume control enabled before release')
    } finally {
      await page.mouse.up()
    }
    await detail.locator('[data-held-click-delivered="true"]').waitFor()
    assert.deepEqual(planChanges, [true], 'a held pause never becomes resume after a refresh')
    assert.equal((await json('GET', '/api/work/plans/' + selected.id)).state, 'paused')
    const other = firstActivity.inputs.find((item) => item.factId !== candidate.factId)
    assert.equal(
      (await api('POST', taskPath, { ...request, requestId: randomUUID(), factId: other.factId }))
        .status,
      409,
    )
    assert.equal((await json('POST', taskPath, request)).taskId, receipt.taskId)
    assert.equal((await json('GET', planPath + '/activity?optional=true')).inputs.length, 1)
    const pageBeforeChange = await json('GET', list)
    const following = await json('GET', list + '&cursor=' + pageBeforeChange.next)
    const moved = following.items[0]
    await json('PUT', '/api/teams/' + moved.teamId + '/resources/' + moved.id + '/enabled', {
      enabled: true,
    })
    const afterChange = await json('GET', list + '&cursor=' + pageBeforeChange.next)
    assert.deepEqual(afterChange.items, [])
    assert.equal(afterChange.total, 2)

    const input = schedulePackage('0 8 * * *')
    const doc = JSON.parse(input.document)
    const daily = doc.resources.pop()
    for (let index = 0; index < 51; index++)
      doc.resources.push({ ...daily, key: 'daily-' + index, title: '刊期 ' + index })
    const editions = await recordTeam(json, '分页计划团队', {
      ...input,
      document: JSON.stringify(doc),
    })
    const scoped = new URLSearchParams({ team: editions.id, state: 'paused' })
    await page.goto(base + '/#plans?' + scoped)
    const entries = directoryView.locator('[data-teloa-entry]')
    const readPage = (url) =>
      url.pathname === '/api/work/plans' && url.searchParams.get('team') === editions.id
    const readMore = (url) => readPage(url) && url.searchParams.has('cursor')
    let attempts = 0
    page.on('request', (r) => {
      if (readMore(new URL(r.url()))) attempts++
    })
    async function interruptNextPage(start) {
      const interrupted = page.waitForRequest((r) => readMore(new URL(r.url())))
      const release = Promise.withResolvers()
      await page.route(
        readMore,
        async (route) => {
          await release.promise
          await route.continue()
        },
        { times: 1 },
      )
      try {
        await start()
        await interrupted
        const refreshed = page.waitForResponse((r) => {
          const url = new URL(r.url())
          return readPage(url) && !url.searchParams.has('cursor') && r.ok()
        })
        await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await refreshed
      } finally {
        release.resolve()
      }
    }
    await interruptNextPage(async () => {
      const button = directoryView.getByRole('button', { name: '再显示 50 项' })
      await pressMouseOn(page, button)
      const reading = Promise.withResolvers(),
        release = Promise.withResolvers()
      await page.route(
        (url) => readPage(url) && !url.searchParams.has('cursor'),
        async (route) => {
          reading.resolve()
          await release.promise
          await route.continue().catch(() => {})
        },
        { times: 1 },
      )
      try {
        await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await reading.promise
        assert.ok(await button.isEnabled())
        await page.mouse.up()
        assert.equal(attempts, 0)
      } finally {
        release.resolve()
      }
    })
    await entries.nth(50).waitFor()
    assert.ok(attempts >= 2)
    const lastId = await entries.nth(50).getAttribute('data-teloa-entry')
    const lastPlan = directoryView.locator('[data-teloa-entry="' + lastId + '"]')
    const secondPage = Promise.withResolvers()
    await page.route(
      readMore,
      async (route) => {
        await secondPage.promise
        await route.continue()
      },
      { times: 1 },
    )
    const refreshing = page.waitForRequest((r) => readMore(new URL(r.url())))
    await clickDuringUpdate(page, lastPlan, async () => {
      const refreshed = page.waitForResponse((r) => readMore(new URL(r.url())) && r.ok())
      try {
        await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await refreshing
        assert.equal(
          await lastPlan.count(),
          1,
          'the selected page stays mounted until all refreshed rows arrive',
        )
      } finally {
        secondPage.resolve()
      }
      await refreshed
      await lastPlan.waitFor()
    })
    await page.waitForURL(
      (url) => new URLSearchParams(url.hash.split('?')[1]).get('item') === lastId,
    )
    await page.reload()
    await detail.getByRole('button', { name: /返回/ }).first().waitFor()
    const beforeRestore = attempts
    await interruptNextPage(() => page.goBack())
    await lastPlan.waitFor()
    await page.waitForFunction(
      (id) => globalThis.document.activeElement?.getAttribute('data-teloa-entry') === id,
      lastId,
    )
    assert.equal(await entries.count(), 51)
    assert.ok(attempts >= beforeRestore + 2)
    assert.deepEqual(pageErrors, [])
  },
)
