import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'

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
    await other.goto(target)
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
    await page.getByRole('button', { name: '员工', exact: true }).click()
    await page.getByRole('combobox', { name: '业务团队', exact: true }).selectOption(b.id)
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
    assert.deepEqual(errors, [])
  },
)
