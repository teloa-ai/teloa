import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { firefox } from 'playwright'
import { defaultPresentation } from '../../packages/teloa/protocol/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import {
  activateTeamEmployee,
  inventoryPackage,
  recordTeam,
  recordSource,
  publishRecords,
} from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

function localPackage() {
  const input = JSON.parse(inventoryPackage().document)
  input.key = 'manual-inventory'
  input.resources = input.resources.filter(
    (r) => r.kind !== 'application' && r.kind !== 'data-source',
  )
  input.source = 'manual-inventory-fixture'
  for (const resource of input.resources) {
    resource.source = input.source
    for (const dep of resource.dependencies) dep.resource.source = input.source
  }
  const type = input.resources.find((item) => item.kind === 'record-type')
  type.definition.fields.push(
    { key: 'read', title: '已读', type: 'boolean', required: false },
    { key: 'visits', title: '现场标记', type: 'list', required: false },
    { key: 'captured', title: '记录时间', type: 'datetime', required: false },
  )
  return { kind: 'file', document: JSON.stringify(input) }
}

test('direct records retain the local author, one version per change and the same dashboard scope without a data source', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(f.json, '本地盘点甲', localPackage())
  const other = await recordTeam(f.json, '本地盘点乙', localPackage())
  const adopted = (team, kind) => team.resources.find((item) => item.resource.kind === kind)
  const type = adopted(team, 'record-type')
  const base = '/api/teams/' + team.id
  const entry = base + '/record-types/' + type.id + '/local-records'
  const command = {
    requestId: randomUUID(),
    definitionVersionId: type.versionId,
    target: { kind: 'create' },
    fields: { temperature: 25, code: '样本一' },
  }
  const first = await f.json('POST', entry, command)
  assert.equal(first.version, 1)
  const session = await f.json('GET', '/api/session')
  assert.deepEqual(await f.json('POST', entry, command), first)
  assert.equal(
    (await f.api('POST', entry, { ...command, fields: { ...command.fields, temperature: 30 } }))
      .status,
    409,
  )
  assert.equal(
    (
      await f.api('POST', entry, {
        ...command,
        requestId: randomUUID(),
        fields: { temperature: 'invalid' },
      })
    ).status,
    422,
  )
  assert.equal((await f.api('POST', entry + '?asEmployee=' + randomUUID(), command)).status, 403)
  assert.equal((await f.api('POST', entry, command, '')).status, 401)
  const dashboard = base + '/dashboards/' + adopted(team, 'dashboard').id
  const view = base + '/views/' + adopted(team, 'business-view').id
  const firstView = await f.json('GET', view)
  assert.equal(firstView.count, 1)
  assert.equal(firstView.coverage.state, 'local')
  assert.deepEqual(firstView.coverage.sources, [])
  assert.equal((await f.json('GET', dashboard)).cards[0].view.count, 1)
  assert.equal(
    (await f.json('GET', '/api/teams/' + other.id + '/views/' + adopted(other, 'business-view').id))
      .count,
    0,
  )
  assert.equal(
    (await f.api('GET', '/api/teams/' + other.id + '/records/' + first.recordId)).status,
    404,
  )
  const detailPath = base + '/records/' + first.recordId
  const detail = (await f.json('GET', detailPath)).current
  assert.equal(detail.recordVersionId, first.recordVersionId)
  const firstPage = detailPath + '/versions/' + first.recordVersionId
  assert.deepEqual(await f.json('GET', firstPage + '?includeCurrent=yes'), {
    fact: detail,
    isCurrent: true,
  })
  assert.equal(detail.externalId, null)
  assert.equal(detail.sourceRevision, null)
  assert.equal(detail.sourceId, null)
  assert.equal(detail.ruleId, null)
  assert.equal(detail.sourceVersionId, null)
  assert.deepEqual(detail.author, { kind: 'owner', id: session.userId })
  const revise = {
    ...command,
    requestId: randomUUID(),
    fields: { ...command.fields, temperature: 48 },
    target: { kind: 'revise', recordId: first.recordId, expectedVersionId: first.recordVersionId },
  }
  const attempts = await Promise.all(
    [48, 77].map((temperature) =>
      f.api('POST', entry, {
        ...revise,
        requestId: temperature === 48 ? revise.requestId : randomUUID(),
        fields: { ...revise.fields, temperature },
      }),
    ),
  )
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409])
  const second = await attempts.find((r) => r.ok).json()
  assert.equal(second.version, 2)
  assert.equal((await f.json('GET', view)).count, 0)
  assert.equal((await f.json('GET', view + '?through=' + firstView.through)).count, 1)
  assert.deepEqual(
    (await f.json('GET', detailPath + '/versions/' + first.recordVersionId)).fields,
    command.fields,
  )
  const history = await f.json('GET', detailPath)
  assert.equal(history.history.length, 2)
  assert.deepEqual(await f.json('GET', firstPage), detail)
  assert.deepEqual(await f.json('GET', firstPage + '?includeCurrent=yes'), {
    fact: detail,
    isCurrent: false,
  })
  const currentPage = detailPath + '/versions/' + second.recordVersionId
  assert.deepEqual(await f.json('GET', currentPage + '?includeCurrent=yes'), {
    fact: history.current,
    isCurrent: true,
  })
  const noChange = await f.json('POST', entry, {
    ...revise,
    requestId: randomUUID(),
    target: { ...revise.target, expectedVersionId: second.recordVersionId },
    fields: history.current.fields,
  })
  assert.deepEqual(noChange, second)
  assert.equal((await f.json('GET', detailPath)).history.length, 2)
  assert.deepEqual((await f.json('GET', base + '/sources')).sources, [])
  const feedTeam = await recordTeam(f.json, '有设备来源', inventoryPackage())
  const src = await recordSource(f.json, feedTeam, '设备清单')
  const [observed] = await publishRecords(f.ctx, f.json, feedTeam, src, [
    { externalId: 'asset-1', fields: command.fields },
  ])
  const feedType = adopted(feedTeam, 'record-type')
  const response = await f.api(
    'POST',
    '/api/teams/' + feedTeam.id + '/record-types/' + feedType.id + '/local-records',
    {
      ...revise,
      definitionVersionId: feedType.versionId,
      target: {
        kind: 'revise',
        recordId: observed.recordId,
        expectedVersionId: observed.recordVersionId,
      },
    },
  )
  assert.equal(response.status, 409)
  assert.equal(
    (await f.json('GET', '/api/teams/' + feedTeam.id + '/records/' + observed.recordId)).history
      .length,
    1,
  )
})

