import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import {
  canonicalJson,
  requestProof,
  sha256,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { NodeJournal, TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

function tool(name, fields = {}, title = name) {
  return {
    name,
    title,
    description: 'Read a synthetic instrument',
    inputSchema: { type: 'object', properties: fields },
    annotations: { readOnlyHint: true },
  }
}
async function instrumentService(t, secret) {
  let edition = 'initial',
    listPages = 0,
    toolCalls = 0
  let waiting, release
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + secret) {
      res.writeHead(401).end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' }).end()
      return
    }
    const chunks = []
    for await (const part of req) chunks.push(part)
    const rpc = JSON.parse(Buffer.concat(chunks))
    const json = (result) =>
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }))
    if (rpc.method === 'initialize') {
      json({
        protocolVersion: rpc.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'instrument', version: '1' },
      })
      return
    }
    if (rpc.method === 'notifications/initialized') {
      res.writeHead(202).end()
      return
    }
    if (rpc.method === 'tools/call') {
      toolCalls++
      json({ content: [{ type: 'text', text: 'reading' }] })
      return
    }
    if (rpc.method !== 'tools/list') {
      res.writeHead(400).end()
      return
    }
    listPages++
    if (edition === 'large') {
      json({ tools: [{ ...tool('manual.read'), description: 'index '.repeat(210000) }] })
      return
    }
    if (edition === 'oversize') {
      const second = !!rpc.params?.cursor
      json({
        tools: [
          { ...tool(second ? 'large.second' : 'large.first'), description: 'x'.repeat(2200000) },
        ],
        ...(second ? {} : { nextCursor: 'second' }),
      })
      return
    }
    if (!rpc.params?.cursor) {
      json({
        tools: [tool('meter.read', {}, edition === 'new' ? 'Current reading' : 'Reading')],
        nextCursor: 'second',
      })
      return
    }
    if (edition === 'partial') {
      res.writeHead(503).end()
      return
    }
    if (edition === 'cycle') {
      json({ tools: [], nextCursor: 'second' })
      return
    }
    if (edition === 'hold') {
      waiting.resolve()
      await release.promise
      json({ tools: [tool('outdated.method')] })
      return
    }
    const notes =
      edition === 'new' ? tool('Notes_Read', { channel: { type: 'string' } }) : tool('Notes_Read')
    json({ tools: [notes, tool(edition === 'new' ? 'reading.extra' : 'reading.retired')] })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    release?.resolve()
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  })
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/mcp',
    set(value) {
      edition = value
    },
    pause() {
      edition = 'hold'
      waiting = Promise.withResolvers()
      release = Promise.withResolvers()
      return { waiting: waiting.promise, release: release.resolve }
    },
    counts: () => ({ listPages, toolCalls }),
  }
}

async function instrumentPackage() {
  const manifest = JSON.parse(
    await readFile('team-packages/teams/teloa/security-operations/1.0.0/team.json', 'utf8'),
  )
  const item = {
    source: 'readings',
    key: 'instrument',
    version: '1.0.0',
    kind: 'application',
    title: '远程仪表',
    description: '合成读数',
    dependencies: [],
    definition: {
      transport: 'mcp',
      mcpTransport: 'streamable-http',
      authentication: 'bearer',
      tools: [],
    },
  }
  manifest.resources.push(item)
  return { kind: 'file', document: JSON.stringify(manifest) }
}

