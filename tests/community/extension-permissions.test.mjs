import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { teamExtensionDetail } from '../../packages/teloa/protocol/lib/index.js'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { adoptTestExtension } from './extensions/platform-fixture.mjs'

test('the exact team, paired node, reviewed artifact and current permission govern extension preparation and execution', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const bytes = Buffer.from('synthetic equipment archive')
  const a = await adoptTestExtension(f, '甲组', bytes),
    b = await adoptTestExtension(f, '乙组', bytes)
  assert.equal(a.initial.versionId, b.initial.versionId)
  assert.equal(a.initial.permission, null)
  const prepare = a.command('prepare', 0)
  assert.equal((await f.api('POST', a.path, prepare, '')).status, 401)
  assert.equal((await f.api('POST', a.path + '?asEmployee=' + randomUUID(), prepare)).status, 403)
  assert.equal((await f.api('POST', a.path, prepare)).status, 409)
  await Promise.all([a.upload(), b.upload()])
  for (const change of [
    { digest: '0'.repeat(64) },
    { nodeId: b.target.nodeId },
    { environmentId: b.target.environmentId },
    { versionId: randomUUID() },
  ])
    assert.equal((await f.api('POST', a.path, { ...prepare, ...change })).status, 409)
  const [one, again] = await Promise.all([
    f.json('POST', a.path, prepare),
    f.json('POST', a.path, prepare),
  ])
  assert.deepEqual(one, again)
  assert.deepEqual((await f.json('GET', a.path + '/' + prepare.requestId)).receipt, one.receipt)
  assert.equal((await f.api('POST', a.path, { ...prepare, level: 'run' })).status, 409)
  assert.equal(
    (await f.api('POST', b.path, { ...b.command('run', 0), requestId: prepare.requestId })).status,
    409,
  )
  assert.equal((await a.check(one.receipt, 'manage')).status, 200)
  assert.equal((await f.api('GET', a.path + '/' + prepare.requestId, undefined, '')).status, 401)
  assert.equal(
    (await f.api('GET', a.path + '/' + prepare.requestId + '?asEmployee=' + randomUUID())).status,
    403,
  )
  assert.equal(
    (
      await f.api('POST', a.path + '/' + prepare.requestId + '/check?asEmployee=' + randomUUID(), {
        ...a.target,
        action: 'manage',
      })
    ).status,
    403,
  )

  assert.equal((await a.check(one.receipt, 'run')).status, 403)
  assert.equal((await b.check(one.receipt, 'manage')).status, 403)
  assert.equal((await f.json('GET', b.path + '/' + prepare.requestId)).receipt, null)
  assert.equal((await f.json('GET', b.base)).permission, null)
  assert.equal((await f.api('POST', a.path, a.command('run', 0))).status, 409)
  const { receipt: enabled } = await f.json('POST', a.path, a.command('run', 1))
  for (const override of [
    { name: 'another-package' },
    { version: '2.0.0' },
    { digest: '1'.repeat(64) },
    { nodeId: b.target.nodeId },
    { environmentId: b.target.environmentId },
  ])
    assert.equal((await a.check(enabled, 'run', override)).status, 403)
  assert.equal((await a.check(one.receipt, 'manage')).status, 403)
  assert.equal((await a.check(enabled, 'run')).status, 200)
  assert.equal((await f.json('GET', a.base)).runtime, 'unverified')
  const withdraw = a.command('none', 2)
  const { receipt: withdrawn } = await f.json('POST', a.path, withdraw)
  assert.equal(withdrawn.revision, 3)
  assert.equal((await a.check(enabled, 'run')).status, 403)
  const { receipt: renewed } = await f.json('POST', a.path, a.command('run', 3))
  assert.equal((await a.check(enabled, 'run')).status, 403)
  assert.equal((await a.check(renewed, 'run')).status, 200)
  const historic = await f.json('GET', a.path + '/' + enabled.requestId)
  assert.deepEqual(historic.receipt, enabled)
  assert.deepEqual(historic.current, renewed)
  await f.json('DELETE', '/api/nodes/' + a.target.nodeId)
  assert.equal((await a.check(renewed, 'run')).status, 403)
  await f.json('POST', '/api/nodes', {
    nodeKey: publicIdentity(generateKeyPairSync('ed25519').privateKey),
    teamId: a.team.id,
  })
  assert.equal((await f.json('GET', a.base)).permission, null)
  assert.equal((await f.json('POST', a.path, a.command('none', 4))).receipt.level, 'none')
  const other = await f.json('POST', b.path, b.command('run', 0))
  await f.json('POST', '/api/teams/' + b.team.id + '/lifecycle', {
    requestId: randomUUID(),
    expectedRevision: 0,
    action: 'archive',
  })
  assert.equal((await f.api('POST', b.path, b.command('prepare', 1))).status, 409)
  assert.equal((await f.json('POST', b.path, b.command('none', 1))).receipt.level, 'none')
  assert.equal((await b.check(other.receipt, 'run')).status, 403)
})