test(
  'Firefox recovers the original local record write and compares a conflicting draft before saving a new version',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const team = await recordTeam(f.json, '人工资产小组', localPackage())
    const type = team.resources.find((r) => r.resource.kind === 'record-type')
    const presentation = '/api/teams/' + team.id + '/resources/' + type.id + '/presentation'
    const settings = defaultPresentation(type.resource)
    settings.fields.find((field) => field.key === 'code').title = '本团队设备号'
    const review = { expectedRevision: 0, settings }
    const { previewDigest } = await f.json('POST', presentation + '/preview', review)
    await f.json('PUT', presentation, { ...review, previewDigest, requestId: randomUUID() })
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const ctx = await browser.newContext({
      locale: 'zh-CN',
      timezoneId: 'America/New_York',
      viewport: { width: 1280, height: 880 },
    })
    assert.equal(
      (
        await ctx.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await ctx.newPage(),
      second = await ctx.newPage()
    const route = f.base + '/#business?' + new URLSearchParams({ team: team.id, section: 'data' })
    const failures = []
    for (const p of [page, second]) p.on('pageerror', (e) => failures.push(e.message))
    await page.goto(route)
    await page.locator('[data-record-type="' + type.id + '"]').click()
    const clicked = (item, label) => item.getByRole('button', { name: label, exact: true }).click()
    await clicked(page, '新增记录')
    const form = page.getByRole('form', { name: '新增记录' })
    await form.getByLabel('本团队设备号').fill('现场设备')
    await form.getByLabel('温度').fill('25')
    await form.getByLabel('已读').selectOption('false')
    await form.getByLabel('记录时间').fill('2026-01-25T10:15:30.639')
    const tags = form.getByRole('group', { name: '现场标记' })
    const add = tags.getByRole('button').last()
    await add.click()
    await tags.getByRole('textbox').nth(0).fill('甲,乙')
    await add.click()
    await tags.getByRole('textbox').nth(1).fill('一行\n另一行')
    const writes = []
    await page.route('**/record-types/' + type.id + '/local-records', async (route) => {
      const payload = route.request().postDataJSON()
      writes.push(payload)
      const accepted = await route.fetch()
      if (writes.length === 1) {
        assert.equal(accepted.status(), 200)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'receipt_unavailable' }),
        })
      }
      return route.fulfill({ response: accepted })
    })
    await clicked(form, '保存记录')
    await form.getByRole('button', { name: '重试原操作' }).waitFor()
    await page.reload()
    await clicked(page.getByRole('form', { name: '新增记录' }), '重试原操作')
    await page
      .locator('[data-record-detail]')
      .getByText('本地录入', { exact: false })
      .first()
      .waitFor()
    assert.deepEqual(writes[0], writes[1])
    const original = page.url()
    await second.goto(original)
    const root = '/api/teams/' + team.id
    const id = await page.locator('[data-record-detail]').getAttribute('data-record-detail')
    const recordPath = root + '/records/' + id
    await clicked(second, '编辑记录')
    const competing = second.getByRole('form', { name: '编辑记录' })
    assert.equal(await competing.getByLabel('本团队设备号').inputValue(), '现场设备')
    await competing.getByLabel('温度').fill('48')
    await clicked(page, '编辑记录')
    const earlier = page.getByRole('form', { name: '编辑记录' })
    await earlier.getByLabel('温度').fill('30')
    await clicked(earlier, '保存记录')
    await page.waitForURL((url) => url.href !== original && url.hash.includes('record=' + id))
    await clicked(competing, '保存记录')
    await competing
      .getByRole('alert')
      .getByText(/记录已被更新/)
      .waitFor()
    assert.equal(await competing.getByLabel('温度').inputValue(), '48')
    await clicked(competing, '重读最新内容')
    await competing.getByRole('heading', { name: /第 2 版/ }).waitFor()
    await competing.getByText('30', { exact: true }).waitFor()
    await clicked(competing, '保留我的内容，以新版本继续编辑')
    await clicked(competing, '保存记录')
    await second.waitForURL((url) => url.href !== original && url.hash.includes('record=' + id))
    const history = await f.json('GET', recordPath)
    assert.deepEqual(
      history.history.map((row) => row.fields.temperature),
      [48, 30, 25],
    )
    assert.equal(history.current.recordId, id)
    for (const fact of history.history) {
      assert.equal(fact.fields.read, false)
      assert.equal(fact.fields.captured, '2026-01-25T15:15:30.639Z')
      assert.deepEqual(fact.fields.visits, ['甲,乙', '一行\n另一行'])
    }
    await page.goto(original)
    await page.locator('[data-record-detail] dd').getByText('25', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '编辑记录', exact: true }).count(), 0)
    assert.equal((await f.json('GET', root + '/record-types/' + type.id)).rows.length, 1)
    assert.deepEqual(failures, [])
  },
)

