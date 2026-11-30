import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'

test('completed owner-led projects retain each retrospective and its original request', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  const create = (title) =>
    f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title, goal: '核对项目结果', acceptance: '达到约定标准', employeeIds: [] },
    })
  const project = await create('本人负责的项目')
  const foreign = await create('另一项目')
  const root = '/api/projects/' + project.id
  const collection = root + '/retrospectives'
  const first = {
    requestId: randomUUID(),
    expectedRevision: 0,
    baseVersion: 0,
    wentWell: '约定了交付依据',
    rework: '补记录了一次验收意见',
    nextTime: '第一次送审就提交证据',
  }
  assert.equal((await f.api('POST', collection, first)).status, 409)
  const delivery = await f.json('POST', root + '/milestones/' + project.id + '/deliveries', {
    requestId: randomUUID(),
    expectedRevision: 0,
    baseVersion: 0,
    title: '交付结果',
    body: '交付内容',
    reports: [],
  })
  const completed = await f.json(
    'POST',
    root + '/milestone-deliveries/' + delivery.deliveryId + '/review',
    {
      requestId: randomUUID(),
      decision: 'accept',
      checks: [true],
      reason: '完成项目',
    },
  )
  const resources = () =>
    f.ctx.database.pool
      .query(
        'SELECT (SELECT count(*) FROM material_documents) AS documents, (SELECT count(*) FROM memory_entries) AS memories',
      )
      .then((r) => r.rows[0])
  const before = await resources()
  first.expectedRevision = completed.revision
  const receipt = await f.json('POST', collection, first)
  assert.deepEqual(await f.json('POST', collection, first), receipt)
  const recovered = await f.json('GET', '/api/projects/requests/' + first.requestId)
  assert.equal(recovered.retrospectiveId, receipt.retrospectiveId)
  const original = collection + '/' + receipt.retrospectiveId
  assert.equal((await f.json('GET', original)).content.nextTime, first.nextTime)
  assert.equal((await f.api('GET', original + '?asEmployee=' + randomUUID())).status, 403)
  assert.equal(
    (
      await f.api(
        'GET',
        '/api/projects/' + foreign.id + '/retrospectives/' + receipt.retrospectiveId,
      )
    ).status,
    404,
  )
  assert.equal((await f.api('POST', collection, { ...first, requestId: randomUUID() })).status, 409)
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(12000)
  assert.ok(
    (
      await page.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  await page.goto(f.base + '/#projects?project=' + project.id)
  const section = page.getByRole('region', { name: '项目复盘' })
  const submit = section.getByRole('button', { name: '提交复盘' })
  await submit.press('Enter')
  await section.getByRole('textbox', { name: '做得好的事' }).fill(first.wentWell)
  await section.getByRole('textbox', { name: '返工的地方' }).fill(first.rework)
  await section.getByRole('textbox', { name: '下次怎么做' }).fill('第一轮提前核对出处')
  const lost = f.dropNextResponse('POST', collection)
  await submit.press('Enter')
  assert.equal(await lost, 200)
  await page.reload()
  const check = section.getByRole('button', { name: '核对上次结果' })
  await check.press('Enter')
  await check.waitFor({ state: 'hidden' })
  const latest = section.getByRole('link', { name: '项目复盘 · v2' })
  await latest.press('Enter')
  const { items } = await f.json('GET', collection)
  const second = { version: items[0].version, retrospectiveId: items[0].id }
  const card = page.locator('[data-project-retrospective="' + second.retrospectiveId + '"]')
  await card.getByText('第一轮提前核对出处').waitFor()
  assert.equal(second.version, 2)
  const pastNotice = await f.json('GET', '/workbench/attention/' + receipt.retrospectiveId)
  const latestNotice = await f.json('GET', '/workbench/attention/' + second.retrospectiveId)
  assert.ok(pastNotice.resolvedAt)
  assert.equal(latestNotice.projectId, project.id)
  assert.equal(latestNotice.resolvedAt, null)
  assert.equal((await f.json('GET', original)).content.nextTime, first.nextTime)
  assert.deepEqual(
    (await f.json('GET', collection)).items.map((item) => item.version),
    [2, 1],
  )
  assert.deepEqual(await resources(), before)
})
