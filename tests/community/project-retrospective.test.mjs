import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test('completed owner-led projects retain each retrospective and its original request', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  const team = await recordTeam(f.json, '复盘所属团队')
  const employee = team.employees[0]
  const otherTeam = await recordTeam(f.json, '项目外团队')
  const create = (title, employeeIds = []) =>
    f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title, goal: '核对项目结果', acceptance: '达到约定标准', employeeIds },
    })
  const project = await create('本人负责的项目', [employee.id])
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
  const { peer } = await activateTeamEmployee(f.json, team, f.endpoint)
  f.closePeers(() => peer.stop())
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
  async function dropSubmittedResponse(path, button) {
    let statusCode
    void f.dropNextResponse('POST', path).then((status) => {
      statusCode = status
    })
    await Promise.all([
      page.waitForRequest((req) => req.method() === 'POST' && req.url() === f.base + path),
      button.and(page.locator(':enabled')).press('Enter'),
    ])
    assert.equal(
      await until(
        () => statusCode,
        Number.isInteger,
        'committed response before connection loss',
        12000,
      ),
      200,
    )
  }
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
  await dropSubmittedResponse(collection, submit)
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

  const firstAdoptions = original + '/adoptions'
  const secondAdoptions = collection + '/' + second.retrospectiveId + '/adoptions'
  const material = {
    requestId: randomUUID(),
    section: 'nextTime',
    title: '首版复盘整理',
    destination: { kind: 'team', id: team.id },
  }
  assert.equal(
    (await f.api('POST', firstAdoptions + '?asEmployee=' + employee.id, material)).status,
    403,
  )
  assert.equal(
    (
      await f.api('POST', firstAdoptions, {
        ...material,
        destination: { kind: 'team', id: otherTeam.id },
      })
    ).status,
    404,
  )
  assert.deepEqual(await resources(), before)
  const made = await f.json('POST', firstAdoptions, material)
  assert.deepEqual(await f.json('POST', firstAdoptions, material), made)
  assert.equal(
    (await f.api('POST', firstAdoptions, { ...material, title: '变更内容' })).status,
    409,
  )
  assert.equal(
    (await f.api('POST', firstAdoptions, { ...material, requestId: randomUUID() })).status,
    409,
  )
  assert.equal(made.retrospectiveId, receipt.retrospectiveId)
  const doc = '/api/materials/' + made.adoption.resultId + '/versions'
  assert.equal((await f.json('GET', doc + '/1')).body, first.nextTime)
  assert.deepEqual((await f.json('GET', doc)).source, {
    kind: 'project-retrospective',
    projectId: project.id,
    retrospectiveId: receipt.retrospectiveId,
    section: 'nextTime',
  })
  const use = (id) => '/api/teams/' + id + '/materials/' + made.adoption.resultId + '/use'
  assert.ok((await f.json('GET', use(team.id))).active)
  assert.equal((await f.json('GET', use(otherTeam.id))).active, false)

  await card.getByRole('combobox', { name: '采纳到' }).selectOption('employee:' + employee.id)
  await card.getByRole('textbox', { name: '保存标题' }).fill('第二版下次怎么做')
  const adopt = card.getByRole('button', { name: '确认采纳' })
  const whileRechecking = f.holdSuccessfulResponses('GET', secondAdoptions)
  try {
    await Promise.all([
      page.waitForRequest(
        (req) => req.method() === 'GET' && req.url() === f.base + secondAdoptions,
      ),
      create('另一个设备建立的项目'),
    ])
    assert.equal(await whileRechecking.received, 200)
    assert.ok(await adopt.isDisabled(), 'the pending destination check disables adoption')
  } finally {
    whileRechecking.release()
  }
  await dropSubmittedResponse(secondAdoptions, adopt)
  await page.reload()
  const checkAdoption = card.getByRole('button', { name: '核对上次结果' })
  await checkAdoption.press('Enter')
  await checkAdoption.waitFor({ state: 'hidden' })
  await card.getByText('第二版下次怎么做', { exact: false }).waitFor()
  const [adoption] = await f.json('GET', secondAdoptions)
  const memory = '/api/memories/employee/' + employee.id + '/' + adoption.resultId + '/versions/1'
  const edition = await f.json('GET', memory + '?asEmployee=' + employee.id)
  const evidence = { kind: 'project-retrospective', adoptionId: adoption.id }
  assert.equal(edition.body, '第一轮提前核对出处')
  assert.deepEqual(edition.evidence, [[evidence]])
  assert.equal(
    (await f.json('POST', memory + '/source?asEmployee=' + employee.id, evidence)).body,
    edition.body,
  )
  assert.equal(
    (await f.api('GET', memory + '?asEmployee=' + otherTeam.employees[0].id)).status,
    404,
  )
  assert.deepEqual(await resources(), {
    documents: String(BigInt(before.documents) + 1n),
    memories: String(BigInt(before.memories) + 1n),
  })
})