test(
  'local records honor source and evidence grants, plan admission, and the archived team boundary',
  { timeout: 80000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '本地研判核验')
    const { employee, peer } = await activateTeamEmployee(f.json, team, f.endpoint)
    f.closePeers(() => peer.stop())
    const root = '/api/teams/' + team.id
    const type = team.resources.find((r) => r.resource.kind === 'record-type')
    const plan = team.resources.find(
      (r) => r.resource.kind === 'plan' && r.resource.definition.trigger === 'record-changed',
    )
    const entry = root + '/record-types/' + type.id + '/local-records'
    const cmd = (title) => ({
      requestId: randomUUID(),
      definitionVersionId: type.versionId,
      target: { kind: 'create' },
      fields: { title, status: 'open', severity: 'high' },
    })
    // The team starts without a configured external feed.
    const first = await f.json('POST', entry, cmd('本人录入的样本'))
    const detail = root + '/records/' + first.recordId
    const pinned = detail + '/versions/' + first.recordVersionId
    const audience = '?asEmployee=' + employee.id
    const grantPath = root + '/employees/' + employee.id + '/record-grants'
    const grant = (sourceId, evidence) =>
      f.json('POST', grantPath, { recordTypeId: type.id, sourceId, evidence })
    const src = await recordSource(f.json, team, '仅对此外部来源授权')
    await grant(src.id, true)
    assert.equal((await f.api('GET', pinned + audience)).status, 404)
    const text = '现场核对的合成摘录'
    const evidence = await f.json('POST', pinned + '/evidence', {
      requestId: randomUUID(),
      title: '摘录',
      digest: createHash('sha256').update(text).digest('hex'),
      content: { kind: 'excerpt', text },
    })
    const content = root + '/evidence/' + evidence.id + '/content' + audience
    const fieldsOnly = await grant(null, false)
    assert.equal((await f.json('GET', pinned + audience)).id, first.factId)
    assert.equal((await f.api('GET', content)).status, 404)
    await f.json('DELETE', grantPath + '/' + fieldsOnly.id)
    const full = await grant(null, true)
    assert.equal(await (await f.api('GET', content)).text(), text)
    await f.json('PUT', root + '/resources/' + plan.id + '/enabled', { enabled: true })
    const accepted = cmd('计划启用后的人工告警')
    const fact = await f.json('POST', entry, accepted)
    const activity = await until(
      () => f.json('GET', root + '/plans/' + plan.id + '/activity'),
      (v) => v.inputs.some((i) => i.factId === fact.factId),
      'manual fact delivered to plan',
      15000,
    )
    const result = activity.inputs.find((i) => i.factId === fact.factId)
    assert.equal(result.outcome, 'assigned', result.reason)
    assert.equal(result.externalId, null)
    assert.ok(result.taskId)
    assert.deepEqual(await f.json('POST', entry, accepted), fact)
    const work = await f.json('GET', root + '/assignments?record=' + fact.recordId)
    assert.deepEqual(
      work.tasks.map((task) => task.taskId),
      [result.taskId],
    )
    await f.json('DELETE', grantPath + '/' + full.id)
    assert.equal((await f.api('GET', content)).status, 404)
    assert.equal((await f.api('GET', pinned + audience)).status, 404)
    await f.json('POST', root + '/lifecycle', {
      requestId: randomUUID(),
      action: 'archive',
      expectedRevision: 0,
    })
    assert.deepEqual(await f.json('POST', entry, accepted), fact)
    assert.equal((await f.api('POST', entry, cmd('归档后的新记录'))).status, 409)
    assert.equal((await f.json('GET', detail)).current.id, first.factId)
  },
)
