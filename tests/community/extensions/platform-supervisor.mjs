import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../../packages/teloa/platform/lib/domains/workbench/index.js'
import { openExtensionSandbox } from '../../../packages/teloa/tool-executor/lib/index.js'
import { protocolFixture } from '../protocol-fixture.mjs'
import { adoptTestExtension } from './platform-fixture.mjs'
import { recoverExtensionState } from './state-recovery.mjs'

export async function exercisePlatformPermit(t, { imageId, archive, docker, directory }) {
  const fixture = await protocolFixture(t, { pairAssistant: false })
  fixture.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await fixture.ctx.lifecycle.flush()
  const team = await adoptTestExtension(fixture, '设备交接组', archive)
  const other = await adoptTestExtension(fixture, '设备乙组', archive)
  await team.upload()
  const session = await fixture.json('GET', '/api/session')
  const observe = fixture.ctx.get('observeExtensionHost')
  const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
  fixture.closePeers(() => browser.close())
  async function ownerPage(viewport) {
    const page = await browser.newPage({ locale: 'zh-CN', viewport })
    const login = await page.request.post(fixture.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.ok(login.ok())
    return page
  }
  const page = await ownerPage({ width: 1280, height: 880 })
  const settings =
    fixture.base +
    '/#settings?section=extensions&extensionOwner=' +
    team.team.id +
    '&extension=' +
    team.selection.resourceId
  await page.goto(settings, { waitUntil: 'domcontentloaded' })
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
  function open(receipt, restore = false, hotReload = true) {
    return openExtensionSandbox(
      { imageId, installationId, socketPath },
      { selection: team.selection, archive, hotReload, restore },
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
  await page.goto(settings, { waitUntil: 'domcontentloaded' })
  await state('已启用').waitFor()
  await running.close()
  const cold = await open(grant.receipt, true, false)
  handles.push(cold)
  let uses = 0
  const entry = { open: () => ({ uses: ++uses }), call: () => ({ uses: ++uses }) }
  await observe(session, grant.receipt, cold.observation, { entry, setEnabled: cold.setEnabled })
  const link = page.getByRole('link', { name: '打开扩展', exact: true })
  await link.waitFor()
  const use = await link.getAttribute('href')
  assert.deepEqual(await fixture.json('GET', use), { uses: 1 })
  assert.deepEqual(await fixture.json('POST', use, {}), { uses: 2 })
  const peer = await ownerPage({ width: 390, height: 844 })
  await peer.goto(settings, { waitUntil: 'domcontentloaded' })
  const peerLink = peer.getByRole('link', { name: '打开扩展', exact: true })
  await peerLink.waitFor()
  const previousAddress = await peerLink.getAttribute('href')
  assert.equal(previousAddress, use)
  await page.getByRole('button', { name: '停用', exact: true }).click()
  await link.waitFor({ state: 'detached' })
  await state('已停用 · 重启后生效').waitFor()
  await state('运行中').waitFor()
  assert.equal((await cold.observation.readStatus()).restartRequired, true)
  for (const method of ['GET', 'POST']) assert.equal((await fixture.api(method, use)).status, 409)
  await peer.getByText('已停用 · 重启后生效', { exact: true }).waitFor()
  await peer
    .locator('dd')
    .filter({ hasText: /^运行中$/u })
    .waitFor()
  assert.equal(await peerLink.count(), 0)
  for (const method of ['GET', 'POST']) {
    const stale = await peer.request.fetch(new URL(previousAddress, fixture.base).href, { method })
    assert.equal(stale.status(), 409)
  }
  await peer.close()
  assert.equal(uses, 2)
  const detail = await fixture.json('GET', team.base)
  assert.equal(detail.permission.level, 'run')
  assert.equal(detail.entry, null)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await state('已停用 · 重启后生效').waitFor()
  await state('运行中').waitFor()
  assert.equal(await link.count(), 0)
  if (process.env.TELOA_UI_EVIDENCE) {
    await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
    const stateList = page.locator('dl').filter({ has: state('已停用 · 重启后生效') })
    await stateList.screenshot({
      path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-extension-restart-pending.png'),
      animations: 'disabled',
    })
  }
  const held = fixture.holdSuccessfulResponses('GET', team.base)
  try {
    await page
      .getByRole('region', { name: '团队扩展', exact: true })
      .getByRole('button', { name: '刷新', exact: true })
      .press('Enter')
    await held.received
    await state('待核对').waitFor()
    await state('已停用 · 重启后生效').waitFor({ state: 'detached' })
  } finally {
    held.release()
  }
  await state('已停用 · 重启后生效').waitFor()
  // A real restart under the same grant must resolve the pending state seen by this open page.
  const beforeRecovery = await cli(
    'exec',
    cold.containerId,
    'cat',
    '/var/lib/teloa/extension/fixture-log',
  )
  await recoverExtensionState({
    cli,
    installation: installationId,
    socketPath,
    directory,
    host: cold,
  })
  await assert.rejects(open(prepare, true))
  assert.deepEqual(await containers(), [])
  const restarted = await open(grant.receipt, true, false)
  handles.push(restarted)
  const recoveredLog = await cli(
    'exec',
    restarted.containerId,
    'cat',
    '/var/lib/teloa/extension/fixture-log',
  )
  assert.ok(recoveredLog.startsWith(beforeRecovery))
  assert.deepEqual(
    recoveredLog.split('\n').filter((line) => line === 'started'),
    beforeRecovery.split('\n').filter((line) => line === 'started'),
  )
  await observe(session, grant.receipt, restarted.observation, {
    entry,
    setEnabled: restarted.setEnabled,
  })
  await state('未启用').waitFor()
  await state('未运行').waitFor()
  assert.equal(await link.count(), 0)
  assert.equal((await fixture.api('GET', use)).status, 409)
  assert.equal((await fixture.api('POST', use, {})).status, 409)
  assert.equal(uses, 2)

  await page.getByRole('button', { name: '启用', exact: true }).click()
  await state('已启用 · 重启后生效').waitFor()
  await state('未运行').waitFor()
  assert.equal(await link.count(), 0)
  await restarted.close()
  const enabled = await open(grant.receipt, true, false)
  handles.push(enabled)
  await observe(session, grant.receipt, enabled.observation, {
    entry,
    setEnabled: enabled.setEnabled,
  })
  await state('已启用').waitFor()
  await state('运行中').waitFor()
  await link.waitFor()
  await page.goto(fixture.base + '/#market?type=plugin', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '安装与维护', exact: true }).press('Enter')
  await page.getByRole('button', { name: /设备交接组.*运行中/ }).waitFor()
  await fixture.json('POST', team.path, team.command('none', 1))
  await page.getByRole('button', { name: /设备交接组.*待核对/ }).waitFor()
  const newGrant = await fixture.json('POST', team.path, team.command('prepare', 2))
  const deadline = Date.now() + 30000
  while ((await containers()).includes(enabled.containerId) && Date.now() < deadline)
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
