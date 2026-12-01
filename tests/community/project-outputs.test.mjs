import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { openProjectReportTask, reviewReport } from './project-report-fixture.mjs'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'project outputs open the actual task edition or the fixed copy received by this project',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, endpoint, json, api, closePeers, holdSuccessfulResponses } =
      await protocolFixture(t, {
        pairAssistant: false,
      })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '项目工作团队')
    const { peer, employee } = await activateTeamEmployee(json, team, endpoint)
    closePeers(() => peer.stop())
    const project = (title) =>
      json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title, goal: '核对项目成果', employeeIds: [employee.id] },
      })
    const origin = await project('来源项目'),
      recipient = await project('接收项目')
    const detail = (p) => json('GET', '/api/projects/' + p.id)
    const empty = await detail(recipient)
    assert.deepEqual(empty.progress, { completed: 0, total: 0, attention: 0 })
    assert.deepEqual(empty.outputs, { reports: 0, availableCopies: 0, withdrawnCopies: 0 })
    const source = await openProjectReportTask(json, origin, team, '交付安排')
    const first = await source.submit(0, '已交给接收项目的原定安排。')
    const selected = {
      source: { kind: 'report', teamId: team.id, taskId: source.taskId, version: 1 },
      target: { kind: 'project', id: recipient.id },
      fields: [],
      attachments: [],
    }
    const preview = await json('POST', '/api/publications/preview', selected)
    const published = await json('POST', '/api/publications', {
      ...selected,
      digest: preview.digest,
      requestId: randomUUID(),
    })
    await source.command(reviewReport(first, 'return'))
    const second = await source.submit(1, '来源项目已修订的安排。')
    const own = await openProjectReportTask(json, recipient, team, '接收方确认')
    const ownReport = await own.submit(0, '接收方自己的工作。')
    await own.command(reviewReport(ownReport, 'accept'))
    const another = await openProjectReportTask(json, origin, team, '补充安排')
    const more = await another.submit(0, '另一项工作的安排。')
    const cancelled = await openProjectReportTask(json, origin, team, '已取消的交办')
    await json('POST', '/api/teams/' + team.id + '/assignments/' + cancelled.taskId + '/control', {
      requestId: randomUUID(),
      action: 'cancel',
      reason: '交办已撤销',
    })
    const directory = await json('GET', '/api/projects')
    const sourceDetail = await detail(origin),
      targetDetail = await detail(recipient)
    for (const project of [sourceDetail, targetDetail])
      assert.deepEqual(project.progress, directory.items.find((p) => p.id === project.id).progress)
    assert.equal(sourceDetail.progress.total, 2)
    assert.equal(sourceDetail.progress.completed, 0)
    assert.ok(sourceDetail.progress.attention > 0)
    assert.deepEqual(sourceDetail.outputs, { reports: 2, availableCopies: 0, withdrawnCopies: 0 })
    assert.deepEqual(targetDetail.progress, { completed: 1, total: 1, attention: 0 })
    assert.deepEqual(targetDetail.outputs, { reports: 1, availableCopies: 1, withdrawnCopies: 0 })
    const root = (p) => '/api/projects/' + p.id + '/reports'
    const one = await json('GET', root(origin) + '?limit=1')
    assert.equal(one.total, 2)
    const two = await json('GET', root(origin) + '?limit=1&cursor=' + one.next)
    assert.equal(two.next, null)
    assert.deepEqual(
      new Set([...one.items, ...two.items].map((r) => r.id)),
      new Set([second.reportId, more.reportId]),
    )
    assert.deepEqual(
      (await json('GET', root(recipient))).items.map((r) => [r.id, r.status]),
      [[ownReport.reportId, 'accepted']],
    )
    assert.equal((await api('GET', root(recipient) + '?cursor=' + one.next)).status, 409)
    assert.equal((await api('GET', root(origin) + '?cursor=' + first.reportId)).status, 409)
    assert.equal((await api('GET', root(origin) + '?asEmployee=' + employee.id)).status, 403)
    assert.equal((await api('GET', root(origin), undefined, '')).status, 401)
    assert.equal((await api('GET', root({ id: randomUUID() }))).status, 404)

    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 860 } })
    const login = await page.request.post(base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.equal(login.status(), 200)
    const originPage = base + '/#projects?project=' + origin.id
    const recipientPage = base + '/#projects?project=' + recipient.id
    await openWorkbenchPage(page, originPage, 'signed-in')
    const outputs = page.getByRole('region', { name: '工作成果', exact: true })
    const metrics = page.locator('[data-project-metrics]')
    const metric = (label) =>
      metrics
        .locator('div')
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator('dd')
    const count = outputs.locator(':scope > header > span')
    await metrics.getByText('已完成 0 / 2 项', { exact: true }).waitFor()
    assert.equal(await metric('需要你').innerText(), String(sourceDetail.progress.attention))
    const link = (name) => outputs.getByRole('link', { name, exact: true })
    const originalLink = link('交付安排')
    const reportsUrl = base + root(origin)
    const copiesUrl = (project) =>
      '/api/publications?' +
      new URLSearchParams({ kind: 'project', target: project.id, source: 'artifact' })
    const mismatch = outputs
      .getByRole('alert')
      .filter({ hasText: '收到的记录与当前选择不一致，请重试。' })
    for (const [url, response, foreign] of [
      [reportsUrl, await json('GET', root(recipient)), link('接收方确认')],
      [
        base + copiesUrl(origin),
        await json('GET', copiesUrl(recipient)),
        outputs.locator('[data-project-item="' + published.id + '"]'),
      ],
    ]) {
      await page.route(url, (route) => route.fulfill({ json: response }))
      try {
        await page.reload({ waitUntil: 'domcontentloaded' })
        await mismatch.or(foreign).waitFor()
        assert.equal(await foreign.count(), 0, 'another project’s output must stay hidden')
        assert.equal(await count.count(), 0)
      } finally {
        await page.unroute(url)
      }
      await outputs.getByRole('button', { name: '重试', exact: true }).press('Enter')
      await mismatch.waitFor({ state: 'hidden' })
      await count.filter({ hasText: /^2$/ }).waitFor()
      await originalLink.waitFor()
    }
    await originalLink.focus()
    const refreshStarted = Promise.withResolvers()
    const releaseRefresh = Promise.withResolvers()
    await page.route(reportsUrl, async (route) => {
      refreshStarted.resolve()
      await releaseRefresh.promise
      await route.continue()
    })
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await refreshStarted.promise
      assert.equal(
        await page.evaluate(() => globalThis.document.activeElement.dataset.projectItem),
        second.reportId,
      )
      await page.keyboard.press('Enter')
    } finally {
      releaseRefresh.resolve()
      await page.unrouteAll({ behavior: 'wait' })
    }
    await page
      .locator('[data-report-version="2"]')
      .getByText('来源项目已修订的安排。', { exact: true })
      .waitFor()
    await page.goBack()
    await link('补充安排').waitFor()
    await page.goto(recipientPage)
    await link('接收方确认').waitFor()
    await link('交付安排').waitFor()
    await metrics.getByText('已完成 1 / 1 项', { exact: true }).waitFor()
    assert.match(await metric('任务进度').innerText(), /^100%/)
    assert.equal(await metric('工作成果').innerText(), '2')
    await count.filter({ hasText: /^2$/ }).waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [name, width, height] of [
        ['desktop', 1366, 860],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await outputs.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-project-outputs-' + name + '.png'),
          animations: 'disabled',
        })
        await metrics.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-project-summary-' + name + '.png'),
          animations: 'disabled',
        })
        assert.ok(await outputs.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
        assert.ok(await metrics.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
      }
    }
    assert.equal(await link('补充安排').count(), 0)
    await link('交付安排').press('Enter')
    const copy = page.locator('[data-published-copy="' + published.id + '"]')
    await copy.getByText('已交给接收项目的原定安排。', { exact: true }).waitFor()
    assert.equal(await copy.getByText('来源项目已修订的安排。', { exact: true }).count(), 0)
    await json('POST', '/api/publications/' + published.id + '/withdraw', {
      requestId: randomUUID(),
      digest: preview.digest,
      reason: '结束分享',
    })
    await page.goBack()
    await outputs.getByText(/已撤回/).waitFor()
    assert.equal(await metric('工作成果').innerText(), '1')
    assert.equal(await count.innerText(), '2')
    await link('交付安排').press('Enter')
    await copy.getByText(/结束分享/).waitFor()
    assert.equal(await copy.getByText('已交给接收项目的原定安排。', { exact: true }).count(), 0)
    assert.equal((await json('GET', root(origin))).total, 2)

    const revised = { ...selected, source: { ...selected.source, version: 2 } }
    const currentPreview = await json('POST', '/api/publications/preview', revised)
    for (let i = 0; i < 50; i++)
      await json('POST', '/api/publications', {
        ...revised,
        digest: currentPreview.digest,
        requestId: randomUUID(),
      })
    assert.deepEqual((await detail(recipient)).outputs, {
      reports: 1,
      availableCopies: 50,
      withdrawnCopies: 1,
    })
    await page.goto(recipientPage)
    const moreCopies = outputs.getByRole('button', { name: '显示更多' })
    await moreCopies.waitFor()
    assert.equal(await metric('工作成果').innerText(), '51')
    assert.equal(await count.innerText(), '52')
    assert.equal(await outputs.getByText(/已撤回/).count(), 0)
    const copiesPath = copiesUrl(recipient)
    const firstCopies = await json('GET', copiesPath)
    assert.ok(firstCopies.next)
    const heldCopies = holdSuccessfulResponses(
      'GET',
      copiesPath + '&before=' + encodeURIComponent(firstCopies.next),
    )
    try {
      await moreCopies.scrollIntoViewIfNeeded()
      const button = await moreCopies.boundingBox()
      assert.ok(button)
      const press = { x: button.x + button.width / 2, y: button.y + button.height / 2 }
      const reportsPath = root(recipient)
      const original = await json('GET', reportsPath)
      const arriving = Array.from({ length: 8 }, (_, index) => ({
        ...original.items[0],
        id: 'arriving-report-' + index,
        title: '刚读取的项目报告 ' + index,
      }))
      let growReports = false
      const showArrivingReports = (route) =>
        growReports
          ? route.fulfill({
              json: {
                ...original,
                items: [...original.items, ...arriving],
                total: original.total + arriving.length,
              },
            })
          : route.continue()
      await page.route(base + reportsPath, showArrivingReports)
      // Keep the viewport stationary when newly read reports grow the section above the button.
      const scrollStyle = await page.addStyleTag({ content: '* { overflow-anchor: none }' })
      const refreshing = holdSuccessfulResponses('GET', copiesPath)
      try {
        await page.mouse.move(press.x, press.y)
        await page.mouse.down()
        growReports = true
        await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await until(refreshing.count, (n) => n > 0, 'the first page refresh during the press')
        await link('刚读取的项目报告 7').waitFor({ state: 'attached' })
        assert.equal(
          await moreCopies.evaluate(
            (el, { x, y }) => el.contains(el.ownerDocument.elementFromPoint(x, y)),
            press,
          ),
          false,
        )
      } finally {
        try {
          await page.mouse.up()
          await scrollStyle.evaluate((el) => el.remove())
          assert.equal(heldCopies.count(), 0, 'no cursor from the stale first page is read')
        } finally {
          refreshing.release()
          await page.unroute(base + reportsPath, showArrivingReports)
        }
      }
      await until(heldCopies.count, (n) => n > 0, 'the owner requested older copies')
      const requestedCopies = heldCopies.count()
      await Promise.all([
        page.waitForResponse((r) => r.url() === base + copiesPath && r.ok()),
        page.evaluate(() => globalThis.dispatchEvent(new Event('focus'))),
      ])
      await until(
        heldCopies.count,
        (n) => n > requestedCopies,
        'the refreshed list follows through on the requested page',
      )
    } finally {
      heldCopies.release()
    }
    await outputs.getByText(/已撤回/).waitFor()
    assert.equal(await count.innerText(), '52')

    const reportList = base + root(recipient)
    await page.route(reportList, (route) =>
      route.fulfill({ status: 403, json: { error: 'project_reports_unavailable' } }),
    )
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await outputs.getByRole('alert').filter({ hasText: 'project_reports_unavailable' }).waitFor()
    assert.equal(await link('接收方确认').count(), 0)
    assert.equal(await count.count(), 0)
    const recovery = holdSuccessfulResponses('GET', root(recipient))
    let unused
    try {
      await page.unroute(reportList)
      unused = await project('没有任务的项目')
      await until(recovery.count, (n) => n > 0, 'background project report check')
      const pending = recovery.count()
      await outputs.getByRole('button', { name: '重试' }).click()
      await until(recovery.count, (n) => n > pending, 'retry reaches the original project')
      assert.equal(await link('接收方确认').count(), 0)
    } finally {
      recovery.release()
    }
    await link('接收方确认').waitFor()

    await page.goto(base + '/#projects?project=' + unused.id)
    await metrics.getByText('已完成 0 / 0 项', { exact: true }).waitFor()
    assert.match(await metric('任务进度').innerText(), /^—/)
    assert.equal(await metrics.getByRole('progressbar').count(), 0)
  },
)
