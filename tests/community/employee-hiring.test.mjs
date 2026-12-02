import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { firefox } from 'playwright'
import { protocolFixture } from './protocol-fixture.mjs'
import { inventoryPackage, recordTeam } from './business-fixture.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { openWorkbenchPage } from './open-workbench-page.mjs'

test(
  'hire from a team roster, keep the description unsent, review the saved definition and open the resulting paused employee',
  { timeout: 125000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await recordTeam(f.json, '合成档案组', inventoryPackage())
    const b = await recordTeam(f.json, '合成复核组', inventoryPackage())
    const path = (team) => '/api/teams/' + team.id
    const people = async (team) => (await f.json('GET', path(team))).employees
    assert.equal((await people(a)).length, 0)
    assert.equal((await people(b)).length, 0)
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      reducedMotion: 'reduce',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(12000)
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const roster = (team) => f.base + '/#employees?team=' + team.id
    const hire = () => page.getByRole('button', { name: '添加 AI 员工', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '添加 AI 员工', exact: true })
    const sentence = dialog.getByRole('textbox', { name: '创建说明', exact: true })
    const primary = await f.json('POST', '/conversations/assistant', {})
    const main = f.base + '/#conversation=' + primary.id
    await openWorkbenchPage(page, main, 'signed-in')
    const composer = page.locator('[data-composer-input]')
    await composer.fill('保留我原来的输入。')
    const preparation = f.holdSuccessfulResponses('GET', path(a) + '/readiness')
    const description = '请准备一名负责核对合成设备清单的员工。'
    try {
      const [details] = await Promise.all([
        page.waitForResponse((reply) => reply.url() === f.base + path(a) && reply.ok()),
        page.goto(roster(a), { waitUntil: 'commit' }),
      ])
      assert.equal((await details.json()).id, a.id)
      assert.equal(await preparation.received, 200)
      await hire()
      await sentence.fill(description)
      const received = page.waitForResponse(
        (reply) => reply.url() === f.base + path(a) + '/readiness' && reply.ok(),
      )
      preparation.release()
      await received
      assert.equal(await sentence.inputValue(), description)
    } finally {
      preparation.release()
    }
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [width, height, label] of [
        [1366, 900, 'desktop'],
        [390, 844, 'narrow'],
      ]) {
        await page.setViewportSize({ width, height })
        await dialog.getByText('现在没有等你确认的东西。', { exact: true }).waitFor()
        await dialog.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-employee-hire-' + label + '.png'),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    await dialog.getByRole('button', { name: '继续', exact: true }).click()
    await dialog.getByText('完整会话已有草稿，这里的草稿已保留。').waitFor()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await page.goto(roster(b))
    await hire()
    assert.equal(await sentence.inputValue(), '')
    await page.goto(roster(a))
    await hire()
    assert.match(await sentence.inputValue(), /核对合成设备清单/)
    await dialog.getByRole('button', { name: '继续', exact: true }).click()
    await dialog.getByRole('button', { name: '追加到原草稿' }).click()
    await page.waitForURL(main)
    await page.waitForFunction(() =>
      globalThis.document
        .querySelector('[data-composer-input]')
        ?.textContent.includes('teloa.team/v1'),
    )
    assert.match(await composer.innerText(), /保留我原来的输入。/)
    assert.match(await composer.innerText(), /合成档案组/)
    assert.equal(
      (await f.json('GET', '/conversations/' + primary.id + '/messages')).messages.length,
      0,
    )
    await page.goto(roster(a))
    await hire()
    await dialog.getByRole('button', { name: '自己填', exact: true }).click()
    const name = dialog.getByLabel('员工名称', { exact: true })
    const duty = dialog.getByLabel('职责说明', { exact: true })
    await name.fill('设备清点员')
    await duty.fill('核对登记单并提交盘点报告')
    await dialog.getByLabel('负责范围', { exact: true }).fill('合成测试设备')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await hire()
    await dialog.getByRole('button', { name: '自己填', exact: true }).click()
    assert.equal(await name.inputValue(), '设备清点员')
    const requests = []
    await page.route('**/api/resource-drafts', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      requests.push(route.request().postDataJSON().requestId)
      const response = await route.fetch()
      assert.ok(response.ok())
      if (requests.length === 1)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'synthetic_receipt_unavailable' }),
        })
      await route.fulfill({ response })
    })
    const save = dialog.getByRole('button', { name: '保存草稿', exact: true })
    await save.click()
    await dialog.getByRole('alert').filter({ hasText: 'synthetic_receipt_unavailable' }).waitFor()
    assert.equal((await people(a)).length, 0)
    await save.click()
    await page.waitForURL((u) => u.hash.includes('draft=') && u.hash.includes('team=' + a.id))
    assert.equal(requests.length, 2)
    assert.equal(requests[0], requests[1])
    const drafts = (team) =>
      f.json('GET', '/api/resource-drafts?resource=employee-template&team=' + team.id)
    const saved = await drafts(a)
    assert.equal(saved.total, 1)
    assert.equal((await drafts(b)).total, 0)
    assert.equal(
      (
        await f.api(
          'GET',
          '/api/resource-drafts?resource=employee-template&team=' + a.id,
          undefined,
          '',
        )
      ).status,
      401,
    )
    const draft = saved.items[0]
    await page.goto(roster(a))
    await hire()
    await dialog.locator('summary').filter({ hasText: '设备清点员' }).click()
    await dialog.getByRole('link', { name: '编辑草案 · 设备清点员', exact: true }).click()
    await page.waitForURL((u) => u.hash.includes(draft.id))
    await page.getByRole('button', { name: '预览本次采用', exact: true }).click()
    await page
      .getByRole('region', { name: '行业资源预览' })
      .getByText('核对登记单并提交盘点报告', { exact: true })
      .waitFor()
    const confirm = page.getByRole('button', { name: '确认采用', exact: true })
    await page.getByRole('button', { name: '关闭预览', exact: true }).click()
    assert.equal((await people(a)).length, 0)
    await page.getByRole('button', { name: '预览本次采用', exact: true }).click()
    await confirm.click()
    await page.getByRole('link', { name: '打开员工档案 · 设备清点员', exact: true }).click()
    const [person] = await people(a)
    assert.equal(person.name, '设备清点员')
    assert.equal(person.status, 'paused')
    await page.waitForURL((u) => u.hash.includes(person.id) && u.hash.includes('team=' + a.id))
    await page.getByRole('dialog', { name: '设备清点员', exact: true }).waitFor()
    const grants = await f.json('GET', path(a) + '/employees/' + person.id + '/grants')
    assert.equal(grants.grants.length, 0)
    assert.equal((await people(b)).length, 0)
    assert.equal(
      (
        await f.json(
          'GET',
          '/api/resource-drafts?resource=employee-template&phase=history&team=' + a.id,
        )
      ).items[0].id,
      draft.id,
    )
    assert.deepEqual(errors, [])
  },
)

