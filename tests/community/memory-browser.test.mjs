import { openTeamPage } from './team-directory-actions.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { until } from './compose-project.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'Firefox creates a sourced employee memory, corrects it, opens the fixed basis and removes the open drawer when access is lost',
  { timeout: 90000 },
  async (t) => {
    const { ctx, base, endpoint, json, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const team = await recordTeam(json, '记忆页面团队')
    const member = await activateTeamEmployee(json, team, endpoint),
      actor = member.employee
    const material = await json('POST', '/api/materials', {
      requestId: randomUUID(),
      title: '版本依据',
      body: '已核对的合成来源原文。',
      format: 'text',
      source: { kind: 'authored' },
    })
    const use = '/api/teams/' + team.id + '/materials/' + material.documentId,
      grant = use + '/employees/' + actor.id
    await json('PUT', use + '/use', {
      expectedRevision: 0,
      use: { mode: 'fixed', version: 1, searchable: false },
    })
    await json('PUT', grant, { expectedRevision: 0, access: 'read' })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    let browser
    closePeers(async () => {
      await browser?.close()
      await member.peer.stop()
    })
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(14000)
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await openTeamPage(page, team.id, 'staff')
    await page
      .locator('tr[data-roster-id="' + actor.id + '"]')
      .locator('[data-teloa-entry]')
      .click()
    const panel = page.getByRole('region', { name: '员工记忆', exact: true })
    const add = panel.getByRole('button', { name: '添加记忆' })
    const cancelled = await pressMouseOn(page, add)
    await page.mouse.move(cancelled.right + 20, cancelled.top)
    await page.mouse.up()
    assert.equal(await page.getByRole('dialog', { name: '添加记忆' }).count(), 0)
    const original = await pressMouseOn(page, add)
    await page.setViewportSize({ width: 850, height: 900 })
    await until(
      () => add.boundingBox(),
      (bounds) => bounds && bounds.x + bounds.width < original.left,
      'employee memory entry moved after the workbench sidebar collapsed',
    )
    await page.mouse.up()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('记忆标题', { exact: true }).fill('可核查的经验')
    await page.setViewportSize({ width: 1366, height: 900 })
    await dialog.getByLabel('记忆正文', { exact: true }).fill('上一轮记下的条件。')
    await dialog.getByRole('combobox').first().selectOption('material')
    const picker = dialog.getByRole('combobox', { name: '选择资料' })
    await picker.selectOption(material.documentId)
    const second = await json('POST', '/api/materials/' + material.documentId + '/versions', {
      requestId: randomUUID(),
      expectedVersion: 1,
      title: '版本依据',
      format: 'text',
      body: '本人重新选取的第二版。',
    })
    await json('PUT', use + '/use', {
      expectedRevision: 1,
      use: { mode: 'fixed', version: 2, searchable: false },
    })
    await picker.locator('option').filter({ hasText: /v2/ }).waitFor({ state: 'attached' })
    assert.equal(await picker.inputValue(), '')
    assert.equal(await dialog.getByRole('button', { name: '保存修改' }).isDisabled(), true)
    assert.equal(
      await dialog.getByLabel('记忆正文', { exact: true }).inputValue(),
      '上一轮记下的条件。',
    )
    await picker.selectOption(material.documentId)
    await dialog.getByRole('button', { name: '保存修改' }).click()
    await panel.getByText('上一轮记下的条件。', { exact: true }).waitFor()
    await panel.getByRole('button', { name: '纠正记忆' }).click()
    await dialog.getByLabel('记忆正文', { exact: true }).fill('经核实的修正。')
    const root = '/api/memories/employee/' + actor.id
    const [{ id, evidence }] = (await json('GET', root)).items
    assert.deepEqual(evidence, [
      [{ kind: 'material', documentId: material.documentId, version: 2, digest: second.digest }],
    ])
    await json('POST', root + '/' + id + '/changes', {
      requestId: randomUUID(),
      expectedVersion: 1,
      action: 'correct',
      title: '可核查的经验',
      body: '另一窗口的版本。',
    })
    const rebase = dialog.getByRole('button', { name: '保留草稿，基于这版继续编辑' })
    await rebase.waitFor()
    assert.equal(
      await dialog.getByLabel('记忆正文', { exact: true }).inputValue(),
      '经核实的修正。',
    )
    assert.equal(await dialog.getByRole('button', { name: '保存修改' }).isDisabled(), true)
    await rebase.click()
    await dialog.getByRole('button', { name: '保存修改' }).click()
    await panel.getByText('经核实的修正。', { exact: true }).waitFor()
    const sourceButton = panel.getByRole('button', { name: '查看记忆依据' })
    await pressMouseOn(page, sourceButton)
    const checkingList = Promise.withResolvers()
    const releaseList = Promise.withResolvers()
    await page.route(
      (url) => url.pathname === root,
      async (route) => {
        checkingList.resolve()
        await releaseList.promise
        await route.continue()
      },
      { times: 1 },
    )
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')))
      await checkingList.promise
      await sourceButton.waitFor({ state: 'detached' })
      await page.mouse.up()
      await page.getByRole('dialog', { name: '查看记忆依据' }).waitFor()
      assert.equal(await dialog.getByText('经核实的修正。', { exact: true }).count(), 0)
    } finally {
      releaseList.resolve()
    }
    await dialog.getByRole('button', { name: /资料版本/ }).click()
    await dialog.locator('pre').getByText('本人重新选取的第二版。').waitFor()
    const checkingAccess = Promise.withResolvers()
    const allowRead = Promise.withResolvers()
    await page.route(
      (url) => url.pathname === root,
      async (route) => {
        checkingAccess.resolve()
        await allowRead.promise
        await route.continue()
      },
      { times: 1 },
    )
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')))
      await checkingAccess.promise
      await dialog.locator('pre').waitFor({ state: 'hidden' })
    } finally {
      allowRead.resolve()
    }
    await dialog.locator('pre').getByText('本人重新选取的第二版。').waitFor()
    await json('PUT', grant, { expectedRevision: 1, access: 'none' })
    await dialog.waitFor({ state: 'hidden' })
    await panel.getByText('没有可用记忆', { exact: true }).waitFor()
    assert.equal(await page.getByText('经核实的修正。', { exact: true }).count(), 0)
    assert.equal(await page.getByText('本人重新选取的第二版。', { exact: true }).count(), 0)
    await json('PUT', grant, { expectedRevision: 2, access: 'read' })
    await panel.getByRole('button', { name: '撤回记忆' }).click()
    await dialog.getByRole('button', { name: '撤回记忆' }).click()
    await panel.getByText('没有可用记忆', { exact: true }).waitFor()
    assert.deepEqual((await json('GET', '/api/memories/employee/' + actor.id)).items, [])
  },
)