test(
  'two signed workbenches show the original permission receipt after a lost reply and a later revocation',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await adoptTestExtension(f, '设备组', Buffer.from('reviewed synthetic archive'))
    await a.upload()
    teamExtensionDetail.parse(await f.json('GET', a.base))
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const contexts = await Promise.all([
      browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } }),
      browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 } }),
    ])
    const hash =
      '#settings?section=extensions&extensionOwner=' +
      a.team.id +
      '&extension=' +
      a.selection.resourceId
    const pages = []
    for (const ctx of contexts) {
      assert.ok(
        (
          await ctx.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      const page = await ctx.newPage()
      page.setDefaultTimeout(10000)
      await page.goto(f.base + '/' + hash, { waitUntil: 'domcontentloaded', timeout: 30000 })
      await page
        .getByRole('region', { name: '扩展运行许可', exact: true })
        .waitFor({ timeout: 30000 })
      pages.push(page)
    }
    const panels = pages.map((p) => p.getByRole('region', { name: '扩展运行许可', exact: true }))
    const [desktop, narrow] = panels
    await narrow
      .getByRole('status')
      .filter({ hasText: /^未允许准备或运行$/ })
      .waitFor()
    await desktop.getByRole('combobox').selectOption('run')
    await desktop.getByText(a.selection.digest, { exact: true }).waitFor()
    const lost = f.dropNextResponse('POST', a.path)
    await desktop.getByRole('button', { name: '确认扩展许可' }).click()
    assert.equal(await lost, 200)
    await narrow
      .getByRole('status')
      .filter({ hasText: /^允许准备和运行$/ })
      .waitFor()
    await narrow.getByRole('combobox').selectOption('none')
    await narrow.getByRole('button', { name: '确认扩展许可' }).click()
    await narrow
      .getByRole('status')
      .filter({ hasText: /^未允许准备或运行$/ })
      .waitFor()
    await pages[0].reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
    await desktop.getByRole('button', { name: '核对原程序许可请求' }).click()
    await desktop
      .getByRole('status')
      .filter({ hasText: /允许准备和运行.*1/ })
      .waitFor()
    await desktop
      .getByRole('status')
      .filter({ hasText: /^未允许准备或运行$/ })
      .waitFor()
    assert.equal((await f.json('GET', a.base)).permission.revision, 2)
    assert.equal((await f.json('GET', a.base)).runtime, 'unverified')
    assert.equal(
      (
        await f.ctx.database.pool.query(
          'SELECT 1 FROM team_environment_program_permissions WHERE resource_id=$1',
          [a.selection.resourceId],
        )
      ).rowCount,
      2,
    )
    let original
    await pages[0].route(
      f.base + a.path,
      async (route) => {
        original = route.request().postDataJSON()
        await route.abort()
      },
      { times: 1 },
    )
    await desktop.getByRole('combobox').selectOption('prepare')
    await desktop.getByRole('button', { name: '确认扩展许可' }).click()
    await desktop.getByRole('button', { name: '核对原程序许可请求' }).click()
    await desktop.getByRole('button', { name: '重试', exact: true }).waitFor()
    assert.equal((await f.json('GET', a.path + '/' + original.requestId)).receipt, null)
    await desktop.getByRole('button', { name: '重试', exact: true }).click()
    await narrow
      .getByRole('status')
      .filter({ hasText: /^仅允许准备$/ })
      .waitFor()
    const final = await f.json('GET', a.base)
    assert.equal(final.permission.revision, 3)
    assert.equal(final.permission.requestId, original.requestId)
  },
)
