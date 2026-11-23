import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { defaultPresentation } from '../../packages/teloa/protocol/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { inventoryPackage, recordTeam, recordSource, publishRecords } from './business-fixture.mjs'
import { until } from './compose-project.mjs'

const item = (team, kind) => team.resources.find((r) => r.resource.kind === kind)
const path = (team, kind) =>
  '/api/teams/' + team.id + '/resources/' + item(team, kind).id + '/presentation'
const boardPath = (team) => '/api/teams/' + team.id + '/dashboards/' + item(team, 'dashboard').id
async function review(f, path, expectedRevision, settings) {
  const { previewDigest } = await f.json('POST', path + '/preview', { expectedRevision, settings })
  return { expectedRevision, settings, previewDigest, requestId: randomUUID() }
}

test(
  'a team reviews its own configuration; another team, records, source versions and grants survive export and import',
  { timeout: 110000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      remote = await protocolFixture(t, { pairAssistant: false })
    const bundled = JSON.parse(inventoryPackage().document)
    bundled.resources.push({
      source: bundled.source,
      version: bundled.version,
      kind: 'employee-template',
      key: 'reader',
      title: '设备经办',
      description: '阅读获准的设备读数',
      dependencies: [],
      definition: { duties: '核对获准的设备读数', scope: '设备记录', needsModel: false },
    })
    const bundle = { kind: 'file', document: JSON.stringify(bundled) },
      a = await recordTeam(f.json, '甲队', bundle),
      b = await recordTeam(f.json, '乙队', bundle)
    const rows = [25, 30, 48].map((v) => ({
      externalId: 'device-' + v,
      fields: { code: 'private-local-' + v, temperature: v },
    }))
    const feed = await recordSource(f.json, a, '甲的采集身份'),
      facts = await publishRecords(f.ctx, f.json, a, feed, rows)
    await publishRecords(f.ctx, f.json, b, await recordSource(f.json, b, '乙的采集身份'), rows)
    const active = path(a, 'business-view'),
      original = defaultPresentation(item(a, 'business-view').resource)
    const edited = {
      ...original,
      filters: [{ field: 'temperature', operator: 'eq', value: 48 }],
      columns: ['temperature'],
    }
    const before = await f.json('GET', boardPath(a))
    assert.equal(before.cards[0].view.knownCount, 2)
    const receipt = await review(f, active, 0, edited)
    assert.equal((await f.json('GET', boardPath(a))).cards[0].view.knownCount, 2)
    assert.equal(
      (await f.api('POST', active + '/preview', { expectedRevision: 0, settings: edited }, ''))
        .status,
      401,
    )
    assert.equal((await f.api('GET', active + '/history?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('PUT', active.replace(a.id, b.id), receipt)).status, 404)
    assert.equal((await f.api('PUT', path(b, 'business-view'), receipt)).status, 409)
    for (const bad of [
      { ...edited, columns: ['private'] },
      { ...edited, filters: [{ field: 'temperature', operator: 'eq', value: '48' }] },
      { ...edited, filters: [{ field: 'temperature', operator: 'exists', value: 'yes' }] },
    ])
      assert.equal(
        (await f.api('POST', active + '/preview', { expectedRevision: 0, settings: bad })).status,
        422,
      )
    assert.deepEqual(
      await Promise.all([f.json('PUT', active, receipt), f.json('PUT', active, receipt)]),
      [{ revision: 1 }, { revision: 1 }],
    )
    assert.equal((await f.api('PUT', active, { ...receipt, settings: original })).status, 409)
    assert.equal((await f.api('PUT', active, { ...receipt, requestId: randomUUID() })).status, 409)
    const scoped = (await f.json('GET', boardPath(a))).cards[0].view
    assert.deepEqual(
      scoped.rows.map((r) => r.fields),
      [{ temperature: 48 }],
    )
    assert.equal((await f.json('GET', boardPath(b))).cards[0].view.knownCount, 2)
    const field = path(a, 'record-type'),
      fieldSource = defaultPresentation(item(a, 'record-type').resource)
    assert.equal(
      (
        await f.api('POST', field + '/preview', {
          expectedRevision: 0,
          settings: { ...fieldSource, fields: fieldSource.fields.slice(1) },
        })
      ).status,
      422,
    )
    const fields = {
      ...fieldSource,
      fields: [
        { key: 'code', title: '本队设备号' },
        { key: 'temperature', title: '本队温度' },
      ],
    }
    await f.json('PUT', field, await review(f, field, 0, fields))
    const board = path(a, 'dashboard'),
      cards = {
        kind: 'dashboard',
        cards: [{ title: '本队高温清单', view: 'warm', display: 'table' }],
      }
    assert.equal(
      (
        await f.api('POST', board + '/preview', {
          expectedRevision: 0,
          settings: { ...cards, cards: [{ ...cards.cards[0], view: 'unbound' }] },
        })
      ).status,
      422,
    )
    await f.json('PUT', board, await review(f, board, 0, cards))
    const member = a.employees[0].id,
      viewAsMember = boardPath(a) + '?asEmployee=' + member
    assert.equal((await f.json('GET', viewAsMember)).cards[0].view.knownCount, 0)
    const grants = (team) =>
      '/api/teams/' + team.id + '/employees/' + team.employees[0].id + '/record-grants'
    await f.json('POST', grants(a), {
      recordTypeId: item(a, 'record-type').id,
      sourceId: feed.id,
      evidence: false,
    })
    assert.equal((await f.json('GET', viewAsMember)).cards[0].view.knownCount, 1)
    const result = (await f.json('GET', boardPath(a))).cards[0]
    assert.equal(result.title, '本队高温清单')
    assert.equal(result.view.columnTitles.temperature, '本队温度')
    const drill = (view, employee) =>
      '/api/teams/' +
      a.id +
      '/views/' +
      view.viewId +
      '?through=' +
      view.through +
      '&viewRevision=' +
      view.viewRevision +
      '&typeRevision=' +
      view.typeRevision +
      (employee ? '&asEmployee=' + employee : '')
    const old = await f.json('GET', drill(before.cards[0].view))
    assert.equal(old.knownCount, 2)
    assert.equal(old.columnTitles.temperature, '温度')
    assert.deepEqual(
      old.rows.map((r) => r.fields.temperature).sort((x, y) => x - y),
      [25, 30],
    )
    assert.equal((await f.api('GET', drill({ ...result.view, viewRevision: 9999 }))).status, 404)
    const originalGrant = (await f.json('GET', grants(a))).grants[0]
    await f.json('DELETE', grants(a) + '/' + originalGrant.id)
    assert.equal((await f.json('GET', drill(before.cards[0].view, member))).knownCount, 0)
    const grant = await f.json('POST', grants(a), {
      recordTypeId: item(a, 'record-type').id,
      sourceId: feed.id,
      evidence: false,
    })
    assert.equal(result.view.rows[0].recordVersionId, facts[2].recordVersionId)
    const current = await f.json('GET', '/api/teams/' + a.id)
    assert.equal(item(current, 'record-type').digest, item(a, 'record-type').digest)
    assert.deepEqual(item(current, 'record-type').resource, item(a, 'record-type').resource)
    const options = {
        title: '可分享设备设置',
        description: '合成团队',
        version: '1.0.0',
        materials: [],
      },
      exp = '/api/teams/' + a.id + '/exports'
    const preview = await f.json('POST', exp + '/preview', options)
    assert.equal(preview.presentations.length, 3)
    const download = await f.api('POST', exp + '/download', { ...options, digest: preview.digest })
    assert.equal(download.status, 200)
    const document = await download.text(),
      source = { kind: 'file', document }
    for (const privateText of [
      a.id,
      b.id,
      feed.id,
      grant.id,
      member,
      'private-local',
      '甲的采集身份',
    ])
      assert.ok(!document.includes(privateText))
    const pristine = await recordTeam(remote.json, '原版', bundle)
    const imported = await recordTeam(remote.json, '接收甲配置', source)
    assert.equal(item(imported, 'business-view').settingsRevision, 1)
    assert.equal(item(pristine, 'business-view').settings, null)
    const received = (await remote.json('GET', boardPath(imported))).cards[0]
    assert.deepEqual((await remote.json('GET', grants(imported))).grants, [])
    assert.equal(received.view.columnTitles.temperature, '本队温度')
    assert.equal(received.view.knownCount, 0)
    assert.equal(received.view.coverage.state, 'unconfigured')
    assert.deepEqual(item(imported, 'business-view').settings, edited)
    const v = item(pristine, 'business-view').resource
    const target = {
      mode: 'add-resources',
      teamId: pristine.id,
      selected: [{ kind: v.kind, source: v.source, key: v.key, version: v.version }],
    }
    const clash = await remote.json('POST', '/api/team-preparations/preview', { source, target })
    assert.ok(clash.conflicts.some((x) => x.key === v.key))
    assert.equal(
      (
        await remote.api('POST', '/api/team-preparations', {
          source,
          target,
          requestId: randomUUID(),
          digest: clash.digest,
        })
      ).status,
      409,
    )
    await f.json('PUT', active, await review(f, active, 1, null))
    assert.equal((await f.json('GET', boardPath(a))).cards[0].view.knownCount, 2)
    assert.equal(
      (await f.api('POST', exp + '/download', { ...options, digest: preview.digest })).status,
      409,
    )
    const history = await f.json('GET', active + '/history')
    assert.deepEqual(
      history.editions.map((e) => e.revision),
      [2, 1, 0],
    )
    assert.deepEqual(history.editions[1].settings, edited)
    assert.equal((await f.json('PUT', active, receipt)).revision, 1)
    const editedFile = JSON.parse(document)
    editedFile.presentations.push(editedFile.presentations[0])
    assert.equal(
      (
        await remote.api('POST', '/api/team-preparations/preview', {
          source: { kind: 'file', document: JSON.stringify(editedFile) },
          target: { mode: 'new-team', name: '无效定义' },
        })
      ).status,
      422,
    )
  },
)

test(
  'Firefox preserves a scoped edit across review, reconnect and conflict; the dashboard changes only after confirmation',
  { timeout: 130000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await recordTeam(f.json, '设备显示甲', inventoryPackage())
    await publishRecords(
      f.ctx,
      f.json,
      a,
      await recordSource(f.json, a, '浏览器采集'),
      [25, 30, 48].map((v) => ({
        externalId: 'display-' + v,
        fields: { code: '设备' + v, temperature: v },
      })),
    )
    const browser = await firefox.launch()
    f.closePeers(() => browser.close())
    const session = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1320, height: 860 },
    })
    assert.equal(
      (
        await session.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await session.newPage()
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(
      f.base + '/#business?team=' + a.id + '&section=dashboards&board=' + item(a, 'dashboard').id,
    )
    const open = page.getByRole('button', { name: '团队显示设置', exact: true }),
      sheet = page.getByRole('dialog', { name: '团队显示设置 · 设备显示甲' })
    await open.click()
    await sheet.getByRole('button', { name: '设备看板', exact: true }).click()
    await sheet.getByLabel('页面名称', { exact: true }).fill('待确认的卡片')
    await sheet.getByRole('button', { name: '核对本次修改' }).click()
    await sheet.getByText('待确认的卡片 · 选定温度的设备 · 数量', { exact: true }).waitFor()
    assert.equal((await f.json('GET', boardPath(a))).cards[0].title, '匹配设备')
    await sheet.getByRole('button', { name: '关闭预览' }).click()
    const board = path(a, 'dashboard'),
      remote = {
        kind: 'dashboard',
        cards: [{ title: '他页先保存', view: 'warm', display: 'list' }],
      }
    await f.json('PUT', board, await review(f, board, 0, remote))
    await sheet.getByRole('button', { name: '已核对新版，继续编辑' }).waitFor()
    await sheet.getByText('当前设置', { exact: true }).click()
    await sheet.getByText('他页先保存 · 选定温度的设备 · 列表', { exact: true }).waitFor()
    assert.equal(await sheet.getByLabel('页面名称', { exact: true }).inputValue(), '待确认的卡片')
    await sheet.getByRole('button', { name: '已核对新版，继续编辑' }).click()
    await sheet.getByLabel('展示方式').selectOption('table')
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    await open.click()
    await sheet.getByRole('button', { name: '设备看板', exact: true }).click()
    assert.equal(await sheet.getByLabel('页面名称', { exact: true }).inputValue(), '待确认的卡片')
    await sheet.getByRole('button', { name: '核对本次修改' }).click()
    if (process.env.TELOA_UI_EVIDENCE)
      await page.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-team-presentation.png'),
      })
    await page.route(
      '**' + board,
      async (route) => {
        assert.ok((await route.fetch()).ok())
        await route.abort()
      },
      { times: 1 },
    )
    await sheet.getByRole('button', { name: '确认应用到本团队' }).click()
    await sheet.getByText('已保存。', { exact: true }).waitFor()
    assert.deepEqual(
      (await f.json('GET', board + '/history')).editions.map((e) => e.revision),
      [2, 1, 0],
    )
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('heading', { name: '待确认的卡片', exact: true }).waitFor()
    await page.locator('[data-widget] button').first().click()
    await page.waitForURL(
      (u) => u.hash.includes('viewRevision=0') && u.hash.includes('typeRevision=0'),
    )
    const earlierLink = page.url()
    await page.setViewportSize({ width: 390, height: 844 })
    await open.click()
    await sheet.getByRole('button', { name: '选定温度的设备', exact: true }).click()
    await sheet.getByLabel('匹配方式').selectOption('eq')
    await sheet.getByLabel('比较值', { exact: true }).fill('48')
    await sheet.getByRole('button', { name: '核对本次修改' }).click()
    await sheet.getByText('温度 · 等于 · 48', { exact: true }).waitFor()
    if (process.env.TELOA_UI_EVIDENCE)
      await page.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-team-presentation-mobile.png'),
      })
    await sheet.getByRole('button', { name: '确认应用到本团队' }).click()
    await sheet.getByText('已保存。', { exact: true }).waitFor()
    await until(
      () => f.json('GET', path(a, 'business-view') + '/history'),
      (h) => h.editions[0].settings?.filters[0].value === 48,
      'current scoped filter',
    )
    await sheet.getByRole('button', { name: '关闭', exact: true }).click()
    await page.goto(earlierLink)
    const ledger = page.getByRole('region', { name: '选定温度的设备', exact: true })
    await ledger.getByText('设备25', { exact: true }).waitFor()
    await ledger.getByText('设备30', { exact: true }).waitFor()
    assert.equal(await ledger.getByText('设备48', { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
  },
)