test(
  'a listening team can verify a new remote MCP inventory through its existing pairing',
  { timeout: 65000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const secret = 'synthetic-instrument-' + randomUUID()
    const instrument = await instrumentService(t, secret)
    const team = await recordTeam(f.json, '只监听的表计', await instrumentPackage())
    const application = team.resources.find((r) => r.resource.key === 'instrument').id
    const root = '/api/teams/' + team.id
    const view = root + '/applications/' + application + '/mcp-tools'
    const journal = new NodeJournal(':memory:')
    const owner = await activateTeamEmployee(f.json, team, f.endpoint, journal.key)
    await owner.peer.stop()
    const node = new TeloaNode(journal, owner.pairing, async () => {
      throw Error('inventory discovery must not start an agent')
    })
    const parts = []
    const firstRead = Promise.withResolvers(),
      release = Promise.withResolvers()
    const serve = node.serveInventoryPart.bind(node)
    node.serveInventoryPart = async (id, part, request, response) => {
      if (request.headers['x-teloa-proof']) {
        parts.push({ id, part })
        if (parts.length === 1) {
          firstRead.resolve(request.url)
          await release.promise
        }
      }
      return serve(id, part, request, response)
    }
    const ready = Promise.withResolvers()
    const listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
      onReady: ready.resolve,
    })
    f.closePeers(async () => {
      release.resolve()
      await node.stop()
      await listener.close()
      journal.close()
    })
    await f.json('PUT', '/api/nodes/' + owner.pairing.binding.nodeId + '/connection', {
      endpoint: listener.endpoint.href,
    })
    await ready.promise
    assert.equal((await f.json('GET', view)).supported, true)
    const credential = await f.json('POST', '/api/credentials', {
      name: '仪表清单',
      teamId: team.id,
      value: secret,
    })
    const connection = await f.json('POST', '/api/accounts', {
      kind: 'connection',
      teamId: team.id,
      name: '仪表',
      settings: { url: instrument.url, secret: { mode: 'platform', credentialId: credential.id } },
    })
    await f.json('PUT', root + '/resources/' + application + '/bindings', {
      type: 'connection',
      reference: connection.id,
    })
    async function verify(state) {
      const request = { requestId: randomUUID() }
      const { id } = await f.json('POST', view + '/checks', request)
      const result = await until(
        () => f.json('GET', view),
        (r) => r.lastCheck?.id === id && r.lastCheck.state === state,
        'paired instrument inventory',
      )
      assert.equal((await f.json('POST', view + '/checks', request)).id, id)
      return result
    }
    instrument.set('large')
    const verifying = verify('complete')
    const origin = new URL(listener.endpoint)
    origin.protocol = 'http:'
    let partUrl
    try {
      const path = await Promise.race([
        firstRead.promise,
        verifying.then(() => {
          throw Error('missing catalog transfer')
        }),
      ])
      partUrl = new URL(path, origin)
      const unsigned = await fetch(partUrl)
      assert.equal(unsigned.status, 403)
      assert.equal(await unsigned.text(), '')
    } finally {
      release.resolve()
    }
    const received = await verifying
    await until(
      async () => {
        const response = await fetch(partUrl)
        await response.body?.cancel()
        return response.status
      },
      (status) => status === 404,
      'the acknowledged inventory is no longer served',
    )
    assert.equal(received.tools.length, 1)
    assert.equal(received.tools[0].name, 'manual.read')
    assert.equal(received.tools[0].definition.description, 'index '.repeat(210000))
    assert.deepEqual(
      parts.filter((p) => p.id === received.lastCheck.id).map((p) => p.part),
      [0, 1, 2, 3, 4],
    )
    assert.equal(instrument.counts().listPages, 1)
    instrument.set('partial')
    const partial = await verify('failed')
    assert.ok(partial.lastCheck.reason)
    assert.equal(partial.verifiedAt, received.verifiedAt)
    assert.deepEqual(
      partial.tools.map((item) => item.digest),
      received.tools.map((item) => item.digest),
    )
    assert.equal(instrument.counts().toolCalls, 0)
  },
)