test(
  'the global employee view chooses a formal team and a market employee template opens the confirmed team and employee',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await recordTeam(f.json, '合成市场甲组', inventoryPackage()),
      b = await recordTeam(f.json, '合成市场乙组', inventoryPackage())
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    page.setDefaultTimeout(12000)
    await openWorkbenchPage(page, f.base + '/#teams?view=employees', 'signed-in')
    await page.getByRole('button', { name: '添加 AI 员工', exact: true }).click()
    const drawer = page.getByRole('dialog', { name: '添加 AI 员工', exact: true })
    const picker = drawer.getByRole('combobox')
    assert.equal(await picker.inputValue(), '')
    assert.equal(await drawer.getByLabel('创建说明', { exact: true }).count(), 0)
    await picker.selectOption(b.id)
    await drawer.getByRole('link', { name: '去市场挑', exact: true }).click()
    await page.waitForURL(
      (u) => u.hash.includes('type=employees') && u.hash.includes('hireTeam=' + b.id),
    )
    await page.getByRole('link', { name: /合成市场乙组/ }).waitFor()
    await page
      .getByRole('button', { name: /告警分析员/ })
      .first()
      .click()
    await page.getByRole('tab', { name: '准备团队', exact: true }).click()
    const target = page.getByRole('combobox', { name: /添加到/ })
    await target.waitFor()
    assert.equal(await target.inputValue(), b.id)
    const selected = page.getByRole('checkbox', { name: /告警分析员/ })
    assert.ok(await selected.isChecked())
    const add = page.getByRole('button', { name: '确认添加资源', exact: true })
    const [firstAdoption] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === f.base + '/api/team-preparations' &&
          response.request().method() === 'POST',
      ),
      add.click(),
    ])
    assert.ok(firstAdoption.ok())
    const receipt = page.getByRole('link', { name: '打开员工档案 · 告警分析员', exact: true })
    await receipt.waitFor()
    const team = await f.json('GET', '/api/teams/' + b.id),
      other = await f.json('GET', '/api/teams/' + a.id)
    assert.equal(team.employees.length, 1)
    assert.equal(other.employees.length, 0)
    assert.equal(team.employees[0].status, 'paused')
    const { source, target: adoptionTarget } = firstAdoption.request().postDataJSON()
    const preview = await f.json('POST', '/api/team-preparations/preview', {
      source,
      target: adoptionTarget,
    })
    const repeat = await f.json('POST', '/api/team-preparations', {
      requestId: randomUUID(),
      source,
      target: adoptionTarget,
      digest: preview.digest,
    })
    assert.equal(repeat.teamId, b.id)
    assert.deepEqual(
      repeat.team.employees.map((employee) => employee.id),
      [team.employees[0].id],
    )
    await receipt.click()
    await page.waitForURL((u) => u.hash.includes(team.employees[0].id))
    const missing = randomUUID()
    await page.goto(f.base + '/#market?type=employees&hireTeam=' + missing)
    await page.getByRole('alert').filter({ hasText: '选择团队' }).waitFor()
    assert.ok(
      await page
        .getByRole('button', { name: /告警分析员/ })
        .first()
        .isDisabled(),
    )
  },
)
