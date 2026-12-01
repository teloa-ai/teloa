import { openTeamPage } from './team-directory-actions.mjs'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

test(
  'Firefox preserves conflicting project drafts, opens the same project from its team, and reassigns its lead from attention',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, json, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const a = await recordTeam(json, '项目甲组'),
      b = await recordTeam(json, '项目乙组')
    const peers = []
    let browser
    closePeers(async () => {
      await browser?.close()
      for (const p of peers) await p.stop()
    })
    for (const team of [a, b]) peers.push((await activateTeamEmployee(json, team, endpoint)).peer)
    browser = await firefox.launch()
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    const errors = []
    context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByRole('button', { name: '项目', exact: true }).click()
    await page.getByRole('button', { name: '新建项目', exact: true }).first().click()
    const modal = page.getByRole('dialog')
    await modal
      .getByRole('textbox', { name: '项目描述', exact: true })
      .fill('核对项目交付。保留两个团队的边界。')
    await modal.getByRole('textbox', { name: '项目名称', exact: true }).fill('共同审阅')
    await modal.getByRole('checkbox', { name: /项目甲组/ }).check()
    await modal.getByRole('checkbox', { name: /项目乙组/ }).check()
    await modal.getByRole('combobox', { name: '指定项目负责人' }).selectOption(a.employees[0].id)
    await modal.getByRole('button', { name: '新建项目', exact: true }).click()
    await page.getByRole('heading', { name: '共同审阅', exact: true }).waitFor()
    const target = page.url(),
      id = new URLSearchParams(new URL(target).hash.split('?')[1]).get('project')
    const other = await context.newPage()
    other.setDefaultTimeout(12000)
    await openWorkbenchPage(other, target, 'signed-in')
    await Promise.all(
      [page, other].map((p) => p.getByRole('button', { name: '编辑项目', exact: true }).click()),
    )
    const their = other.getByRole('dialog')
    await their.getByRole('textbox', { name: '项目目标', exact: true }).fill('保留的乙方草稿')
    await modal.getByRole('textbox', { name: '项目名称', exact: true }).fill('最新版共同审阅')
    await modal.getByRole('button', { name: '保存', exact: false }).click()
    await page.getByRole('heading', { name: '最新版共同审阅' }).waitFor()
    await their.getByRole('button', { name: '以最新版本继续编辑' }).waitFor()
    assert.equal(
      await their.getByRole('textbox', { name: '项目目标', exact: true }).inputValue(),
      '保留的乙方草稿',
    )
    await their.getByRole('button', { name: '以最新版本继续编辑' }).click()
    assert.equal(
      await their.getByRole('textbox', { name: '项目名称', exact: true }).inputValue(),
      '最新版共同审阅',
    )
    await their.getByRole('button', { name: '保存', exact: false }).click()
    await other.getByText('保留的乙方草稿', { exact: true }).waitFor()
    await json(
      'PUT',
      '/api/teams/' + a.id + '/resources/' + a.employees[0].resourceId + '/enabled',
      { enabled: false },
    )
    await page.getByRole('button', { name: '指定项目负责人', exact: true }).waitFor()
    await page.goto(base + '/#attention')
    const row = page.getByText('最新版共同审阅', { exact: true })
    await row.first().waitFor()
    const link = page.locator('a[href*="' + id + '"]')
    await link.first().click()
    await page.getByRole('button', { name: '指定项目负责人', exact: true }).click()
    await modal.getByRole('combobox', { name: '指定项目负责人' }).selectOption(b.employees[0].id)
    await modal.getByRole('button', { name: '保存', exact: false }).click()
    await modal.waitFor({ state: 'hidden' })
    assert.equal((await json('GET', '/workbench/attention')).pending, 0)
    await openTeamPage(page, b.id, 'staff')
    await page.getByRole('link', { name: '参与的项目' }).click()
    await page.locator('[data-project-card="' + id + '"]').click()
    await page.getByRole('heading', { name: '最新版共同审阅' }).waitFor()
    assert.equal((await json('GET', '/api/projects/' + id)).leaderId, b.employees[0].id)
    await page.getByRole('button', { name: '创建任务', exact: true }).click()
    await modal.getByLabel('任务名称', { exact: true }).fill('直接交办的项目任务')
    await modal.getByLabel('工作目标', { exact: true }).fill('核对本次交付范围')
    await modal.getByLabel('验收标准', { exact: true }).fill('逐项列出核对结果')
    assert.equal(
      await modal.getByRole('combobox', { name: '负责人', exact: true }).inputValue(),
      b.employees[0].id,
    )
    await modal.getByRole('button', { name: '创建任务', exact: true }).click()
    await page.getByRole('link', { name: '直接交办的项目任务' }).click()
    await page.getByRole('heading', { name: '直接交办的项目任务' }).waitFor()
    await page.getByText('逐项列出核对结果', { exact: true }).waitFor()
    await page.getByRole('link', { name: '项目', exact: true }).click()
    await page.getByRole('heading', { name: '最新版共同审阅' }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: '归档项目', exact: true }).click()
    await modal.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal((await json('GET', '/api/projects/' + id)).state, 'planning')
    const duplicate = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: {
        title: '最新版共同审阅',
        goal: '乙组独立归档的交付',
        employeeIds: [b.employees[0].id],
      },
    })
    await page.getByRole('button', { name: '开始项目', exact: true }).click()
    await page.getByRole('button', { name: '返回项目目录', exact: true }).click()
    const directory = page.getByRole('region', { name: '项目', exact: true })
    const state = directory.getByRole('combobox', { name: '按状态' })
    const teamFilter = directory.getByRole('combobox', { name: '按业务' })
    const term = directory.getByRole('searchbox', { name: '项目名称' })
    await teamFilter.selectOption(b.id)
    const first = directory.locator('[data-project-card="' + id + '"]')
    const second = directory.locator('[data-project-card="' + duplicate.id + '"]')
    await term.fill('共同审阅')
    await first.getByText('已完成 0 / 1 项', { exact: true }).waitFor()
    await second.getByText('已完成 0 / 0 项', { exact: true }).waitFor()
    for (const [tag, width, height] of [
      ['desktop', 1360, 900],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      assert.ok(await directory.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.TELOA_TEST_CAPTURE_DIR) {
        await mkdir(process.env.TELOA_TEST_CAPTURE_DIR, { recursive: true })
        await directory.screenshot({
          path: join(process.env.TELOA_TEST_CAPTURE_DIR, 'project-directory-' + tag + '.png'),
          animations: 'disabled',
        })
      }
    }
    await state.selectOption('running')
    await second.waitFor({ state: 'hidden' })
    await first.click()
    await page.getByRole('heading', { name: '最新版共同审阅', exact: true }).waitFor()
    assert.equal(new URLSearchParams(page.url().split('?')[1]).get('project'), id)
    await page.getByRole('button', { name: '返回项目目录', exact: true }).click()
    const teamDirectory = Promise.withResolvers()
    const holdTeams = async (route) => {
      await teamDirectory.promise
      await route.continue()
    }
    await page.route('**/api/teams', holdTeams)
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await first.waitFor()
      assert.equal(await teamFilter.inputValue(), b.id)
    } finally {
      teamDirectory.resolve()
      await page.unrouteAll({ behavior: 'wait' })
    }
    await teamFilter
      .locator('option[value="' + b.id + '"]')
      .filter({ hasText: b.name })
      .waitFor({ state: 'attached' })
    assert.equal(await teamFilter.inputValue(), b.id)
    assert.equal(await term.inputValue(), '共同审阅')
    assert.equal(await state.inputValue(), 'running')
    await state.selectOption('planning')
    await second.click()
    await page.getByText('乙组独立归档的交付', { exact: true }).waitFor()
    await page.getByRole('button', { name: '归档项目', exact: true }).click()
    await modal.getByRole('button', { name: '归档项目', exact: true }).click()
    await directory.getByRole('button', { name: '重置筛选' }).waitFor()
    await state.selectOption('archived')
    await second.click()
    await page.getByRole('button', { name: '恢复项目', exact: true }).click()
    await page.getByRole('button', { name: '开始项目', exact: true }).waitFor()
    assert.equal((await json('GET', '/api/projects/' + duplicate.id)).state, 'planning')
    assert.equal((await json('GET', '/api/projects/' + id)).state, 'running')
    await page.getByRole('button', { name: '返回项目目录', exact: true }).click()
    await directory.getByRole('button', { name: '重置筛选' }).click()
    await first.waitFor()
    await second.waitFor()
    assert.equal(await teamFilter.inputValue(), '')
    assert.equal(await term.inputValue(), '')
    assert.deepEqual(errors, [])
  },
)
