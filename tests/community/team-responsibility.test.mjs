import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, inventoryPackage, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

const route = (team) => '/api/teams/' + team.id + '/responsibility'
const choice = (person) => ({
  id: person.id,
  profileRevision: person.profileRevision,
  lifecycleRevision: person.lifecycleRevision,
})
const command = (revision, employee) => ({
  expectedRevision: revision,
  requestId: randomUUID(),
  employee: employee ? choice(employee) : null,
})

async function teams(t) {
  const f = await protocolFixture(t, { pairAssistant: false })
  const bundle = JSON.parse(inventoryPackage().document)
  for (const [key, duties] of [
    ['first', '复核设备'],
    ['second', '点验清单'],
  ])
    bundle.resources.push({
      kind: 'employee-template',
      source: bundle.source,
      version: bundle.version,
      key,
      title: '值班同事',
      description: duties,
      dependencies: [],
      definition: { duties, scope: '本团队', needsModel: true },
    })
  const source = { kind: 'file', document: JSON.stringify(bundle) }
  const a = await recordTeam(f.json, '巡检组', source),
    b = await recordTeam(f.json, '备份组', source)
  const { peer, employee } = await activateTeamEmployee(f.json, a, f.endpoint)
  f.closePeers(() => peer.stop())
  const other = a.employees.find((p) => p.id !== employee.id)
  return { f, a, b, employee, other }
}
test(
  'the optional team coordinator fixes the chosen active employee and never creates work or changes authority',
  { timeout: 90000 },
  async (t) => {
    const { f, a, b, employee, other } = await teams(t)
    const path = route(a),
      read = () => f.json('GET', path)
    const first = await read(),
      person = first.members.find((m) => m.id === employee.id),
      paused = first.members.find((m) => m.id === other.id)
    assert.deepEqual(first.current, { revision: 0, employee: null })
    assert.equal(person.status, 'active')
    assert.equal(paused.status, 'paused')
    const effects = async () =>
      (
        await f.ctx.database.pool.query(
          'SELECT (SELECT count(*) FROM work_tasks) AS tasks,(SELECT count(*) FROM employee_tool_grants) AS grants,(SELECT count(*) FROM executions) AS executions,(SELECT count(*) FROM project_members) AS members',
        )
      ).rows[0]
    const before = await effects()
    const general = (await f.json('GET', '/api/teams')).teams.find((m) => m.isGeneral)
    const { package: pack } = (await f.json('GET', '/api/team-examples')).examples[0]
    const example = await f.json('POST', '/api/team-examples', {
      package: pack,
      requestId: randomUUID(),
    })
    assert.deepEqual((await f.json('GET', route(general))).members, [])
    assert.equal((await f.api('PUT', route(general), command(0, person))).status, 404)
    assert.equal((await f.api('GET', route({ id: example.teamId }))).status, 409)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal(
      (await f.api('PUT', path + '?asEmployee=' + person.id, command(0, person))).status,
      403,
    )
    assert.equal((await f.api('PUT', route(b), command(0, person))).status, 404)
    assert.equal((await f.api('PUT', path, command(0, paused))).status, 409)
    const selected = command(0, person)
    const outcomes = await Promise.all([
      f.json('PUT', path, selected),
      f.json('PUT', path, selected),
    ])
    assert.deepEqual(outcomes[0], outcomes[1])
    assert.equal(outcomes[0].revision, 1)
    assert.deepEqual(outcomes[0].employee, { ...choice(person), name: person.name })
    assert.equal((await f.api('PUT', path, { ...selected, employee: null })).status, 409)
    const original = path + '/requests/' + selected.requestId
    assert.equal((await f.api('GET', original)).headers.get('cache-control'), 'no-store')
    assert.equal((await f.api('GET', original + '?asEmployee=' + person.id)).status, 403)
    assert.equal((await f.api('GET', path + '/requests/invalid')).status, 400)
    assert.equal((await f.json('GET', original.replace(a.id, b.id))).receipt, null)
    const memberPath = '/api/teams/' + a.id + '/employees/' + person.id
    const bio = await f.json('GET', memberPath + '/profile')
    await f.json('PUT', memberPath + '/profile', {
      requestId: randomUUID(),
      expectedRevision: bio.revision,
      name: '本周值班',
      duties: bio.duties,
      scope: bio.scope,
      avatarKey: bio.avatarKey,
    })
    assert.equal((await f.api('PUT', path, command(1, person))).status, 409)
    const still = await read()
    assert.equal(still.current.employee.name, '值班同事')
    assert.equal(still.members.find((m) => m.id === person.id).name, '本周值班')
    const life = await f.json('GET', memberPath + '/lifecycle')
    await f.json('POST', memberPath + '/lifecycle', {
      action: 'pause',
      expectedRevision: life.revision,
      requestId: randomUUID(),
      reason: '班次调整',
    })
    assert.equal((await read()).members.find((m) => m.id === person.id).status, 'paused')
    const retirement = await f.json('GET', memberPath + '/retirement')
    await f.json('POST', memberPath + '/retirement', {
      requestId: randomUUID(),
      expectedRevision: retirement.revision,
      reason: '结束轮班',
      confirmName: '本周值班',
    })
    assert.equal((await read()).members.find((m) => m.id === person.id).status, 'retired')
    const clear = command(1, null)
    const changes = await Promise.all(
      [clear, { ...clear, requestId: randomUUID() }].map((item) => f.api('PUT', path, item)),
    )
    assert.deepEqual(changes.map((r) => r.status).sort(), [200, 409])
    const receipt = await f.json('GET', original)
    assert.deepEqual(receipt.receipt, outcomes[0])
    assert.deepEqual(receipt.current, { revision: 2, employee: null })
    assert.deepEqual(await f.json('PUT', path, selected), outcomes[0])
    assert.deepEqual(await effects(), before)
  },
)

