import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { inventoryPackage, publishRecords, recordSource, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

function packageWithReferences() {
  const spec = JSON.parse(inventoryPackage().document)
  const equipment = spec.resources.find((r) => r.kind === 'record-type')
  const { source, version } = spec
  spec.resources.push(
    {
      source,
      version,
      kind: 'employee-template',
      key: 'inspector',
      title: '巡检员',
      description: '检查设备',
      dependencies: [],
      definition: { duties: '检查设备', scope: '本组', needsModel: false },
    },
    {
      source,
      version,
      kind: 'record-type',
      key: 'inspection',
      title: '巡检记录',
      description: '记录检查时所见的设备',
      dependencies: [
        {
          name: 'asset',
          required: true,
          resource: { source, version, key: equipment.key, kind: 'record-type' },
        },
      ],
      definition: {
        fields: [
          { key: 'summary', title: '说明', type: 'text', required: true },
          {
            key: 'asset',
            title: '主设备',
            type: 'reference',
            referenceType: 'asset',
            required: true,
          },
          {
            key: 'related',
            title: '相关设备',
            type: 'multi-reference',
            referenceType: 'asset',
            required: false,
          },
          {
            key: 'previous',
            title: '上次巡检',
            type: 'reference',
            referenceType: 'inspection',
            required: false,
          },
        ],
      },
    },
  )
  const sourceType = structuredClone(spec.resources.find((r) => r.kind === 'data-source'))
  sourceType.key = 'zz-inspection-feed'
  sourceType.title = '巡检来源'
  sourceType.dependencies.find((d) => d.name === 'record').resource.key = 'inspection'
  sourceType.definition.mapping = { summary: 'caption', asset: 'linked' }
  spec.resources.push(sourceType)
  spec.resources.push({
    source,
    version,
    kind: 'business-view',
    key: 'inspection-links',
    title: '巡检关联',
    description: '从巡检打开设备',
    dependencies: [
      {
        name: 'inspections',
        required: true,
        resource: { source, version, kind: 'record-type', key: 'inspection' },
      },
    ],
    definition: {
      recordType: 'inspections',
      columns: ['summary', 'asset', 'related'],
      filters: [],
      distinctBy: 'record',
    },
  })
  return { kind: 'file', document: JSON.stringify(spec) }
}
function local(f, team, key) {
  const type = team.resources.find(
    (r) => r.resource.key === key && r.resource.kind === 'record-type',
  )
  const root = '/api/teams/' + team.id,
    path = root + '/record-types/' + type.id
  const command = (fields, previous) => ({
    requestId: randomUUID(),
    definitionVersionId: type.versionId,
    fields,
    target: previous
      ? { kind: 'revise', recordId: previous.recordId, expectedVersionId: previous.recordVersionId }
      : { kind: 'create' },
  })
  return {
    id: type.id,
    root,
    path,
    command,
    save: (fields, previous) => f.json('POST', path + '/local-records', command(fields, previous)),
  }
}
const gear = (code) => ({ code, temperature: 25 })
const pinPath = (target, ids, employee) => {
  const query = new URLSearchParams(ids.map((id) => ['fact', id]))
  if (employee) query.set('asEmployee', employee)
  return target.path + '/references?' + query
}

test('record references enforce the adopted target type, team and current reading grants for fixed facts', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false }),
    source = packageWithReferences()
  const broken = JSON.parse(source.document)
  broken.resources.find((r) => r.key === 'inspection').definition.fields[1].referenceType = 'absent'
  assert.equal(
    (
      await f.api('POST', '/api/team-preparations/preview', {
        source: { kind: 'file', document: JSON.stringify(broken) },
        target: { mode: 'new-team', name: '无依赖' },
      })
    ).status,
    422,
  )
  const a = await recordTeam(f.json, '现场甲组', source),
    b = await recordTeam(f.json, '现场乙组', source)
  const assets = local(f, a, 'equipment'),
    notes = local(f, a, 'inspection')
  const first = await assets.save(gear('同名设备')),
    current = await assets.save(gear('设备改名'), first)
  const foreign = await local(f, b, 'equipment').save(gear('同名设备'))
  const payload = { summary: '星期一巡检', asset: first.factId, related: [first.factId] }
  const note = await notes.save(payload)
  const viewId = a.resources.find((item) => item.resource.key === 'inspection-links').id
  assert.deepEqual((await f.json('GET', assets.root + '/views/' + viewId)).referenceColumns, {
    asset: assets.id,
    related: assets.id,
  })
  const other = await notes.save({ ...payload, summary: '星期二巡检', previous: note.factId })
  assert.notEqual(note.recordId, other.recordId)
  for (const [fields, status] of [
    [{ ...payload, asset: foreign.factId }, 404],
    [{ ...payload, asset: note.factId }, 404],
    [{ ...payload, related: [first.factId, current.factId] }, 422],
    [{ ...payload, asset: '伪造标识' }, 422],
    [{ ...payload, related: [first.factId, first.factId] }, 422],
  ])
    assert.equal(
      (await f.api('POST', notes.path + '/local-records', notes.command(fields))).status,
      status,
    )
  const inspectionFeed = await recordSource(
    f.json,
    {
      ...a,
      resources: a.resources.filter(
        (r) => r.resource.kind !== 'data-source' || r.resource.key === 'zz-inspection-feed',
      ),
    },
    '巡检采集',
  )
  const reading = {
    eventKey: 'inspect-once',
    externalId: 'inspection-3',
    revision: '1',
    order: '1',
    occurredAt: null,
    withdrawn: false,
    fields: payload,
  }
  await assert.rejects(
    publishRecords(f.ctx, f.json, a, inspectionFeed, [
      { ...reading, fields: { ...payload, asset: foreign.factId } },
    ]),
    /record_reference_unavailable/,
  )
  const [delivered] = await publishRecords(f.ctx, f.json, a, inspectionFeed, [reading])
  assert.equal(delivered.fields.asset, first.factId)
  const facts = (
    await f.json('GET', pinPath(assets, [current.factId, first.factId, foreign.factId]))
  ).items
  assert.deepEqual(
    facts.sort((x, y) => x.version - y.version).map((r) => [r.title, r.version, r.recordVersionId]),
    [
      ['同名设备', 1, first.recordVersionId],
      ['设备改名', 2, current.recordVersionId],
    ],
  )
  assert.deepEqual((await f.json('GET', pinPath(notes, [first.factId]))).items, [])
  const employee = a.employees[0].id,
    grants = assets.root + '/employees/' + employee + '/record-grants'
  await f.json('POST', grants, { recordTypeId: notes.id, sourceId: null, evidence: false })
  assert.equal(
    (
      await f.json(
        'GET',
        assets.root +
          '/records/' +
          note.recordId +
          '/versions/' +
          note.recordVersionId +
          '?asEmployee=' +
          employee,
      )
    ).fields.asset,
    first.factId,
  )
  const scoped = pinPath(assets, [first.factId], employee)
  assert.deepEqual((await f.json('GET', scoped)).items, [])
  const feed = await recordSource(f.json, a, '测试接入')
  await f.json('POST', grants, { recordTypeId: assets.id, sourceId: feed.id, evidence: false })
  assert.deepEqual((await f.json('GET', scoped)).items, [])
  const grant = await f.json('POST', grants, {
    recordTypeId: assets.id,
    sourceId: null,
    evidence: false,
  })
  assert.equal((await f.json('GET', scoped)).items[0].title, '同名设备')
  await f.json('DELETE', grants + '/' + grant.id)
  assert.deepEqual((await f.json('GET', scoped)).items, [])
})

