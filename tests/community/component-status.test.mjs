import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { nodeComponents } from '../../packages/teloa/protocol/lib/index.js'
import {
  chatCapability,
  componentReportCapability,
  publicIdentity,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { until } from './compose-project.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

const path = '/api/deployment/components'
const adapter = createRequire(
  new URL('../../packages/teloa/node-dsh-adapter/package.json', import.meta.url),
)
const manifest = (name) => {
  const { name: id, version } = adapter(name)
  return { name: id, version }
}
const expectedRuntime = {
  adapter: manifest('./package.json'),
  engine: manifest('@deepseek-ai/dsh/package.json'),
}
const synthetic = {
  nodeVersion: '0.9.0-test',
  runtime: {
    adapter: { name: 'example-adapter', version: '1.4.0' },
    engine: { name: 'example-engine', version: '2.3.0' },
  },
}
const nodeId = (f) => f.pairing.binding.nodeId
const read = (f) => f.json('GET', path)
async function sample(f, id, accept) {
  return until(
    async () => (await read(f)).targets.find((v) => v.nodeId === id),
    (r) => r && accept(r),
    'component report',
    10000,
  )
}
async function teamNode(f) {
  const team = await recordTeam(f.json, '组件核对组')
  const key = generateKeyPairSync('ed25519').privateKey
  const pairing = await f.json('POST', '/api/nodes', {
    nodeKey: publicIdentity(key),
    teamId: team.id,
  })
  return { team, key, pairing }
}
test(
  'component status follows the live Cordis scope and the paired Node that actually sent each report',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t)
    const cleanups = []
    f.closePeers(async () => {
      for (const cleanup of cleanups.reverse()) await cleanup()
    })
    assert.equal((await fetch(f.base + path)).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + randomUUID())).status, 403)
    const initial = await read(f)
    const state = async (name) =>
      (await read(f)).platform.modules.find((m) => m.name === name)?.state
    assert.deepEqual(
      initial.targets.map((n) => [n.nodeId, n.observation]),
      [[nodeId(f), null]],
    )
    assert.equal(initial.platform.framework.name, 'cordis')
    assert.equal(await state('storage'), 'active')
    assert.equal(await state('workbench'), 'unregistered')
    const add = () =>
      f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    const first = add()
    await f.ctx.lifecycle.flush()
    assert.equal(await state('workbench'), 'active')
    first.dispose()
    await f.ctx.lifecycle.flush()
    assert.equal(await state('workbench'), 'unregistered')
    add()
    await f.ctx.lifecycle.flush()
    assert.equal(await state('workbench'), 'active')
    const driver = createDshDriver({
      home: join(f.dir, 'engine'),
      workspace: f.dir,
      modelKey: async () => {
        throw Error('Inventory must not request model credentials')
      },
    })
    const local = new TeloaNode(f.journal, f.pairing, driver)
    const connected = local.connect(f.endpoint)
    cleanups.push(async () => {
      await local.stop()
      await connected
    })
    const current = await sample(f, nodeId(f), (n) => n.observation?.current)
    assert.deepEqual(current.observation.components.runtime, expectedRuntime)
    assert.equal(current.online, true)
    const timestamp = current.observation.at
    await local.stop()
    await connected
    const offline = await sample(f, nodeId(f), (n) => !n.online)
    assert.equal(offline.observation.current, false)
    assert.equal(offline.observation.at, timestamp)
    const legacy = await openPeer(f.endpoint, f.pairing, f.journal.key)
    cleanups.push(() => legacy.stop())
    const again = await sample(f, nodeId(f), (n) => n.online)
    assert.equal(again.observation.current, false)
    legacy.send({ type: 'componentReport', components: synthetic })
    const [code] = await legacy.closed
    assert.equal(code, 1008)
    assert.deepEqual(
      (await sample(f, nodeId(f), (n) => !n.online)).observation.components.runtime,
      expectedRuntime,
    )
    const unidentified = new TeloaNode(f.journal, f.pairing, async () => 'unused')
    const reconnect = unidentified.connect(f.endpoint)
    cleanups.push(async () => {
      await unidentified.stop()
      await reconnect
    })
    const replacement = await sample(f, nodeId(f), (n) => n.observation?.current)
    assert.equal(replacement.observation.components.runtime, null)
    const other = await teamNode(f)
    const peer = await openPeer(f.endpoint, other.pairing, other.key, {
      capabilities: [chatCapability, componentReportCapability],
    })
    cleanups.push(() => peer.stop())
    peer.send({ type: 'componentReport', components: synthetic })
    const otherReport = await sample(f, other.pairing.binding.nodeId, (n) => n.observation?.current)
    assert.equal(otherReport.teamId, other.team.id)
    assert.deepEqual(otherReport.observation.components, synthetic)
    assert.notEqual(otherReport.environmentId, current.environmentId)
    assert.ok(
      !nodeComponents.safeParse({ ...synthetic, environmentPath: '/private/example' }).success,
    )
    assert.ok(!JSON.stringify(await read(f)).includes(f.dir))
    await f.json('DELETE', '/api/nodes/' + other.pairing.binding.nodeId)
    const revoked = await sample(f, other.pairing.binding.nodeId, (n) => n.revoked)
    assert.equal(revoked.online, false)
    assert.equal(revoked.observation.current, false)
  },
)

