import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'Firefox creates a scoped handoff, withdraws a file and reads the returned report at the source record',
  { timeout: 120000 },
  async (t) => {
    const { ctx, json, base, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const a = await recordTeam(json, '网页派出团队'),
      b = await recordTeam(json, '网页接手团队'),
      peers = []
    let browser
    closePeers(async () => {
      await browser?.close()
      for (const peer of peers) await peer.stop()
    })
    for (const team of [a, b]) peers.push((await activateTeamEmployee(json, team, endpoint)).peer)
    const { fact, task, sourceTask, send, grant, root } = await sourceReport(ctx, json, a)
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(12000)
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.goto(base + '/#tasks?' + new URLSearchParams({ item: task.taskId, team: a.id }))
    await page.getByRole('button', { name: '交给另一团队', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('任务名称', { exact: true }).fill('网页交接复核')
    await dialog.getByLabel('工作目标', { exact: true }).fill('核对明确选中的材料')
    await dialog.getByLabel('验收标准', { exact: true }).fill('记录所用版本')
    await dialog.getByLabel('接手员工', { exact: true }).selectOption(b.employees[0].id)
    await dialog.getByLabel('报告版本', { exact: true }).selectOption('1')
    await dialog.getByRole('checkbox', { name: '共享该版报告正文' }).check()
    await dialog.getByRole('checkbox', { name: /high/ }).check()
    await dialog.getByRole('checkbox', { name: /准许交接的材料/ }).check()
    await dialog.getByRole('button', { name: '交给另一团队', exact: true }).click()
    const handoffs = page.getByRole('region', { name: '跨团队交接', exact: true })
    const original = handoffs.getByRole('button', { name: '网页交接复核', exact: true })
    await original.waitFor()
    const listPath = sourceTask + '/handoffs'
    const [h] = (await json('GET', listPath)).items
    const other = await sourceReport(ctx, json, a, '另一任务的合成报告正文。')
    const foreignTitle = '另一任务的交接'
    const foreign = await send(other.sourceTask + '/handoffs', {
      employeeId: b.employees[0].id,
      title: foreignTitle,
      goal: '核对另一任务',
      criteria: '记录版本',
      share: { report: { id: other.submitted.reportId, version: 1, includeBody: true } },
    })
    const foreignDetail = await json('GET', '/api/handoffs/' + foreign.id)
    const unrelated = handoffs.getByRole('button', { name: foreignTitle, exact: true })
    const mismatch = '收到的记录与当前选择不一致'
    const listError = handoffs.getByRole('alert').filter({ hasText: mismatch })
    const allowedReads = new Set()
    await page.exposeFunction('allowHandoffRetry', (scope) => {
      allowedReads.add(scope)
    })
    async function retryRead(button, scope) {
      await button.evaluate((element, scope) => {
        element.addEventListener(
          'click',
          (event) => {
            if (event.isTrusted) void globalThis.allowHandoffRetry(scope)
          },
          { capture: true, once: true },
        )
      }, scope)
      await button.click()
    }
    await page.route(base + listPath, (route) =>
      allowedReads.has('list')
        ? route.continue()
        : route.fulfill({ json: { items: [foreignDetail.handoff] } }),
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await listError.or(unrelated).first().waitFor()
    assert.equal(await unrelated.count(), 0)
    // A focus refresh must not release the fixture before the browser activates Retry.
    await Promise.all([
      page.waitForResponse(base + listPath),
      page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus'))),
    ])
    await listError.waitFor()
    await retryRead(handoffs.getByRole('button', { name: '重试', exact: true }), 'list')
    await original.waitFor()
    await page.unroute(base + listPath)

    const readPath = base + '/api/handoffs/' + h.id
    const wrongBody = dialog.getByText('另一任务的合成报告正文。', { exact: true })
    const detailError = dialog.getByRole('alert').filter({ hasText: mismatch })
    await page.route(readPath, (route) =>
      allowedReads.has('detail')
        ? route.continue()
        : route.fulfill({
            json: { ...foreignDetail, handoff: { ...foreignDetail.handoff, id: h.id } },
          }),
    )
    await original.click()
    await detailError.or(wrongBody).first().waitFor()
    assert.equal(await wrongBody.count(), 0)
    assert.equal(await dialog.getByRole('link', { name: '交接任务', exact: true }).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: '撤回共享', exact: true }).count(), 0)
    await retryRead(dialog.getByRole('button', { name: '重试', exact: true }), 'detail')
    await dialog.getByText('以这个版本作复核。', { exact: true }).waitFor()
    await page.unroute(readPath)
    assert.equal(await dialog.getByText('仅本队可读的合成说明').count(), 0)
    assert.equal(await dialog.getByRole('link', { name: /原团队的其他材料/ }).count(), 0)
    const file = dialog
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name: '准许交接的材料.txt' }) })
    await file.getByRole('button', { name: '撤回共享' }).click()
    await dialog.locator('form textarea').fill('撤回附件读取权限')
    await dialog.locator('form').getByRole('button', { name: '撤回共享' }).click()
    await file.waitFor({ state: 'hidden' })
    await dialog.getByRole('link', { name: '交接任务', exact: true }).click()
    await page.getByRole('heading', { name: '网页交接复核', exact: true }).waitFor()
    await page.getByText('记录所用版本', { exact: true }).waitFor()
    await original.click()
    await dialog.getByText('以这个版本作复核。', { exact: true }).waitFor()
    const target = '/api/teams/' + b.id + '/assignments/' + h.childTask + '/delivery/commands'
    await send(target, { action: 'take-over' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(
      base +
        '/#business?' +
        new URLSearchParams({
          team: a.id,
          employee: a.employees[0].id,
          section: 'data',
          type: fact.recordTypeId,
          record: fact.recordId,
          version: fact.recordVersionId,
          fact: fact.id,
        }),
    )
    await page.locator('[data-record-detail]').waitFor()
    await send(target, {
      action: 'submit',
      expectedVersion: 0,
      report: {
        title: '网页可回查的复核',
        body: '按固定版核对完成。',
        basis: { briefId: h.id },
        evidence: [],
        gaps: [],
      },
    })
    await page.getByRole('button', { name: /网页可回查的复核 · v1/ }).click()
    await dialog.getByText('按固定版核对完成。', { exact: true }).waitFor()
    assert.equal(await dialog.getByLabel('报告版本', { exact: true }).inputValue(), '1')
    await json('DELETE', root + '/employees/' + a.employees[0].id + '/record-grants/' + grant.id)
    await page.getByText('按固定版核对完成。', { exact: true }).waitFor({ state: 'hidden' })
    await page.locator('[data-record-detail]').waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
  },
)