test(
  'Firefox selects linked records, restores multiple choices, and opens the edition seen when the link was saved',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const team = await recordTeam(f.json, '设备巡检', packageWithReferences())
    const assets = local(f, team, 'equipment'),
      notes = local(f, team, 'inspection')
    const original = await assets.save(gear('原设备名称')),
      spare = await assets.save(gear('备用设备'))
    for (let n = 0; n < 20; n++) await assets.save(gear('新增设备 ' + (n + 1)))
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 880 },
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(f.base + '/#business?team=' + team.id + '&section=data&type=' + notes.id)
    await page.getByRole('button', { name: '新增记录', exact: true }).click()
    const form = page.getByRole('form', { name: '新增记录' })
    await form.getByLabel('说明').fill('设备现场核对')
    const single = form.getByLabel('主设备')
    const multiple = form.getByLabel('相关设备')
    for (const select of [single, multiple]) {
      const picker = select.locator('..')
      await picker.getByRole('button', { name: '加载更多', exact: true }).click()
    }
    await single.selectOption({ label: '原设备名称' })
    const related = form.getByLabel('相关设备')
    await related.selectOption({ label: '原设备名称' })
    await related.selectOption({ label: '备用设备' })
    const selections = form.getByRole('list', { name: '已选关联记录' })
    await selections.getByText('备用设备', { exact: true }).waitFor()
    await selections.getByRole('button', { name: /原设备名称/ }).click()
    assert.equal(await selections.getByText('原设备名称', { exact: true }).count(), 0)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [name, width] of [
        ['desktop', 1280],
        ['narrow', 390],
      ]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 880 })
        await form.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-record-references-' + name + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await form.getByRole('button', { name: '保存记录' }).click()
    const detail = page.locator('[data-record-detail]')
    await detail.getByRole('heading', { name: '设备现场核对' }).waitFor()
    const notePage = page.url()
    await assets.save(gear('后台的新名称'), original)
    await page.reload()
    const linked = detail.getByRole('link', { name: /原设备名称.*第 1 版/ })
    await linked.waitFor()
    await detail.getByRole('link', { name: /备用设备.*第 1 版/ }).waitFor()
    async function releaseDuringLookup(dragAway) {
      const lookup = (url) =>
        url.pathname.endsWith('/record-types/' + assets.id + '/references') &&
        url.searchParams.getAll('fact').includes(original.factId)
      // An ordinary read can replace the link while Firefox moves into position.
      // Hold only the permission refresh initiated after pointerdown.
      const pressed = await pressMouseOn(page, linked)
      const gate = Promise.withResolvers()
      await page.route(lookup, async (route) => {
        await gate.promise
        await route.continue().catch(() => {})
      })
      try {
        const request = page.waitForRequest((req) => lookup(new URL(req.url())))
        await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await request
        await linked.waitFor({ state: 'detached' })
        if (dragAway) await page.mouse.move(pressed.right + 30, pressed.bottom + 30)
      } finally {
        await page.mouse.up().finally(() => gate.resolve())
        await page.unroute(lookup)
      }
    }
    await releaseDuringLookup(true)
    await linked.waitFor()
    assert.equal(page.url(), notePage)
    await releaseDuringLookup(false)
    await page.waitForURL((url) => url.hash.includes(original.factId), { timeout: 5000 })
    await detail.getByRole('heading', { name: '原设备名称' }).waitFor()
    assert.ok(page.url().includes(original.factId))
    await page.goBack()
    assert.equal(page.url(), notePage)
    await detail.getByRole('button', { name: '编辑记录' }).click()
    const existing = page.getByRole('form', { name: '编辑记录' })
    assert.equal(await existing.getByLabel('主设备').inputValue(), original.factId)
    await existing
      .getByRole('list', { name: '已选关联记录' })
      .getByText('备用设备', { exact: true })
      .waitFor()
    assert.equal(
      (await f.json('GET', pinPath(assets, [spare.factId]))).items[0].recordId,
      spare.recordId,
    )
    const view = team.resources.find((item) => item.resource.key === 'inspection-links')
    await page.goto(f.base + '/#business?team=' + team.id + '&section=data&view=' + view.id)
    const row = page.getByRole('row').filter({ hasText: '设备现场核对' })
    await row.waitFor()
    assert.equal((await row.innerText()).includes(original.factId), false)
    const refs = row.getByRole('cell').nth(2)
    await refs.locator('summary').click()
    await refs.getByRole('link', { name: /原设备名称.*第 1 版/ }).click()
    await detail.getByRole('heading', { name: '原设备名称' }).waitFor()
    assert.ok(page.url().includes(original.factId))
    assert.deepEqual(errors, [])
  },
)
