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
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'the project attention panel opens only its own pending tasks and follows the actual review decisions',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, endpoint, json, api, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '项目工作团队')
    const { employee, peer } = await activateTeamEmployee(json, team, endpoint)
    closePeers(() => peer.stop())
    const createProject = (title) =>
      json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title, goal: '核对项目进展', employeeIds: [employee.id] },
      })
    const project = await createProject('项目审阅'),
      other = await createProject('另一项目')
    async function pending(p, title) {
      const task = await openProjectReportTask(json, p, team, title)
      const report = await task.submit(0, title + '的报告正文。')
      return { id: task.taskId, accept: () => task.command(reviewReport(report, 'accept')) }
    }
    const first = await pending(project, '检查登记日期')
    const second = await pending(project, '核对样本编号')
    await pending(other, '其他项目待验收的工作')
    const root = '/api/work/tasks?project=' + project.id
    const filter = root + '&attention=required'
    const start = await json('GET', filter + '&limit=1')
    assert.equal(start.total, 2)
    const end = await json('GET', filter + '&limit=1&cursor=' + start.next)
    assert.equal(end.next, null)
    assert.deepEqual(new Set([start.items[0].id, end.items[0].id]), new Set([first.id, second.id]))
    assert.equal((await api('GET', root + '&cursor=' + start.next)).status, 400)
    assert.equal((await api('GET', '/api/work/plans?attention=required')).status, 400)
    assert.equal((await api('GET', filter, undefined, '')).status, 401)

    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 860 } })
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    let offline = true
    await page.route(
      (u) => u.pathname === '/api/work/tasks' && u.searchParams.get('attention') === 'required',
      (route) =>
        offline
          ? route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
          : route.continue(),
    )
    const projectPage = base + '/#projects?project=' + project.id
    await openWorkbenchPage(page, projectPage, 'signed-in')
    const panel = page.getByRole('region', { name: '需要你', exact: true })
    const byTitle = (title) => panel.getByRole('link', { name: title, exact: true })
    const retry = panel.getByRole('button', { name: '重试' })
    await retry.waitFor()
    offline = false
    await retry.press('Enter')
    await byTitle('检查登记日期').waitFor()
    await byTitle('核对样本编号').waitFor()
    assert.equal(await panel.getByRole('link').count(), 2)
    assert.equal(await byTitle('其他项目待验收的工作').count(), 0)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [view, width, height] of [
        ['desktop', 1366, 860],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await panel.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-project-attention-' + view + '.png'),
          animations: 'disabled',
        })
        assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      }
    }
    await byTitle('检查登记日期').press('Enter')
    await page.getByRole('heading', { name: '检查登记日期', exact: true }).waitFor()
    const link = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
    assert.equal(link.get('item'), first.id)
    assert.equal(link.get('project'), project.id)
    assert.equal(link.get('team'), team.id)
    await page.goBack()
    await byTitle('核对样本编号').waitFor()
    await first.accept()
    await page
      .locator('[data-project-metrics]')
      .getByText('已完成 1 / 2 项', { exact: true })
      .waitFor()
    await byTitle('检查登记日期').waitFor({ state: 'hidden' })
    await byTitle('核对样本编号').waitFor()
    await second.accept()
    await page
      .locator('[data-project-metrics]')
      .getByText('已完成 2 / 2 项', { exact: true })
      .waitFor()
    await panel.waitFor({ state: 'detached' })
    assert.equal((await json('GET', filter)).total, 0)
    assert.equal((await json('GET', root)).total, 2)
    assert.equal(
      (await json('GET', '/api/work/tasks?attention=required&project=' + other.id)).total,
      1,
    )
  },
)