test(
  'team coordinator settings recover the original save after a lost acknowledgement without undoing a later choice',
  { timeout: 90000 },
  async (t) => {
    const { f, a, b, other } = await teams(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const account = await f.json('POST', '/api/accounts', {
      teamId: a.id,
      kind: 'account',
      name: '第二班账号',
      settings: { principal: 'second', secret: { mode: 'none' } },
    })
    const model = await f.json('POST', '/api/accounts', {
      teamId: a.id,
      kind: 'model',
      name: '第二班模型',
      settings: {
        provider: 'dsh-default',
        model: 'default',
        secret: { mode: 'environment', variable: 'SYNTHETIC_MODEL_TOKEN' },
      },
    })
    const otherRoot = '/api/teams/' + a.id + '/resources/' + other.resourceId
    for (const [type, id] of [
      ['account', account.id],
      ['model', model.id],
    ])
      await f.json('PUT', otherRoot + '/bindings', { type, reference: id })
    await f.json('PUT', otherRoot + '/enabled', { enabled: true })
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const path = route(a),
      requests = []
    page.on('request', (r) => {
      if (r.url() === f.base + path && r.method() === 'PUT') requests.push(r.postDataJSON())
    })
    await page.goto(f.base + '/#business?team=' + a.id)
    await page.getByRole('button', { name: '设置协调员工' }).click()
    const dialog = page.getByRole('dialog', { name: '设置协调员工' }),
      select = dialog.getByRole('combobox')
    await select.locator('option').filter({ hasText: '复核设备' }).waitFor({ state: 'attached' })
    const names = await select.locator('option').allTextContents()
    assert.ok(names.some((s) => s.includes('值班同事') && s.includes('复核设备')))
    assert.ok(names.some((s) => s.includes('值班同事') && s.includes('点验清单')))
    const firstId = await select
      .locator('option')
      .filter({ hasText: '复核设备' })
      .getAttribute('value')
    await select.selectOption(firstId)
    if (process.env.TELOA_RESPONSIBILITY_SCREEN) {
      await mkdir(process.env.TELOA_RESPONSIBILITY_SCREEN, { recursive: true })
      for (const [device, width, height] of [
        ['desktop', 1280, 880],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await dialog.getByRole('region', { name: '业务负责人' }).screenshot({
          path: resolve(
            process.env.TELOA_RESPONSIBILITY_SCREEN,
            'current-team-coordinator-' + device + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    const lost = f.dropNextResponse('PUT', path)
    await dialog.getByRole('button', { name: '保存负责人' }).click()
    await lost
    await dialog.getByRole('alert').waitFor()
    assert.equal(requests.length, 1)
    const saved = await f.json('GET', path)
    const opposite = saved.members.find((p) => p.id !== firstId)
    await f.json('PUT', path, command(1, opposite))
    await page.reload()
    await dialog.getByRole('button', { name: /核对/ }).click()
    await dialog.getByText(/原负责人设置回执 · v1/).waitFor()
    await dialog.getByText(/当前配置 · v2/).waitFor()
    assert.equal(await select.inputValue(), opposite.id)
    const originalDuties = saved.members.find((p) => p.id === firstId).duties
    assert.ok(
      (await dialog.getByText(/原负责人设置回执 · v1/).textContent()).includes(originalDuties),
    )
    assert.ok((await dialog.getByText(/当前配置 · v2/).textContent()).includes(opposite.duties))
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await page.goto(f.base + '/#business?team=' + b.id + '&teamSetting=responsibility')
    await dialog.getByRole('combobox').waitFor()
    assert.equal(await dialog.getByRole('combobox').inputValue(), '')
    assert.equal(await dialog.getByRole('option').count(), 1)
    assert.equal(requests.length, 1)
    const roster = f.base + '/#teams?view=employees&team=' + a.id
    await page.goto(roster)
    const coordinator = page.locator('[data-team-coordinator="' + a.id + '"]')
    await coordinator.getByRole('button', { name: opposite.name, exact: true }).click()
    await page.waitForURL((url) => url.hash.includes('employee=' + opposite.id))
    await page.goBack()
    await coordinator.getByRole('button', { name: '设置协调员工' }).click()
    await dialog.getByRole('combobox').selectOption('')
    const blockFirstSave = (route) =>
      route.request().method() === 'PUT' ? route.abort() : route.continue()
    await page.route('**' + path, blockFirstSave)
    await dialog.getByRole('button', { name: '保存负责人' }).click()
    await dialog.getByRole('alert').waitFor()
    await page.unroute('**' + path, blockFirstSave)
    await dialog.getByRole('button', { name: /核对/ }).click()
    await dialog.getByText(/^尚未查到原回执/).waitFor()
    assert.equal((await f.json('GET', path)).current.revision, 2)
    await dialog.getByRole('button', { name: '再次提交已确认的原请求' }).click()
    await dialog.getByText(/原负责人设置回执 · v3/).waitFor()
    assert.equal(requests.length, 3)
    assert.deepEqual(requests[1], requests[2])
    assert.deepEqual((await f.json('GET', path)).current, { revision: 3, employee: null })
  },
)