test(
  'the paired team Node discovers paginated MCP tools and preserves or revokes only the affected grants',
  { timeout: 95000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      secret = 'synthetic-instrument-' + randomUUID()
    const instrument = await instrumentService(t, secret)
    const source = await instrumentPackage()
    const a = await recordTeam(f.json, '表计甲', source),
      b = await recordTeam(f.json, '表计乙', source)
    const app = a.resources.find((r) => r.resource.key === 'instrument').id,
      appB = b.resources.find((r) => r.resource.key === 'instrument').id
    const root = '/api/teams/' + a.id,
      view = root + '/applications/' + app + '/mcp-tools',
      checks = view + '/checks'
    const read = () => f.json('GET', view)
    const verify = async (state) => {
      const { id } = await f.json('POST', checks, { requestId: randomUUID() })
      return until(
        read,
        (r) => r.lastCheck?.id === id && r.lastCheck.state === state,
        'MCP check ' + state,
        16000,
      )
    }
    assert.equal((await f.api('GET', view, undefined, '')).status, 401)
    assert.equal(
      (await f.api('GET', '/api/teams/' + b.id + '/applications/' + app + '/mcp-tools')).status,
      404,
    )
    const journal = new NodeJournal(':memory:')
    let node, connection, legacy, browser
    f.closePeers(async () => {
      try {
        await browser?.close()
        await legacy?.stop()
        await node?.stop()
        await connection
      } finally {
        journal.close()
      }
    })
    const enabled = await activateTeamEmployee(f.json, a, f.endpoint, journal.key)
    legacy = enabled.peer
    const credential = await f.json('POST', '/api/credentials', {
      name: '设备读取',
      teamId: a.id,
      value: secret,
    })
    const connect = async (title, source) =>
      f.json('POST', '/api/accounts', {
        teamId: a.id,
        kind: 'connection',
        name: title,
        settings: { url: instrument.url, secret: source },
      })
    const conn = await connect('设备连接', { mode: 'platform', credentialId: credential.id })
    const bind = (account) =>
      f.json('PUT', root + '/resources/' + app + '/bindings', {
        type: 'connection',
        reference: account,
      })
    await bind(conn.id)
    const older = await verify('failed')
    assert.equal(older.lastCheck.reason, 'mcp_node_update_required')
    assert.equal(instrument.counts().listPages, 0)
    await legacy.stop()
    legacy = undefined
    node = new TeloaNode(journal, enabled.pairing, async () => {
      throw Error('inventory must not start an agent')
    })
    const start = async () => {
      const ready = Promise.withResolvers()
      connection = node.connect(f.endpoint, ready.resolve)
      void connection.catch(() => {})
      await Promise.race([connection, ready.promise])
    }
    await start()
    const employee = enabled.employee.id,
      employeeRoot = root + '/employees/' + employee
    const account = (await f.json('GET', root + '/accounts')).accounts.find(
      (x) => x.kind === 'account',
    )
    const selected = (inventory, name) => ({
      applicationId: app,
      accountId: account.id,
      tool: name,
      mcp: {
        connectionId: inventory.connectionId,
        nodeId: inventory.nodeId,
        digest: inventory.tools.find((x) => x.name === name).digest,
      },
    })
    const check = (body) => f.api('POST', employeeRoot + '/tools/check', body)
    const grant = (body) => f.api('POST', employeeRoot + '/grants', body)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    browser = await firefox.launch()
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
    })
    const page = await context.newPage()
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const marketUrl = f.base + '/#market?type=all&q=' + encodeURIComponent('表计甲')
    const publishedList = () =>
      page.waitForResponse(
        (response) =>
          response.url() === f.base + '/api/mcp-applications' &&
          response.request().method() === 'GET',
      )
    const [listResponse] = await Promise.all([
      publishedList(),
      openWorkbenchPage(page, marketUrl, 'signed-in'),
    ])
    assert.equal(
      listResponse.status(),
      200,
      'the workbench received its team application directory',
    )
    const directory = (await listResponse.json()).items
    for (const [teamId, applicationId] of [
      [a.id, app],
      [b.id, appB],
    ])
      assert.ok(
        directory.some((item) => item.teamId === teamId && item.applicationId === applicationId),
      )
    const teamLink = page.getByRole('link', { name: /远程仪表.*表计甲/u })
    await teamLink.waitFor()
    assert.equal(
      new URLSearchParams((await teamLink.getAttribute('href')).split('?')[1]).get(
        'mcpApplication',
      ),
      app,
    )
    // A failed directory read must remain recoverable in the same filtered view.
    await page.route(
      '**/api/mcp-applications',
      (route) =>
        route.fulfill({
          status: 503,
          json: { error: 'synthetic_directory_unavailable' },
        }),
      { times: 1 },
    )
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
    const error = page.getByRole('alert').filter({ hasText: 'synthetic_directory_unavailable' })
    await error.waitFor()
    assert.equal(await teamLink.count(), 0)
    const [retried] = await Promise.all([publishedList(), error.getByRole('button').click()])
    assert.equal(retried.status(), 200)
    await teamLink.click()
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q'), '表计甲')
    await page.getByRole('button', { name: '测试连接' }).click()
    await page.locator('li').getByText('Notes_Read', { exact: true }).waitFor()
    const first = await read()
    assert.deepEqual(
      first.tools.map((t) => t.name),
      ['Notes_Read', 'meter.read', 'reading.retired'],
    )
    assert.equal(first.lastCheck.state, 'complete')
    assert.ok(!JSON.stringify(first).includes(secret))
    assert.equal(instrument.counts().listPages, 2)
    assert.equal((await check(selected(first, 'meter.read'))).status, 403)
    assert.equal(
      (await grant({ applicationId: app, accountId: account.id, tool: 'meter.read' })).status,
      409,
    )
    const at = '/api/teams/' + b.id + '/applications/' + appB + '/mcp-tools'
    assert.equal((await f.json('GET', at)).verifiedAt, null)
    const teamPage = await context.newPage()
    const resourceUrl = (teamId, resourceId) =>
      f.base + '/#employees?' + new URLSearchParams({ team: teamId, resource: resourceId })
    const resource = teamPage
      .locator('section')
      .filter({
        has: teamPage.getByRole('heading', { name: '远程仪表', exact: true, level: 3 }),
      })
      .last()
    const [prepared] = await Promise.all([
      teamPage.waitForResponse(
        (reply) => reply.url() === f.base + view && reply.request().method() === 'GET',
      ),
      openWorkbenchPage(teamPage, resourceUrl(a.id, app), 'signed-in'),
    ])
    assert.equal(prepared.status(), 200)
    const selectedInventory = await prepared.json()
    assert.equal(selectedInventory.lastCheck?.id, first.lastCheck.id)
    assert.equal(selectedInventory.online, true)
    await resource.getByText('已连接', { exact: true }).waitFor()
    assert.equal(
      (
        await teamPage
          .getByRole('listitem')
          .filter({
            has: teamPage.getByRole('button', { name: '远程仪表', exact: true }),
          })
          .innerText()
      )
        .replace(/\s+/gu, ' ')
        .trim(),
      '远程仪表 · 已配置',
    )
    const direct = await f.api('POST', '/node/mcp-checks/' + first.lastCheck.id + '/result', {
      state: 'complete',
      tools: [],
    })
    assert.equal(direct.status, 403)
    const verifiedId = first.lastCheck.id
    const resultPath = '/node/mcp-checks/' + verifiedId + '/result'
    async function receipt(tools) {
      const body = canonicalJson({ state: 'complete', tools })
      const response = await fetch(f.base + resultPath, {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          'x-teloa-proof': requestProof(journal.key, verifiedId, 'POST', resultPath, sha256(body)),
        },
      })
      await response.body?.cancel()
      return response.status
    }
    assert.equal(await receipt(first.tools), 200)
    const altered = structuredClone(first.tools)
    altered[0].definition.description = 'Another definition'
    assert.equal(await receipt(altered), 422)
    altered[0].digest = sha256(canonicalJson({ name: altered[0].name, ...altered[0].definition }))
    assert.equal(await receipt(altered), 409)
    await page.goto(f.base + '/#employees?' + new URLSearchParams({ team: a.id, employee }))
    const uiApp = page.getByLabel('应用', { exact: true }),
      uiTool = page.getByLabel('工具', { exact: true })
    const approve = page.getByRole('button', { name: '授予工具权限' })
    await uiApp.selectOption(app)
    await uiTool.selectOption('meter.read')
    await page.getByLabel('调用账号', { exact: true }).selectOption(account.id)
    async function confirmSelected(press = () => approve.click()) {
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().endsWith(employeeRoot + '/grants') && r.request().method() === 'POST',
        ),
        press(),
      ])
      assert.equal(response.status(), 200)
      return response.request().postDataJSON()
    }
    const rechecking = f.holdSuccessfulResponses('GET', view)
    try {
      await Promise.all([
        page.waitForRequest((request) => request.url() === f.base + view),
        page.evaluate(() => globalThis.dispatchEvent(new Event('focus'))),
      ])
      await until(
        rechecking.count,
        (count) => count > 0,
        'the selected MCP inventory is being checked',
      )
      assert.equal(await uiTool.inputValue(), 'meter.read')
      assert.equal(await approve.isEnabled(), true)
      const recorded = await confirmSelected(async () => {
        const narrow = page.viewportSize()
        const point = await pressMouseOn(page, approve)
        try {
          await page.setViewportSize({ width: 1366, height: narrow.height })
          await until(
            () =>
              approve.evaluate(
                (button, at) =>
                  !button.contains(button.ownerDocument.elementFromPoint(at.clientX, at.clientY)),
                point,
              ),
            Boolean,
            'the tool grant button moves before the pointer is released',
            5000,
          )
        } finally {
          await page.mouse.up()
          await page.setViewportSize(narrow)
        }
      })
      assert.deepEqual(recorded, selected(first, 'meter.read'))
    } finally {
      rechecking.release()
    }
    for (const name of ['Notes_Read', 'reading.retired'])
      assert.equal((await grant(selected(first, name))).status, 200)
    for (const name of first.tools.map((t) => t.name))
      assert.equal((await check(selected(first, name))).status, 200)
    await uiTool.selectOption('Notes_Read')
    instrument.set('partial')
    const partial = await verify('failed')
    assert.equal(partial.lastCheck.reason, 'mcp_inventory_incomplete')
    assert.equal(partial.verifiedAt, first.verifiedAt)
    assert.deepEqual(partial.tools, first.tools)
    await resource.getByText('工具清单未取全，保留上次核对结果。', { exact: true }).waitFor()
    assert.equal(await resource.locator('time').getAttribute('datetime'), first.verifiedAt)
    assert.equal((await check(selected(first, 'Notes_Read'))).status, 200)
    instrument.set('cycle')
    assert.equal((await verify('failed')).lastCheck.reason, 'mcp_inventory_incomplete')
    instrument.set('oversize')
    assert.deepEqual((await verify('failed')).tools, first.tools)
    const previous = instrument.pause()
    await f.json('POST', checks, { requestId: randomUUID() })
    await previous.waiting
    instrument.set('new')
    const updated = await verify('complete')
    previous.release()
    await resource.getByText('已连接', { exact: true }).waitFor()
    assert.deepEqual(updated.changes, {
      added: ['reading.extra'],
      changed: ['Notes_Read'],
      removed: ['reading.retired'],
    })
    assert.equal((await check(selected(first, 'meter.read'))).status, 200)
    assert.equal((await check(selected(first, 'Notes_Read'))).status, 403)
    assert.equal((await check(selected(first, 'reading.retired'))).status, 409)
    assert.equal((await check(selected(updated, 'reading.extra'))).status, 403)
    assert.equal((await grant(selected(first, 'Notes_Read'))).status, 409)
    await page.getByText('工具定义或连接已变更，请重新选择工具。', { exact: true }).waitFor()
    assert.equal(await uiTool.inputValue(), '')
    assert.equal(await approve.isDisabled(), true)
    await uiTool.selectOption('Notes_Read')
    await page.getByText('查看工具定义', { exact: true }).click()
    assert.match(await page.locator('details[open] pre').innerText(), /"channel"/u)
    await confirmSelected()
    assert.equal((await check(selected(updated, 'Notes_Read'))).status, 200)
    assert.deepEqual((await read()).tools, updated.tools)
    const repeat = { requestId: randomUUID() }
    const responses = await Promise.all([
      f.json('POST', checks, repeat),
      f.json('POST', checks, repeat),
    ])
    assert.equal(responses[0].id, responses[1].id)
    await until(
      read,
      (r) => r.lastCheck.id === responses[0].id && r.lastCheck.state === 'complete',
      'one repeated check',
    )
    const variable = 'TELOA_TEST_MCP_' + randomUUID().replaceAll('-', '').toUpperCase()
    t.after(() => {
      delete process.env[variable]
    })
    const missing = await connect('本机环境凭据', { mode: 'environment', variable })
    await bind(missing.id)
    assert.equal((await read()).verifiedAt, null)
    assert.equal((await verify('failed')).lastCheck.reason, 'runtime_credential_missing')
    process.env[variable] = secret
    const environment = await verify('complete')
    assert.equal(environment.connectionId, missing.id)
    assert.equal((await check(selected(environment, 'Notes_Read'))).status, 403)
    const absent = await connect('未配置凭据', { mode: 'none' })
    await bind(absent.id)
    const count = instrument.counts().listPages
    assert.equal((await verify('failed')).lastCheck.reason, 'runtime_credential_missing')
    assert.equal(instrument.counts().listPages, count)
    await bind(conn.id)
    const restored = await verify('complete')
    assert.equal((await check(selected(restored, 'meter.read'))).status, 403)
    await node.stop()
    await connection
    await resource.getByText('团队环境离线，当前工具状态未知。', { exact: true }).waitFor()
    assert.equal(await resource.locator('time').getAttribute('datetime'), restored.verifiedAt)
    await teamPage.goto(resourceUrl(b.id, appB))
    await resource.getByText('团队环境离线，当前工具状态未知。', { exact: true }).waitFor()
    assert.equal(await resource.locator('time').count(), 0)
    const offline = await verify('failed')
    assert.equal(offline.lastCheck.reason, 'node_offline')
    assert.deepEqual(offline.tools, restored.tools)
    assert.equal(instrument.counts().toolCalls, 0)
  },
)

