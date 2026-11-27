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
  'project outputs open the actual task edition or the fixed copy received by this project',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, endpoint, json, api, closePeers } = await protocolFixture(t, {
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

    const browser = await firefox.launch()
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
    const link = (name) => outputs.getByRole('link', { name, exact: true })
    await link('交付安排').press('Enter')
    await page
      .locator('[data-report-version="2"]')
      .getByText('来源项目已修订的安排。', { exact: true })
      .waitFor()
    await page.goBack()
    await link('补充安排').waitFor()
    await page.goto(recipientPage)
    await link('接收方确认').waitFor()
    await link('交付安排').waitFor()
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
        assert.ok(await outputs.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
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
    await link('交付安排').press('Enter')
    await copy.getByText(/结束分享/).waitFor()
    assert.equal(await copy.getByText('已交给接收项目的原定安排。', { exact: true }).count(), 0)
    assert.equal((await json('GET', root(origin))).total, 2)
  },
)