test(
  'Firefox keeps the selected environment while available, offline and legacy reports change',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t)
    const cleanups = []
    let browser
    f.closePeers(async () => {
      await browser?.close()
      for (const cleanup of cleanups.reverse()) await cleanup()
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const real = new TeloaNode(
      f.journal,
      f.pairing,
      createDshDriver({
        home: join(f.dir, 'engine'),
        workspace: f.dir,
        modelKey: async () => {
          throw Error('This read must not call a model')
        },
      }),
      undefined,
      { directory: f.dir, name: '测试电脑', kind: 'computer', platformHost: false },
    )
    const connected = real.connect(f.endpoint)
    cleanups.push(async () => {
      await real.stop()
      await connected
    })
    const target = await teamNode(f)
    const legacy = await openPeer(f.endpoint, target.pairing, target.key)
    cleanups.push(() => legacy.stop())
    browser = await firefox.launch()
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      colorScheme: 'light',
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(12000)
    const session = await openWorkbenchPage(
      page,
      f.base + '/#settings?section=general',
      'signed-in',
    )
    assert.equal(session.workspace.id, f.pairing.binding.workspaceId)
    await page.locator('[data-teloa-settings-page="general"]').waitFor()
    await page.locator('#settings-entry-plugins').click()
    const region = page.getByRole('region', { name: '组件状态' })
    const picker = region.getByRole('button', { name: '选择执行环境', exact: true })
    const choose = async (label) => {
      await picker.click()
      await page.getByRole('menuitem', { name: label }).click()
    }
    const engine = region.locator('[data-plugin-module="@deepseek-ai/dsh"]')
    await engine.getByRole('button').click()
    await engine.getByText(expectedRuntime.engine.version, { exact: true }).last().waitFor()
    await engine.getByText(nodeId(f), { exact: true }).waitFor()
    const search = region.getByRole('searchbox')
    await search.fill('storage')
    const storage = region.locator('[data-plugin-module="storage"]')
    await storage.getByRole('button').click()
    await storage.locator('dl').waitFor()
    assert.equal(await engine.count(), 0)
    await search.fill('')
    await choose(/组件核对组/)
    await region.getByText('尚无版本报告', { exact: true }).waitFor()
    assert.equal(await engine.count(), 0)
    const reporting = await openPeer(f.endpoint, target.pairing, target.key, {
      capabilities: [chatCapability, componentReportCapability],
    })
    cleanups.push(() => reporting.stop())
    reporting.send({ type: 'componentReport', components: synthetic })
    const teamEngine = region.locator('[data-plugin-module="example-engine"]')
    await teamEngine.getByRole('button', { name: /本次连接报告/ }).click()
    await teamEngine.getByText(target.pairing.binding.nodeId, { exact: true }).waitFor()
    await reporting.stop()
    await teamEngine.getByRole('button', { name: /上次报告/ }).waitFor()
    await region.getByText(/离线.*上次报告/).waitFor()
    assert.ok((await picker.innerText()).includes('组件核对组'))
    await choose(/测试电脑/)
    await engine.getByRole('button', { name: /本次连接报告/ }).click()
    for (const [width, height, suffix] of [
      [1366, 900, 'desktop'],
      [390, 844, 'narrow'],
    ]) {
      await page.setViewportSize({ width, height })
      await engine.locator('dl').waitFor()
      await page.waitForFunction(() => {
        const selected = globalThis.document.querySelector('#settings-entry-plugins')
        const item = selected?.getBoundingClientRect(),
          nav = selected?.closest('nav')?.getBoundingClientRect()
        return !!nav && item.left >= nav.left - 1 && item.right <= nav.right + 1
      })
      assert.ok(await region.locator('[data-plugin-module="@deepseek-ai/dsh"]').isVisible())
      const overflow = await region.evaluate((el) => el.scrollWidth - el.clientWidth)
      assert.ok(overflow <= 2, 'Component settings must fit narrow viewports, overflow ' + overflow)
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await page.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-component-status-' + suffix + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    assert.deepEqual(errors, [])
  },
)