test('changing a team MCP connection survives a rolled-back binding transaction', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(f.json, '仪表接入', await instrumentPackage())
  const app = team.resources.find((item) => item.resource.key === 'instrument').id
  const path = '/api/teams/' + team.id + '/resources/' + app + '/bindings'
  const connection = (name) =>
    f.json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'connection',
      name,
      settings: {
        url: 'https://example.invalid/mcp',
        secret: { mode: 'environment', variable: 'METER_API_TOKEN' },
      },
    })
  const original = await connection('原接入'),
    replacement = await connection('新接入')
  await f.json('PUT', path, { type: 'connection', reference: original.id })
  async function notices() {
    return (
      await f.ctx.database.pool.query(
        "SELECT count(*)::int AS count FROM workbench_changes WHERE change->>'kind'='mcpCatalogChanged' AND change->>'applicationId'=$1",
        [app],
      )
    ).rows[0].count
  }
  const before = await notices()
  async function whileAccountIsLocked(accountId, send) {
    let request
    await f.ctx.database.transaction(async (observer) => {
      await observer.query("SET LOCAL deadlock_timeout='10s'")
      await observer.query('SELECT id FROM team_accounts WHERE id=$1 FOR UPDATE', [accountId])
      request = send()
      await until(
        async () =>
          (
            await f.ctx.database.pool.query(
              "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) AND query LIKE '%FOR SHARE OF a'",
              [observer.processID],
            )
          ).rowCount,
        Boolean,
        'binding request holds the application and waits for the new account',
        10000,
      )
      await observer.query('SELECT id FROM team_resources WHERE id=$1 FOR SHARE', [app])
    })
    return request
  }
  const response = await whileAccountIsLocked(replacement.id, () =>
    f.api('PUT', path, { type: 'connection', reference: replacement.id }),
  )
  assert.equal(response.status, 200)
  assert.equal((await response.json()).accountId, replacement.id)
  assert.equal(await notices(), before + 1)
  assert.equal(
    (
      await f.ctx.database.pool.query(
        "SELECT account_id FROM team_resource_bindings WHERE resource_id=$1 AND kind='connection'",
        [app],
      )
    ).rows[0].account_id,
    replacement.id,
  )
  const settings = '/api/teams/' + team.id + '/applications/' + app + '/mcp-connection'
  const reviewed = await f.json('GET', settings)
  const change = {
    requestId: randomUUID(),
    expectedDigest: reviewed.digest,
    target: { kind: 'existing', id: original.id },
  }
  const confirmed = await whileAccountIsLocked(original.id, () => f.api('POST', settings, change))
  assert.equal(confirmed.status, 200)
  assert.deepEqual(await confirmed.json(), { connectionId: original.id })
  assert.deepEqual(await f.json('POST', settings, change), { connectionId: original.id })
  assert.equal((await f.json('GET', settings)).current.id, original.id)
  assert.equal(await notices(), before + 2)
})
