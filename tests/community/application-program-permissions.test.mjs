import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { application, lockBytes, source } from './application-program-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'a team can recover its exact CLI program decision after another browser revokes it and after the environment is replaced',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const cli = application('cli'),
      stdio = application('mcp')
    const manifest = source([cli, stdio])
    const first = await recordTeam(f.json, '清点组', manifest),
      second = await recordTeam(f.json, '复点组', manifest)
    const pair = (teamId) =>
      f.json('POST', '/api/nodes', {
        teamId,
        nodeKey: publicIdentity(generateKeyPairSync('ed25519').privateKey),
      })
    function installed(team, key) {
      const resource = team.resources.find((r) => r.resource.key === key)
      const path = '/api/teams/' + team.id + '/applications/' + resource.id
      const program = resource.resource.definition.program
      return {
        resource,
        program,
        permissions: path + '/permissions',
        lock: path + '/versions/' + resource.versionId + '/locks/' + program.dependencyLock.sha256,
      }
    }
    const app = installed(first, cli.key),
      other = installed(second, cli.key),
      mcp = installed(first, stdio.key)
    const initial = await f.json('GET', app.permissions)
    assert.equal(initial.current, null)
    assert.equal(initial.nodeId, null)
    assert.deepEqual(initial.executionHost, {
      registration: 'unpaired',
      lastVerifiedReceiptAt: null,
    })
    assert.equal((await f.api('GET', app.permissions, undefined, '')).status, 401)
    assert.equal((await f.api('GET', app.permissions + '?asEmployee=' + randomUUID())).status, 403)
    const { binding } = await pair(first.id),
      { binding: otherBinding } = await pair(second.id)
    const selected = await f.json('GET', app.permissions)
    assert.deepEqual(selected, {
      ...initial,
      environmentId: binding.environmentId,
      nodeId: binding.nodeId,
      executionHost: { registration: 'unregistered', lastVerifiedReceiptAt: null },
    })
    assert.equal(selected.digest, app.resource.digest)
    const command = {
      requestId: randomUUID(),
      versionId: selected.versionId,
      digest: selected.digest,
      environmentId: binding.environmentId,
      nodeId: binding.nodeId,
      level: 'run',
      previousRevision: 0,
    }
    assert.equal((await f.api('POST', app.permissions, command)).status, 409)
    assert.equal(
      (await f.api('POST', app.permissions + '?asEmployee=' + randomUUID(), command)).status,
      403,
    )
    assert.equal(
      (await f.api('POST', app.permissions, { ...command, level: 'prepare' })).status,
      422,
    )
    const browser = await firefox.launch()
    f.closePeers(() => browser.close())
    const pages = []
    for (const width of [1366, 390]) {
      const page = await browser.newPage({ locale: 'zh-CN', viewport: { width, height: 844 } })
      assert.ok(
        (
          await page.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      pages.push(page)
    }
    async function upload(item) {
      const res = await pages[0].request.put(f.base + item.lock, {
        headers: { 'content-type': 'application/octet-stream' },
        data: lockBytes(item.program),
      })
      assert.equal(res.status(), 200)
    }
    await upload(app)
    for (const change of [
      { digest: app.program.dependencyLock.sha256 },
      { versionId: mcp.resource.versionId },
      { environmentId: otherBinding.environmentId },
      { nodeId: otherBinding.nodeId },
    ])
      assert.equal((await f.api('POST', app.permissions, { ...command, ...change })).status, 409)
    await Promise.all(
      pages.map((page) =>
        page.goto(
          f.base +
            '/#employees?' +
            new URLSearchParams({ team: first.id, resource: app.resource.id }),
          { waitUntil: 'domcontentloaded' },
        ),
      ),
    )
    const [desktop, narrow] = pages.map((page) =>
      page.getByRole('region', { name: '程序运行许可', exact: true }),
    )
    await desktop.getByRole('combobox').selectOption('run')
    await desktop.getByText(selected.digest, { exact: true }).waitFor()
    await desktop.getByText(binding.nodeId, { exact: true }).waitFor()
    const lost = f.dropNextResponse('POST', app.permissions)
    await desktop.getByRole('button', { name: '确认程序许可' }).click()
    assert.equal(await lost, 200)
    await narrow.getByText('当前程序已获运行许可。', { exact: true }).waitFor()
    const granted = (await f.json('GET', app.permissions)).current
    assert.equal(granted.level, 'run')
    assert.equal(granted.revision, 1)
    await narrow.getByRole('combobox').selectOption('none')
    await narrow.getByRole('button', { name: '确认程序许可' }).click()
    await narrow.getByText('当前程序需要运行许可。', { exact: true }).waitFor()
    await pages[0].reload({ waitUntil: 'domcontentloaded' })
    const lookup = app.permissions + '/' + granted.requestId
    const check = desktop.getByRole('button', { name: '核对原程序许可请求' })
    const proof = await f.json('GET', lookup)
    assert.equal(proof.requestId, granted.requestId)
    assert.equal(proof.teamId, first.id)
    assert.equal(proof.resourceId, app.resource.id)
    for (const invalid of [{}, { ...proof, resourceId: mcp.resource.id, receipt: null }]) {
      await pages[0].route(f.base + lookup, (route) => route.fulfill({ json: invalid }), {
        times: 1,
      })
      const read = pages[0].waitForResponse(f.base + lookup)
      await check.click()
      await read
      await desktop.getByText('内容已发生变化，请刷新后重试。', { exact: true }).waitFor()
      assert.equal(await desktop.getByRole('button', { name: '重试', exact: true }).count(), 0)
      await check.waitFor()
    }
    await check.click()
    await desktop
      .getByRole('status')
      .filter({ hasText: /当前程序已获运行许可。.*1/ })
      .waitFor()
    await desktop.getByText('当前程序需要运行许可。', { exact: true }).waitFor()
    const repeated = await f.json('POST', app.permissions, {
      ...command,
      requestId: granted.requestId,
    })
    assert.deepEqual(repeated.receipt, granted)
    assert.equal(repeated.current.level, 'none')
    assert.equal(repeated.current.revision, 2)
    assert.equal((await f.json('GET', other.permissions + '/' + granted.requestId)).receipt, null)
    assert.equal((await f.json('GET', mcp.permissions)).current, null)
    assert.equal((await f.json('GET', other.permissions)).current, null)
    const readiness = await f.json('GET', '/api/teams/' + first.id + '/readiness')
    assert.ok(
      readiness.resources.find((r) => r.id === app.resource.id).missing.includes('binding:program'),
    )
    await upload(mcp)
    const mcpDecision = await f.json('POST', mcp.permissions, {
      ...command,
      requestId: randomUUID(),
      versionId: mcp.resource.versionId,
      digest: mcp.resource.digest,
    })
    assert.equal(mcpDecision.current.level, 'run')
    await f.json('DELETE', '/api/nodes/' + binding.nodeId)
    const { binding: replacement } = await pair(first.id)
    const state = await f.json('GET', mcp.permissions)
    assert.equal(state.nodeId, replacement.nodeId)
    assert.equal(state.current, null)
    assert.deepEqual(
      (await f.json('GET', mcp.permissions + '/' + mcpDecision.receipt.requestId)).receipt,
      mcpDecision.receipt,
    )
  },
)
