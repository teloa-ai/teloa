import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { mcpActionTarget } from './background/mcp-action-target.mjs'
import { until } from './compose-project.mjs'

test(
  'the market creates a portable remote app, confirms a team connection and invalidates stale impact reviews',
  { timeout: 135000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      { json, api } = f
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await recordTeam(json, '设备组甲'),
      b = await recordTeam(json, '设备组乙')
    const setup = await activateTeamEmployee(json, a, f.endpoint, f.journal.key)
    await setup.peer.stop()
    const node = new TeloaNode(f.journal, setup.pairing, async () => {
        throw Error('No model call expected')
      }),
      ready = Promise.withResolvers()
    const connection = node.connect(f.endpoint, ready.resolve)
    let browser
    f.closePeers(async () => {
      await browser?.close()
      await node.stop()
      await connection
    })
    await Promise.race([ready.promise, connection])
    const token = randomUUID(),
      target = await mcpActionTarget(t, token, randomUUID())
    const vault = (teamId, name) => json('POST', '/api/credentials', { teamId, name, value: token })
    const secret = await vault(a.id, '甲组目录凭据'),
      otherSecret = await vault(b.id, '乙组目录凭据')
    const resource = async (team) =>
      (await json('GET', '/api/teams/' + team)).resources.find(
        (x) => x.resource.key === 'notes-remote',
      )
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const dialog = page.getByRole('dialog')
    const primary = await json('POST', '/conversations/assistant', {})
    const primaryUrl = f.base + '/#conversation=' + primary.id
    // A second navigation arrives after the first render, before the shell subscribes to the URL.
    await page.addInitScript((target) => {
      const { location, history, HashChangeEvent, document, sessionStorage } = globalThis
      if (location.hash !== '#market?type=apps' || sessionStorage.getItem('startup-link-tested'))
        return
      const subscribe = globalThis.addEventListener
      globalThis.addEventListener = function (type, handler, options) {
        if (type === 'hashchange' && document.querySelector('main')) {
          globalThis.addEventListener = subscribe
          sessionStorage.setItem('startup-link-tested', '1')
          const oldURL = location.href
          history.pushState(null, '', target)
          globalThis.dispatchEvent(
            new HashChangeEvent('hashchange', { oldURL, newURL: location.href }),
          )
        }
        return subscribe.call(this, type, handler, options)
      }
    }, primaryUrl)
    await page.goto(f.base + '/#market?type=apps')
    const composer = page.locator('[data-composer-input]')
    await composer.fill('先核对今天的读数。')
    await page.goto(f.base + '/#market?type=apps&createMcp=1')
    const sentence = dialog.getByLabel('创建说明', { exact: true })
    await sentence.fill('我想为设备读数登记备注。')
    await dialog.getByRole('button', { name: '继续', exact: true }).click()
    await dialog.getByText('完整会话已有草稿，这里的草稿已保留。').waitFor()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.getByRole('button', { name: '继续', exact: true }).click()
    await dialog.getByRole('button', { name: '追加到原草稿' }).click()
    await page.waitForURL(primaryUrl)
    await until(
      () => composer.innerText(),
      (text) => text.includes('先核对今天的读数。') && text.includes('我想为设备读数登记备注。'),
      'both unsent descriptions',
    )
    assert.equal(
      (await json('GET', '/conversations/' + primary.id + '/messages')).messages.length,
      0,
    )
    await page.goto(f.base + '/#market?type=apps')
    async function fillDefinition() {
      await dialog.getByLabel('名称', { exact: true }).fill('设备备注')
      await dialog.getByLabel('资源标识', { exact: true }).fill('notes-remote')
      await dialog.getByLabel('用途说明', { exact: true }).fill('合成设备读数的备注')
      await dialog.getByLabel('认证方式', { exact: true }).selectOption('bearer')
      await dialog.getByRole('button', { name: '查看采用差异' }).click()
    }
    async function preview(team) {
      await page.getByRole('button', { name: '创建应用', exact: true }).click()
      await dialog.getByRole('button', { name: '制作可分享的应用模板' }).click()
      await dialog.getByRole('button', { name: '手动填写应用定义' }).click()
      await dialog.getByRole('button', { name: '团队采用', exact: true }).click()
      await dialog.getByLabel('选择团队', { exact: true }).selectOption(team)
      await fillDefinition()
      await dialog.getByRole('button', { name: '确认采用', exact: true }).waitFor()
    }
    await preview(a.id)
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    assert.equal(await resource(a.id), undefined)
    await preview(a.id)
    const apply = dialog.getByRole('button', { name: '确认采用', exact: true })
    const preparations = f.base + '/api/team-preparations'
    const writes = []
    page.on('request', (req) => {
      if (req.url() === preparations && req.method() === 'POST') writes.push(req.postDataJSON())
    })
    await page.route(preparations, (route) => route.abort('failed'), { times: 1 })
    await apply.click()
    await dialog.getByRole('alert').filter({ hasText: '请先核对上次提交' }).waitFor()
    assert.equal(writes.length, 1)
    assert.equal(await resource(a.id), undefined)
    const [missing] = await Promise.all([
      page.waitForResponse(preparations + '/requests/' + writes[0].requestId),
      apply.click(),
    ])
    assert.equal(missing.status(), 404)
    assert.equal((await missing.json()).error, 'preparation_request_not_found')
    await dialog.getByRole('button', { name: '设置连接' }).waitFor()
    assert.deepEqual(writes, [writes[0], writes[0]])
    const app = await resource(a.id),
      item = '/api/teams/' + a.id + '/applications/' + app.id,
      config = item + '/mcp-connection',
      catalog = item + '/mcp-tools',
      address = target.url('original')
    assert.equal(app.resource.definition.mcpTransport, 'streamable-http')
    assert.equal((await api('GET', config, undefined, '')).status, 401)
    assert.equal((await api('POST', config + '?asEmployee=' + setup.employee.id, {})).status, 403)
    assert.equal(await resource(b.id), undefined)
    const prepare = page.getByRole('button', { name: '设置连接', exact: true })
    const configure = async () => {
      await prepare.click()
      await dialog.getByLabel('配置团队连接', { exact: true }).waitFor()
    }
    await page.goto(f.base + '/#employees?' + new URLSearchParams({ team: a.id, resource: app.id }))
    await page.getByRole('heading', { name: app.resource.title, exact: true }).waitFor()
    assert.equal(await page.getByLabel('应用连接', { exact: true }).count(), 0)
    await page.getByRole('link', { name: '设置连接 · MCP', exact: true }).click()
    const accountsPath = '/api/teams/' + a.id + '/accounts'
    const savedAccount = await json('POST', '/api/accounts', {
      kind: 'connection',
      teamId: a.id,
      name: '甲组已有连接',
      settings: { url: address, secret: { mode: 'platform', credentialId: secret.id } },
    })
    const temporarilyUnavailable = async (path, error) => {
      const url = f.base + path
      const fail = (route) => route.fulfill({ status: 503, json: { error } })
      await page.route(url, fail)
      return () => page.unroute(url, fail)
    }
    const restoreVault = await temporarilyUnavailable(
      '/api/credentials',
      'fixture_vault_unavailable',
    )
    const restoreAccounts = await temporarilyUnavailable(
      accountsPath,
      'fixture_accounts_unavailable',
    )
    await configure()
    const addressInput = dialog.getByLabel('连接地址', { exact: true })
    await addressInput.fill(address)
    const retry = dialog.getByRole('button', { name: '重试', exact: true })
    await dialog.getByRole('alert').filter({ hasText: 'fixture_vault_unavailable' }).waitFor()
    await retry.focus({ timeout: 5000 })
    await restoreVault()
    await retry.press('Enter')
    await dialog
      .getByRole('option', { name: '甲组目录凭据', exact: true })
      .waitFor({ state: 'attached' })
    assert.equal(await addressInput.inputValue(), address)
    const method = dialog.getByLabel('配置团队连接', { exact: true })
    await method.selectOption('existing')
    await dialog.getByRole('alert').filter({ hasText: 'fixture_accounts_unavailable' }).waitFor()
    await retry.focus({ timeout: 5000 })
    await restoreAccounts()
    await retry.press('Enter')
    const accountSelect = dialog.getByLabel('选择已有连接', { exact: true })
    await accountSelect.selectOption({ label: '甲组已有连接 · ' + address })
    assert.equal(await accountSelect.inputValue(), savedAccount.id)
    await method.selectOption('new')
    assert.equal(await addressInput.inputValue(), address)
    assert.equal((await json('GET', config)).current, null)
    assert.equal(await dialog.getByRole('option', { name: '乙组目录凭据' }).count(), 0)
    await dialog
      .getByLabel('连接地址', { exact: true })
      .fill('https://example.invalid/mcp?credential=synthetic')
    await dialog.getByLabel('密钥存储', { exact: true }).selectOption(secret.id)
    await dialog.getByRole('button', { name: '核对连接变更' }).click()
    await dialog.getByRole('alert').filter({ hasText: 'HTTP' }).waitFor()
    await dialog.getByLabel('连接地址', { exact: true }).fill(address)
    await dialog.getByRole('button', { name: '核对连接变更' }).click()
    await dialog.getByRole('button', { name: '确认连接变更' }).waitFor()
    assert.equal((await json('GET', config)).current, null)
    assert.equal(target.requests(), 0)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      // Capture the portable definition on the other team separately from the local runtime address.
      const capture = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width: 390, height: 844 },
      })
      await capture.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
      await capture.goto(f.base + '/#market?type=apps&createMcp=1')
      const form = capture.getByRole('dialog')
      await form.getByLabel('创建说明', { exact: true }).fill('我想为设备读数登记备注。')
      await form.getByText('现在没有等你确认的东西。', { exact: true }).waitFor()
      await form.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-mcp-app-narrow.png'),
      })
      await capture.setViewportSize({ width: 1280, height: 880 })
      await form.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-mcp-app-desktop.png'),
      })
      await capture.close()
    }
    const posted = page.waitForRequest(
      (req) => req.url() === f.base + config && req.method() === 'POST',
    )
    await dialog.getByRole('button', { name: '确认连接变更' }).click()
    const request = (await posted).postDataJSON()
    await dialog.getByRole('button', { name: '测试连接' }).waitFor()
    const saved = await until(
      () => json('GET', config),
      (r) => !!r.current,
      'team connection',
    )
    const repeat = await json('POST', config, request)
    assert.equal(repeat.connectionId, saved.current.id)
    assert.equal(
      (await api('POST', config, { ...request, target: { kind: 'disconnect' } })).status,
      409,
    )
    const teamAccounts = async () =>
      (await json('GET', '/api/teams/' + a.id + '/accounts')).accounts
    assert.equal((await teamAccounts()).filter((r) => r.name === '设备备注').length, 1)
    assert.equal(target.requests(), 0)
    await dialog.getByRole('button', { name: '测试连接' }).click()
    await dialog.getByText('Append.Note', { exact: true }).waitFor()
    const tools = (await json('GET', catalog)).tools,
      grants = '/api/teams/' + a.id + '/employees/' + setup.employee.id + '/grants'
    assert.deepEqual((await json('GET', grants)).grants, [])
    const caller = (await teamAccounts()).find((x) => x.kind === 'account')
    await configure()
    await dialog.getByRole('button', { name: '断开连接' }).click()
    const oldReview = await json('GET', config)
    await json('POST', grants, {
      applicationId: app.id,
      accountId: caller.id,
      tool: target.names.lookup,
      mcp: {
        connectionId: saved.current.id,
        nodeId: setup.pairing.binding.nodeId,
        digest: tools.find((x) => x.name === target.names.lookup).digest,
      },
    })
    const stale = await api('POST', config, {
      expectedDigest: oldReview.digest,
      target: { kind: 'disconnect' },
      requestId: randomUUID(),
    })
    assert.equal(stale.status, 409)
    const confirm = dialog.getByRole('button', { name: '确认连接变更' })
    await dialog.getByRole('alert').filter({ hasText: '重新核对' }).waitFor()
    assert.ok(await confirm.isDisabled())
    assert.equal((await json('GET', config)).current.id, saved.current.id)
    await dialog.getByRole('button', { name: '取消预览' }).click()
    await dialog.getByRole('button', { name: '断开连接' }).click()
    await dialog.getByText(new RegExp(target.names.lookup)).last().waitFor()
    await dialog.getByRole('button', { name: '取消预览' }).click()
    const retained = await json('GET', config)
    assert.equal(retained.current.id, saved.current.id)
    assert.equal(retained.grants.length, 1)
    await dialog.getByRole('button', { name: '断开连接' }).click()
    await dialog.getByText(new RegExp(target.names.lookup)).last().waitFor()
    // Deliver the cleared inventory exactly between the press and release of the settings control.
    const inventoryRequested = Promise.withResolvers(),
      returnInventory = Promise.withResolvers()
    const holdInventory = async (route) => {
      inventoryRequested.resolve()
      await returnInventory.promise
      await route.continue().catch(() => {})
    }
    t.after(() => returnInventory.resolve())
    await page.route(f.base + catalog, holdInventory)
    assert.match(await dialog.innerText(), /变更后将收回这些员工授权/)
    await dialog.getByRole('button', { name: '确认连接变更' }).click()
    const disconnected = await until(
      () => json('GET', config),
      (r) => !r.current,
      'disconnected',
    )
    assert.deepEqual(disconnected.grants, [])
    assert.equal((await json('GET', catalog)).tools.length, 0)
    const foreign = await api('POST', config, {
      expectedDigest: disconnected.digest,
      requestId: randomUUID(),
      target: {
        kind: 'new',
        name: '拒绝跨团队',
        settings: { url: address, secret: { mode: 'platform', credentialId: otherSecret.id } },
      },
    })
    assert.equal(foreign.status, 403)
    assert.equal((await teamAccounts()).filter((r) => r.name === '拒绝跨团队').length, 0)
    assert.equal(
      (await api('GET', '/api/teams/' + b.id + '/applications/' + app.id + '/mcp-connection'))
        .status,
      404,
    )
    await inventoryRequested.promise
    const collapsed = dialog.locator('button[aria-expanded=false]').filter({ hasText: '设置连接' })
    await collapsed.scrollIntoViewIfNeeded()
    const box = await collapsed.boundingBox()
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    returnInventory.resolve()
    await dialog.getByText('Append.Note', { exact: true }).waitFor({ state: 'hidden' })
    await page.waitForFunction(
      ({ x, y }) =>
        !globalThis.document
          .elementFromPoint(x, y)
          ?.closest('button')
          ?.textContent.includes('设置连接'),
      point,
    )
    await page.mouse.up()
    await page.unroute(f.base + catalog, holdInventory)
    await dialog.getByLabel('配置团队连接', { exact: true }).selectOption('existing')
    await dialog.getByLabel('选择已有连接', { exact: true }).selectOption(saved.current.id)
    await dialog.getByRole('button', { name: '核对连接变更' }).click()
    await dialog.getByRole('button', { name: '确认连接变更' }).click()
    await until(
      () => json('GET', config),
      (r) => r.current?.id === saved.current.id,
      'reattach original connection',
    )
    assert.deepEqual((await json('GET', config)).grants, [])
    const savedDefinition = JSON.stringify((await resource(a.id)).resource)
    for (const local of [address, secret.id, token, saved.current.id])
      assert.ok(!savedDefinition.includes(local))

    await page.goto(f.base + '/#market?type=apps&createMcp=1')
    await dialog.getByRole('button', { name: '制作可分享的应用模板' }).click()
    await dialog.getByRole('button', { name: '手动填写应用定义' }).click()
    await fillDefinition()
    const downloadReady = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '下载团队包', exact: true }).click()
    const download = await downloadReady
    assert.equal(download.suggestedFilename(), 'notes-remote-1.0.0.json')
    const document = await readFile(await download.path(), 'utf8')
    assert.deepEqual(JSON.parse(document).resources, [JSON.parse(savedDefinition)])
    for (const local of [address, secret.id, token, saved.current.id])
      assert.ok(!document.includes(local))
    assert.equal(await resource(b.id), undefined)
    const selected = [
      { source: 'local', key: 'notes-remote', kind: 'application', version: '1.0.0' },
    ]
    const input = {
      source: { kind: 'file', document },
      target: { mode: 'add-resources', teamId: b.id, selected },
    }
    const reviewed = await json('POST', '/api/team-preparations/preview', input)
    assert.deepEqual(reviewed.conflicts, [])
    await json('POST', '/api/team-preparations', {
      ...input,
      digest: reviewed.digest,
      requestId: randomUUID(),
    })
    const imported = await resource(b.id)
    assert.notEqual(imported.id, app.id)
    assert.deepEqual(imported.resource, app.resource)
    const otherApp = '/api/teams/' + b.id + '/applications/' + imported.id
    const unbound = await json('GET', otherApp + '/mcp-connection')
    assert.equal(unbound.current, null)
    assert.deepEqual(unbound.grants, [])
    assert.deepEqual((await json('GET', otherApp + '/mcp-tools')).tools, [])
    assert.equal(
      (
        await api('POST', otherApp + '/mcp-connection', {
          requestId: randomUUID(),
          expectedDigest: unbound.digest,
          target: { kind: 'existing', id: saved.current.id },
        })
      ).status,
      403,
    )

    const drafts = '/api/resource-drafts'
    const newDraft = (title, text) =>
      json('POST', drafts, {
        teamId: b.id,
        origin: 'market',
        requestId: randomUUID(),
        title,
        source: { kind: 'manual', document: text },
      })
    const pending = await newDraft('设备备注待确认', document)
    await newDraft('其他资源', JSON.stringify({ ...JSON.parse(document), resources: [] }))
    await newDraft('进行中的草稿', '{"format":')
    const pendingApps = await json('GET', drafts + '?resource=remote-mcp')
    assert.deepEqual(
      pendingApps.items.map((x) => x.id),
      [pending.id],
    )
    await page.goto(f.base + '/#market?type=apps')
    await page.getByRole('button', { name: '创建应用', exact: true }).click()
    await dialog.locator('summary').filter({ hasText: '设备备注待确认' }).click()
    await dialog.getByRole('link', { name: '编辑草案 · 设备备注待确认', exact: true }).click()
    await page.waitForURL(
      (url) => url.hash.includes('team=' + b.id) && url.hash.includes('draft=' + pending.id),
    )
    await page.getByRole('heading', { name: '设备备注待确认', exact: true }).waitFor()
    const marketCreator = f.base + '/#market?type=apps&createMcp=1'
    await page.goto(marketCreator)
    assert.equal(await sentence.inputValue(), '我想为设备读数登记备注。')
    const otherTemplates = f.base + drafts + '?resource=other-template'
    const readOther = Promise.withResolvers()
    const releaseOther = Promise.withResolvers()
    await page.route(
      otherTemplates,
      async (route) => {
        const response = await route.fetch()
        readOther.resolve()
        await releaseOther.promise
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    await dialog.getByRole('button', { name: '制作可分享的应用模板' }).click()
    assert.equal(await sentence.inputValue(), '')
    await sentence.fill('制作一份给其他设备组的模板。')
    const continueTemplate = dialog.getByRole('button', { name: '继续', exact: true })
    const before = await continueTemplate.boundingBox()
    assert.ok(before)
    const continuePoint = { x: before.x + before.width / 2, y: before.y + before.height / 2 }
    const preparedDrafts = []
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        new URL(request.url()).pathname === '/conversations/assistant'
      )
        preparedDrafts.push(request)
    })
    try {
      await readOther.promise
      await page.mouse.move(continuePoint.x, continuePoint.y)
      await page.mouse.down()
      releaseOther.resolve()
      await dialog.getByRole('button', { name: '查看其他模板（2）', exact: true }).waitFor()
      const after = await continueTemplate.boundingBox()
      assert.ok(after && after.y > continuePoint.y)
    } finally {
      releaseOther.resolve()
      await page.mouse.up()
    }
    const appendTemplate = dialog.getByRole('button', { name: '追加到原草稿' })
    await appendTemplate.waitFor()
    assert.equal(preparedDrafts.length, 1)
    await appendTemplate.click()
    await page.waitForURL(primaryUrl)
    const preparedText = await until(
      () => composer.innerText(),
      (v) => v.includes('可复用、可分享的应用模板') && v.includes('给其他设备组的模板'),
      'share template composer',
    )
    assert.equal(preparedText.split('制作一份给其他设备组的模板。').length, 2)
    assert.equal(
      (await json('GET', '/conversations/' + primary.id + '/messages')).messages.length,
      0,
    )
    await page.goto(marketCreator)
    await dialog.getByRole('button', { name: '制作可分享的应用模板' }).click()
    await dialog.getByRole('button', { name: '查看其他模板（2）', exact: true }).click()
    await dialog.locator('summary').filter({ hasText: '进行中的草稿' }).waitFor()
    await dialog.getByRole('button', { name: '返回当前分类' }).click()
    await dialog.locator('summary').filter({ hasText: '设备备注待确认' }).click()
    await dialog.getByRole('button', { name: '查看采用差异' }).click()
    await dialog.getByRole('button', { name: '下载团队包' }).waitFor()
    const newDocument = JSON.stringify({ ...JSON.parse(document), version: '1.0.1' })
    await json('PUT', drafts + '/' + pending.id, {
      requestId: randomUUID(),
      expectedRevision: 1,
      title: '设备备注第二稿',
      source: { kind: 'manual', document: newDocument },
    })
    const priorDownload = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '下载团队包' }).click()
    assert.equal(await readFile(await (await priorDownload).path(), 'utf8'), document)
    await json('POST', drafts + '/' + pending.id + '/discard', {
      requestId: randomUUID(),
      expectedRevision: 2,
    })
    const currentDrafts = Promise.withResolvers()
    // The archive may arrive before the active directory immediately above it.
    await page.route(
      (url) =>
        url.pathname === drafts &&
        url.searchParams.get('resource') === 'application-template' &&
        !url.searchParams.has('phase'),
      async (route) => {
        await currentDrafts.promise
        await route.continue()
      },
    )
    const historyRead = page.waitForResponse((r) => {
      const url = new URL(r.url())
      return url.pathname === drafts && url.searchParams.get('phase') === 'history' && r.ok()
    })
    await dialog.getByRole('button', { name: '重新读取', exact: true }).click()
    assert.equal((await (await historyRead).json()).items[0].id, pending.id)
    const archived = dialog.locator('summary').filter({ hasText: '历史记录（1）' })
    assert.equal(await archived.isVisible(), false)
    currentDrafts.resolve()
    await archived.click()
    await dialog.locator('summary').filter({ hasText: '设备备注第二稿' }).waitFor()
    assert.equal(target.toolCalls(), 0)
  },
)
