import { openTeamPage } from './team-directory-actions.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { inventoryPackage, recordTeam, recordSource, publishRecords } from './business-fixture.mjs'

test(
  'two package-defined dashboards drill into the counted versions under the current grant in Firefox',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, json, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '合成运营团队'),
      inventory = await recordTeam(json, '设备验收团队', inventoryPackage())
    const [a, b] = await Promise.all([
      recordSource(json, team, '甲来源'),
      recordSource(json, team, '乙来源'),
    ])
    const [facts] = await Promise.all([
      publishRecords(ctx, json, team, a, [
        { externalId: '123', fields: { title: '合成记录甲', severity: 'high', status: 'open' } },
      ]),
      publishRecords(ctx, json, team, b, [
        { externalId: '123', fields: { title: '合成记录乙', severity: 'high', status: 'open' } },
      ]),
    ])
    const first = facts[0]
    const prefix = '/api/teams/' + team.id,
      grantPath = prefix + '/employees/' + team.employees[0].id + '/record-grants'
    const snippet = 'Immutable synthetic excerpt.'
    await json(
      'POST',
      prefix + '/records/' + first.recordId + '/versions/' + first.recordVersionId + '/evidence',
      {
        requestId: randomUUID(),
        title: '取证片段',
        digest: sha256(snippet),
        content: { kind: 'excerpt', text: snippet },
      },
    )
    let reads = 0
    const server = createServer((req, res) => {
      reads++
      assert.equal(req.method, 'GET')
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          format: 'teloa.changes/v1',
          batchKey: 'devices-1',
          nextCursor: 'after-three',
          hasMore: false,
          coverage: { from: '2026-01-01T00:00:00Z', to: '2026-01-31T00:00:00Z' },
          gaps: [],
          items: [25, 30, 48].map((temp, i) => ({
            eventKey: 'first',
            revision: '1',
            order: '1',
            record: {
              id: String(i + 100),
              temp,
              tag: '设备-' + temp,
              when: '2026-01-15T10:00:00Z',
              withdrawn: false,
            },
          })),
        }),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    })
    const secret = { mode: 'none' },
      name = '设备历史只读'
    const address = await json('POST', '/api/accounts', {
      teamId: inventory.id,
      kind: 'connection',
      name,
      settings: { url: 'http://127.0.0.1:' + server.address().port + '/history', secret },
    })
    const reader = await json('POST', '/api/accounts', {
      teamId: inventory.id,
      kind: 'collector',
      name,
      settings: { principal: 'reader', readOnly: true, secret },
    })
    const browser = await firefox.launch()
    closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 900 } })
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await openTeamPage(page, team.id, 'staff')
    await page
      .locator('[data-roster-id]')
      .getByRole('button', { name: /^告警分析员(?:\s|$)/ })
      .click()
    await page.getByLabel('来源范围').selectOption(a.id)
    await page.getByLabel('允许读取证据').check()
    await page.getByRole('button', { name: '保存记录授权' }).click()
    await page.getByRole('button', { name: '撤销记录授权' }).waitFor()
    const [grant] = (await json('GET', grantPath)).grants
    await openTeamPage(page, team.id, 'business')
    await page.locator('[data-business-workspace]').waitFor()
    await page.locator('[data-dashboard-card]').click()
    const card = page.locator('[data-widget]').first()
    await card.getByText('2', { exact: true }).waitFor()
    await card.getByRole('button', { name: '查看对象' }).click()
    await page.locator('[data-business-ledger]').waitFor()
    assert.equal(await page.locator('tr[data-record]').count(), 2)
    const releaseActions = Promise.withResolvers()
    const actions = (url) => url.pathname.endsWith('/assignment-actions')
    await page.route(actions, async (route) => {
      await releaseActions.promise
      await route.continue()
    })
    await page
      .getByRole('row')
      .filter({ hasText: '合成记录甲' })
      .getByRole('button', { name: '123' })
      .click()
    const editor = page.locator('summary').filter({ hasText: '保存证据片段' })
    await editor.hover()
    await page.mouse.down()
    const loadedActions = page.waitForResponse((res) => actions(new URL(res.url())) && res.ok())
    releaseActions.resolve()
    await loadedActions
    await page
      .locator('[data-record-detail] [role=status]')
      .filter({ hasText: '正在读取' })
      .first()
      .waitFor({ state: 'hidden' })
    await page.mouse.up()
    await page.getByLabel('证据名称').fill('人工核对')
    await page.getByLabel('证据正文').fill('已核对来源版本。')
    await page.getByRole('button', { name: '固定到本版' }).click()
    await page.getByRole('link', { name: '人工核对' }).waitFor()
    await page.getByRole('button', { name: '返回业务' }).click()
    await page.getByLabel('查看范围').selectOption(team.employees[0].id)
    await page.waitForFunction(
      () => globalThis.document.querySelectorAll('tr[data-record]').length === 1,
    )
    await page
      .getByRole('row')
      .filter({ hasText: '合成记录甲' })
      .getByRole('button', { name: '123' })
      .click()
    await page.getByRole('heading', { name: '合成记录甲' }).waitFor()
    const reference = page.url(),
      download = page.getByRole('link', { name: '取证片段' })
    await download.waitFor()
    const pinnedUrl = new URL(await download.getAttribute('href'), base).href
    assert.equal(await (await page.request.get(pinnedUrl)).text(), snippet)
    await page.reload()
    await page.getByRole('heading', { name: '合成记录甲' }).waitFor()
    assert.equal(page.url(), reference)
    await page.getByRole('button', { name: '返回业务' }).click()
    await page.getByRole('row').filter({ hasText: '合成记录甲' }).waitFor()
    await json('DELETE', grantPath + '/' + grant.id)
    await page.reload()
    await page.locator('[data-business-ledger]').waitFor()
    assert.equal(await page.locator('tr[data-record]').count(), 0)
    assert.equal((await page.request.get(pinnedUrl)).status(), 404)
    await page.getByLabel('业务团队', { exact: true }).selectOption(inventory.id)
    await page.locator('[data-dashboard-card]').click()
    await card.locator('[data-coverage="unconfigured"]').waitFor()
    assert.equal(await card.locator('[data-view-count]').textContent(), '—')
    await page.getByRole('button', { name: '数据来源概览', exact: true }).click()
    await page.locator('summary').filter({ hasText: '去连接这个来源' }).click()
    await page.getByLabel('来源实例名称').fill('设备历史')
    await page.getByLabel('应用连接', { exact: true }).selectOption(address.id)
    await page.getByLabel('只读采集身份').selectOption(reader.id)
    await page.getByRole('button', { name: '添加来源' }).click()
    const origin = page.getByRole('region', { name: '设备历史', exact: true })
    await origin.getByRole('button').first().click()
    await origin.getByText('after-three', { exact: true }).waitFor()
    assert.equal(reads, 1)
    await page.getByRole('button', { name: '看板', exact: true }).click()
    await page.locator('[data-dashboard-card]').click()
    await card.getByText('2', { exact: true }).waitFor()
    await card.getByRole('button', { name: '查看对象' }).click()
    await page.getByRole('columnheader', { name: '温度' }).waitFor()
    assert.deepEqual(
      (await page.locator('tr[data-record] td:last-child').allTextContents()).sort(),
      ['25', '30'],
    )
    assert.equal(await page.getByRole('columnheader', { name: '严重程度' }).count(), 0)
    await page.getByRole('button', { name: '业务数据', exact: true }).click()
    await page.locator('[data-record-type]').click()
    await page.getByRole('row').filter({ hasText: '设备-48' }).waitFor()
    assert.equal(await page.locator('tr[data-record]').count(), 3)
    assert.deepEqual(errors, [])
  },
)
