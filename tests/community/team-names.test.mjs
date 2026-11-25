import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { inventoryPackage, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

const command = (name, expectedRevision, requestId = randomUUID()) => ({
  name,
  expectedRevision,
  requestId,
})
test('team names change independently of identity and concurrent requests keep their original revisions', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const general = (await f.json('GET', '/api/teams')).teams.find((r) => r.isGeneral)
  const team = await recordTeam(f.json, '盘点', inventoryPackage())
  const path = '/api/teams/' + team.id + '/name',
    defaultPath = '/api/teams/' + general.id + '/name'
  const cmd = command('  盘点一组  ', 0)
  const initial = await f.json('GET', path)
  assert.deepEqual(initial, {
    teamId: team.id,
    current: { name: '盘点', revision: 0 },
    receipt: null,
    requestId: null,
  })
  assert.equal((await f.api('GET', path, undefined, '')).status, 401)
  assert.equal((await f.api('PUT', path + '?asEmployee=' + randomUUID(), cmd)).status, 403)
  assert.equal((await f.api('GET', '/api/teams/' + randomUUID() + '/name')).status, 404)
  assert.equal((await f.api('GET', path + '?requestId=bad')).status, 400)
  assert.equal((await f.api('PUT', path, command('  ', 0))).status, 422)
  const examplePack = (await f.json('GET', '/api/team-examples')).examples[0].package
  const example = await f.json('POST', '/api/team-examples', {
    requestId: randomUUID(),
    package: examplePack,
  })
  assert.equal((await f.api('PUT', '/api/teams/' + example.teamId + '/name', cmd)).status, 409)
  const first = await Promise.all([f.json('PUT', path, cmd), f.json('PUT', path, cmd)])
  assert.deepEqual(first, [
    { name: '盘点一组', revision: 1 },
    { name: '盘点一组', revision: 1 },
  ])
  assert.equal((await f.api('PUT', path, { ...cmd, name: '另一个结果' })).status, 409)
  assert.equal((await f.api('PUT', path, command('过时名字', 0))).status, 409)
  const race = await Promise.all(['当班', '交班'].map((s) => f.api('PUT', path, command(s, 1))))
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409])
  const now = await race.find((r) => r.ok).json()
  const past = await f.json('GET', path + '?requestId=' + cmd.requestId)
  assert.deepEqual(past.current, now)
  assert.deepEqual(past.receipt, first[0])
  assert.deepEqual(await f.json('PUT', path, cmd), first[0])
  const owner = await f.json('GET', '/api/session')
  const audit = (
    await f.ctx.database.pool.query(
      'SELECT owner_id,created_at FROM team_name_changes WHERE team_id=$1 ORDER BY revision',
      [team.id],
    )
  ).rows
  assert.equal(audit.length, 2)
  assert.ok(audit.every((row) => row.owner_id === owner.userId && row.created_at instanceof Date))
  assert.equal((await f.json('GET', defaultPath + '?requestId=' + cmd.requestId)).receipt, null)
  const detail = await f.json('GET', '/api/teams/' + team.id)
  assert.equal(detail.name, now.name)
  assert.equal(detail.environmentId, team.environmentId)
  assert.deepEqual(detail.resources, team.resources)
  assert.deepEqual(detail.employees, team.employees)
  assert.equal(detail.lifecycleRevision, team.lifecycleRevision)
  assert.equal((await f.json('GET', defaultPath)).current.name, general.name)
})

