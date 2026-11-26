import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../../packages/teloa/platform/lib/domains/workbench/index.js'
import { openExtensionSandbox } from '../../../packages/teloa/tool-executor/lib/index.js'
import { protocolFixture } from '../protocol-fixture.mjs'
import { adoptTestExtension } from './platform-fixture.mjs'

export async function exercisePlatformPermit(t, { imageId, archive, docker }) {
  const fixture = await protocolFixture(t, { pairAssistant: false })
  fixture.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await fixture.ctx.lifecycle.flush()
  const team = await adoptTestExtension(fixture, '设备交接组', archive)
  const other = await adoptTestExtension(fixture, '设备乙组', archive)
  await team.upload()
  const session = await fixture.json('GET', '/api/session')
  const observe = fixture.ctx.get('observeExtensionHost')
  const browser = await firefox.launch()
  fixture.closePeers(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
  assert.ok(
    (
      await page.request.post(fixture.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  await page.goto(
    fixture.base +
      '/#settings?section=extensions&extensionOwner=' +
      team.team.id +
      '&extension=' +
      team.selection.resourceId,
  )
  const state = (name) => page.locator('dd').filter({ hasText: new RegExp('^' + name + '$') })
  await state('待核对').waitFor()
  const installationId = randomUUID()
  const socketPath = process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock'
  const cli = (...args) => docker('--host', 'unix://' + socketPath, ...args)
  const label = 'label=ai.teloa.extension.installation=' + installationId
  const volumes = async () =>
    (await cli('volume', 'ls', '-q', '--filter', label)).split('\n').filter(Boolean)
  const containers = async () =>
    (await cli('container', 'ls', '-aq', '--no-trunc', '--filter', label))
      .split('\n')
      .filter(Boolean)
  const handles = []
  t.after(async () => {
    for (const handle of handles) await handle.close()
    for (const id of await containers()) await cli('rm', '-f', id)
    for (const name of await volumes()) await cli('volume', 'rm', name)
  })
  // This verifier stays with the trusted controller. The package only receives the pinned archive and its own state volume.
  function open(receipt, restore = false) {
    return openExtensionSandbox(
      { imageId, installationId, socketPath },
      { selection: team.selection, archive, hotReload: true, restore },
      {
        revoked: new AbortController().signal,
        assertCurrent: (target, action) =>
          fixture.ctx.get('assertExtensionPermission')(session, target, receipt, action),
      },
    )
  }
  const prepare = team.command('prepare', 0)
  await assert.rejects(open(prepare))
  assert.deepEqual(await containers(), [])
  assert.deepEqual(await volumes(), [])
  const grant = await fixture.json('POST', team.path, team.command('run', 0))
  const running = await open(grant.receipt)
  handles.push(running)
  await observe(session, grant.receipt, running.observation)
  await state('尚未安装').waitFor()
  assert.equal((await running.request('install')).status.runtime, 'stopped')
  await state('未运行').waitFor()
  assert.equal((await running.request('enable')).status.runtime, 'running')
  await state('运行中').waitFor()
  assert.equal((await fixture.json('GET', team.base)).environment.status, 'offline')
  assert.equal((await fixture.json('GET', other.base)).runtime, 'unverified')
  await page.goto(fixture.base + '/#market?type=plugin')
  await page.getByRole('button', { name: '安装与维护', exact: true }).click()
  await page.getByRole('button', { name: /设备交接组.*运行中/ }).waitFor()
  await page.getByRole('button', { name: /设备乙组.*待核对/ }).waitFor()
  assert.equal(
    await cli('exec', running.containerId, 'cat', '/var/lib/teloa/extension/fixture-log'),
    'started',
  )
  await fixture.json('POST', team.path, team.command('none', 1))
  await page.getByRole('button', { name: /设备交接组.*待核对/ }).waitFor()
  const newGrant = await fixture.json('POST', team.path, team.command('prepare', 2))
  const deadline = Date.now() + 30000
  while ((await containers()).includes(running.containerId) && Date.now() < deadline)
    await delay(200)
  assert.deepEqual(await containers(), [])
  assert.equal((await volumes()).length, 1)
  await assert.rejects(open(grant.receipt, true))
  await assert.rejects(open(newGrant.receipt, true))
  const prepared = await open(newGrant.receipt)
  handles.push(prepared)
  assert.equal(prepared.initial.installed, true)
  assert.equal(prepared.initial.runtime, 'stopped')
  await observe(session, newGrant.receipt, prepared.observation)
  await page.getByRole('button', { name: /设备交接组.*未运行/ }).waitFor()
  await assert.rejects(prepared.request('enable'))
  await page.getByRole('button', { name: /设备交接组.*待核对/ }).waitFor()
  const status = await fixture.json('GET', team.base)
  assert.equal(status.permission.level, 'prepare')
  assert.equal(status.runtime, 'unverified')
}