test(
  'the owner can rename the general team, keep a conflicting draft and retrieve a lost name receipt from Firefox',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const general = (await f.json('GET', '/api/teams')).teams.find((t) => t.isGeneral)
    const path = '/api/teams/' + general.id + '/name'
    const chat = await f.json('POST', '/conversations', {})
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 880 },
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage(),
      online = await context.newPage()
    page.setDefaultTimeout(10000)
    online.setDefaultTimeout(10000)
    await online.goto(f.base + '/#conversation=' + chat.id)
    const options = online.locator('[data-conversation-place] select').first()
    await options
      .getByRole('option', { name: general.name, exact: true })
      .waitFor({ state: 'attached' })
    assert.equal(await options.inputValue(), '')
    await page.goto(f.base + '/#business?team=' + general.id)
    await page.getByRole('button', { name: '修改团队名称', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: '修改团队名称' })
    const name = dlg.getByRole('textbox', { name: '团队名称' })
    if (process.env.TELOA_TEAM_NAME_SCREENS) {
      const dest = process.env.TELOA_TEAM_NAME_SCREENS
      await mkdir(dest, { recursive: true })
      await name.waitFor()
      for (const [device, width, height] of [
        ['desktop', 1280, 880],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await dlg.screenshot({
          path: resolve(dest, 'current-team-name-' + device + '.png'),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1280, height: 880 })
    }
    await name.fill('私人杂务组')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '修改团队名称', exact: true }).click()
    await name.waitFor()
    assert.equal(await name.inputValue(), '私人杂务组')
    const submissions = []
    page.on('request', (r) => {
      if (r.url() === f.base + path && r.method() === 'PUT') submissions.push(r.postDataJSON())
    })
    const lost = f.dropNextResponse('PUT', path)
    await dlg.getByRole('button', { name: '保存名称' }).click()
    await lost
    await dlg.getByRole('alert').waitFor()
    await options
      .getByRole('option', { name: '私人杂务组', exact: true })
      .waitFor({ state: 'attached' })
    await f.json('PUT', path, command('轮值组', 1))
    await page.reload()
    await dlg.getByRole('button', { name: '核对原团队请求' }).click()
    await dlg.getByText(/原改名回执 · v1 · 私人杂务组/).waitFor()
    await dlg.getByText(/当前配置 · v2 · 轮值组/).waitFor()
    assert.equal(submissions.length, 1)
    await name.fill('我保留的名称')
    await f.json('PUT', path, command('另一个设备的名称', 2))
    await dlg.getByText(/当前配置 · v3 · 另一个设备的名称/).waitFor()
    assert.equal(await name.inputValue(), '我保留的名称')
    assert.ok(await dlg.getByRole('button', { name: '保存名称' }).isDisabled())
    await dlg.getByRole('button', { name: '按当前版本核对' }).click()
    assert.equal(submissions.length, 1)
    await dlg.getByRole('button', { name: '保存名称' }).click()
    await dlg.getByText(/原改名回执 · v4 · 我保留的名称/).waitFor()
    await options
      .getByRole('option', { name: '我保留的名称', exact: true })
      .waitFor({ state: 'attached' })
    assert.equal(await options.inputValue(), '')
    await name.fill('最终团队名')
    await page.route('**' + path, (route) =>
      route.request().method() === 'PUT' ? route.abort() : route.continue(),
    )
    await dlg.getByRole('button', { name: '保存名称' }).click()
    await dlg.getByRole('alert').waitFor()
    const blocked = submissions.at(-1)
    await page.unroute('**' + path)
    await dlg.getByRole('button', { name: '核对原团队请求' }).click()
    await dlg.getByText(/尚未查到原回执/).waitFor()
    assert.equal((await f.json('GET', path + '?requestId=' + blocked.requestId)).receipt, null)
    assert.equal(submissions.length, 3)
    await dlg.getByRole('button', { name: '再次提交已确认的原请求' }).click()
    await dlg.getByText(/原改名回执 · v5 · 最终团队名/).waitFor()
    assert.deepEqual(submissions.at(-1), blocked)
    await page.keyboard.press('Escape')
    await page.goto(f.base + '/#teams')
    await page
      .getByRole('button', { name: /最终团队名/ })
      .first()
      .waitFor()
    assert.equal((await f.json('GET', '/api/session')).workspace.generalTeamId, general.id)
    assert.equal((await f.api('GET', '/api/teams/' + general.id + '/purge-impact')).status, 409)
    assert.equal(submissions.length, 4)
  },
)
