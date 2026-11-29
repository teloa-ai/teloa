import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { publicIdentity, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'

function declarations(
  count = 1,
  digest = sha256('synthetic notes reader bytes'),
  name = 'notes-reader',
) {
  const source = 'fixture-library',
    version = '1.0.0'
  const extensions = Array.from({ length: count }, (_, i) => ({
    kind: 'extension',
    source,
    version,
    key: 'notes-' + i,
    title: '设备备注',
    description: '合成的设备备注扩展定义',
    dependencies: [],
    definition: {
      runtime: 'dsh',
      artifact: name,
      artifactVersion: '2.1.0',
      digest,
    },
  }))
  const note = {
    kind: 'material',
    source,
    version,
    key: 'notes-handbook',
    title: '设备交接手册',
    description: '合成手册',
    definition: { format: 'markdown', body: '根据团队定义复核设备备注。' },
    dependencies: [
      {
        name: 'viewer',
        required: false,
        resource: { kind: 'extension', source, version, key: 'notes-0' },
      },
    ],
  }
  const skill = {
    kind: 'skill',
    source,
    version,
    key: 'inventory-steps',
    title: '盘点核对',
    description: '需要配套读取程序',
    dependencies: [],
    definition: {
      steps: ['核对设备编号。'],
      program: { artifact: 'equipment-reader', digest: sha256('synthetic reader') },
    },
  }
  const app = {
    kind: 'application',
    source,
    version,
    key: 'inventory-app',
    title: '设备登记',
    description: '合成登记册',
    dependencies: [],
    definition: {
      transport: 'http',
      authentication: 'none',
      tools: [{ key: 'read', title: '读取登记', action: 'read' }],
    },
  }
  const remote = {
    ...app,
    key: 'notes-remote',
    title: '远程备注',
    definition: { ...app.definition, transport: 'mcp' },
  }
  const local = {
    ...app,
    key: 'notes-local',
    title: '本地备注',
    definition: { ...remote.definition, mcpTransport: 'stdio' },
  }
  return {
    kind: 'file',
    document: JSON.stringify({
      format: 'teloa.team/v1',
      source,
      key: 'notes-team-' + count,
      version,
      title: '设备交接',
      description: '合成资源',
      resources: [...extensions, note, skill, app, remote, local],
    }),
  }
}

test(
  'owners prepare and repair the exact extension archive independently for each adopted team',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const content = join(f.dir, 'package'),
      archive = join(f.dir, 'notes-reader-2.1.0.tgz')
    await mkdir(content)
    await writeFile(
      join(content, 'package.json'),
      JSON.stringify({
        name: '@fixture/notes-reader',
        version: '2.1.0',
        type: 'module',
        main: 'index.js',
      }),
    )
    await writeFile(
      join(content, 'index.js'),
      "export default {apply(ctx){ctx.on('ready',()=>{})}}\n",
    )
    await promisify(execFile)('tar', ['-czf', archive, '-C', f.dir, 'package'])
    const bytes = await readFile(archive),
      digest = sha256(bytes),
      input = declarations(1, digest, '@fixture/notes-reader')
    const a = await recordTeam(f.json, '扩展固定版甲', input),
      b = await recordTeam(f.json, '扩展固定版乙', input)
    const ext = (team) => team.resources.find((r) => r.resource.kind === 'extension').id
    const detail = (team) => '/api/teams/' + team.id + '/extensions/' + ext(team)
    const row = await f.json('GET', detail(a))
    assert.deepEqual(row.file, { state: 'required', bytes: null })
    const artifact = (team, version) =>
      detail(team) + '/versions/' + version + '/artifacts/' + digest
    const path = artifact(a, row.versionId)
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    f.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const put = (path, body = bytes) =>
      page.request.put(f.base + path, {
        data: body,
        headers: { 'content-type': 'application/octet-stream' },
      })
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await put(path + '?asEmployee=' + randomUUID())).status(), 403)
    assert.equal((await put(artifact(a, randomUUID()))).status(), 409)
    assert.equal((await put(path, Buffer.from('different'))).status(), 422)
    assert.equal((await f.api('GET', path)).status, 404)
    const hash = '#settings?section=extensions&extensionOwner=' + a.id + '&extension=' + ext(a)
    const alternate = await f.json('GET', detail(b))
    await page.route(f.base + detail(a), (route) => route.fulfill({ json: alternate }))
    await page.goto(f.base + '/' + hash, { waitUntil: 'domcontentloaded' })
    const panel = page.getByRole('region', { name: '程序文件', exact: true })
    await page.getByRole('alert').filter({ hasText: 'invalid_business_response' }).waitFor()
    assert.equal(await panel.count(), 0)
    await page.unroute(f.base + detail(a))
    const use = page.getByRole('link', { name: '打开扩展', exact: true })
    // A delayed installation response may pair this version with an entry from a superseded grant.
    await page.route(f.base + detail(a), (route) =>
      route.fulfill({
        json: {
          ...row,
          runtime: 'running',
          enablement: { selected: true, restartRequired: false },
          entry: { versionId: row.versionId, permissionId: randomUUID() },
        },
      }),
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('alert').filter({ hasText: 'invalid_business_response' }).waitFor()
    assert.equal(await use.count(), 0)
    assert.equal(await panel.count(), 0)
    await page.unroute(f.base + detail(a))
    await page.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await panel.getByLabel('选择程序文件').setInputFiles(archive)
    await panel.getByRole('button', { name: '核验并保存文件' }).click()
    await panel.getByText('程序文件已核验', { exact: true }).waitFor()
    const link = panel.getByRole('link', { name: '下载已核验的原件' })
    assert.equal(await link.getAttribute('href'), path)
    const saved = await page.request.get(f.base + path)
    assert.equal(saved.status(), 200)
    assert.equal(
      saved.headers()['content-disposition'],
      "attachment; filename*=UTF-8''%40fixture-notes-reader-2.1.0.tgz",
    )
    assert.deepEqual(await saved.body(), bytes)
    assert.deepEqual((await f.json('GET', detail(a))).file, {
      state: 'verified',
      bytes: bytes.length,
    })
    assert.equal((await f.json('GET', detail(a))).runtime, 'unverified')
    const other = await f.json('GET', detail(b))
    assert.equal(other.file.state, 'required')
    assert.equal((await f.api('GET', artifact(b, other.versionId))).status, 404)
    const { rows } = await f.ctx.database.pool.query(
      'SELECT id FROM team_resource_artifacts WHERE resource_id=$1',
      [ext(a)],
    )
    assert.equal(rows.length, 1)
    await writeFile(join(f.dir, 'sealed', rows[0].id, 'content'), Buffer.alloc(bytes.length))
    await page.addInitScript(() => {
      globalThis.EventSource = undefined
    })
    await page.reload({ waitUntil: 'commit' })
    await panel.getByText('已登记的文件缺失或损坏，请重新提供原件。').waitFor()
    assert.equal(await link.count(), 0)
    assert.equal((await page.request.get(f.base + path)).status(), 409)
    assert.deepEqual(
      (await Promise.all([put(path), put(path)])).map((res) => res.status()),
      [200, 200],
    )
    const held = f.holdSuccessfulResponses('GET', detail(a))
    const foreground = () =>
      page.evaluate(() => globalThis.document.dispatchEvent(new Event('visibilitychange')))
    try {
      await foreground()
      await held.received
      // A second foreground check reaches the shared feed while the extension response is delayed.
      for (let i = 0; i < 2; i++)
        await Promise.all([
          page.waitForResponse((r) => r.url() === f.base + '/workbench/attention/count' && r.ok()),
          foreground(),
        ])
      assert.equal(held.count(), 1)
    } finally {
      held.release()
    }
    await link.waitFor()
    assert.deepEqual(await (await page.request.get(f.base + path)).body(), bytes)
    const after = await f.ctx.database.pool.query(
      'SELECT id FROM team_resource_artifacts WHERE resource_id=$1',
      [ext(a)],
    )
    assert.deepEqual(after.rows, rows)
  },
)

test(
  'adopted extensions retain team provenance, fixed digests, consumers and an independently reported target status',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    let browser, peer
    f.closePeers(async () => {
      await browser?.close()
      await peer?.stop()
    })
    const root = '/api/extensions'
    assert.equal((await f.api('GET', root, undefined, '')).status, 401)
    assert.equal((await f.api('GET', root + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', root + '?after=invalid')).status, 400)
    assert.deepEqual((await f.json('GET', root)).items, [])
    for (const endpoint of ['/api/skill-installations', '/api/team-applications']) {
      assert.equal((await f.api('GET', endpoint, undefined, '')).status, 401)
      assert.equal((await f.api('GET', endpoint + '?asEmployee=' + randomUUID())).status, 403)
      assert.equal((await f.api('GET', endpoint + '?after=unknown')).status, 400)
      assert.deepEqual((await f.json('GET', endpoint)).items, [])
    }
    browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    await page.goto(f.base + '/#market?type=apps', { waitUntil: 'commit' })
    await page.getByRole('button', { name: '已安装', exact: true }).click()
    await page.getByRole('button', { name: '应用安装记录', exact: true }).click()
    const dialog = page.getByRole('region', { name: '已安装', exact: true })
    await dialog.getByText('还没有团队采用的平台扩展').waitFor()
    async function capture(stem, surface) {
      if (!process.env.TELOA_UI_EVIDENCE) return
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [size, width, height] of [
        ['desktop', 1280, 880],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await surface.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-team-extensions-' + stem + '-' + size + '.png',
          ),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1280, height: 880 })
    }
    await capture('empty', dialog)
    await dialog.getByRole('button', { name: '浏览市场', exact: true }).click()
    await page.getByRole('button', { name: '应用安装记录', exact: true }).click()
    await dialog.getByText('还没有团队采用的平台扩展').waitFor()
    const source = declarations()
    const a = await recordTeam(f.json, '设备组甲', source),
      b = await recordTeam(f.json, '设备组乙', source)
    const ext = (team) => team.resources.find((r) => r.resource.kind === 'extension').id
    const item = (team, id = ext(team)) => '/api/teams/' + team.id + '/extensions/' + id
    const initial = await f.json('GET', item(a)),
      other = await f.json('GET', item(b))
    assert.notEqual(initial.id, other.id)
    assert.deepEqual(initial.version, other.version)
    assert.equal(initial.artifact.digest, sha256('synthetic notes reader bytes'))
    assert.notEqual(initial.artifact.digest, initial.version.digest)
    assert.equal(initial.preparedFrom.origin, 'file')
    assert.equal(initial.environment.status, 'unpaired')
    assert.equal(initial.runtime, 'unverified')
    assert.deepEqual(
      initial.usedBy.map((r) => [r.title, r.required]),
      [['设备交接手册', false]],
    )
    assert.notEqual(initial.usedBy[0].id, other.usedBy[0].id)
    assert.equal((await f.api('GET', item(b, ext(a)))).status, 404)
    assert.equal((await f.api('GET', item(a) + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal(
      (
        await f.api('PUT', '/api/teams/' + a.id + '/resources/' + ext(a) + '/enabled', {
          enabled: true,
        })
      ).status,
      409,
    )
    await dialog.getByRole('button', { name: '刷新', exact: true }).click()
    const filterUrl = f.base + root + '?team=' + a.id
    const otherPage = await f.json('GET', root + '?team=' + b.id)
    let listReply = otherPage
    const methods = []
    await page.route(filterUrl, (route) => {
      methods.push(route.request().method())
      return route.fulfill({ json: listReply })
    })
    await dialog.getByLabel('选择团队', { exact: true }).selectOption(a.id)
    const wrongTeam = dialog.getByRole('button', { name: /设备备注.*设备组乙/ })
    const wrongPage = dialog.getByRole('alert')
    await wrongTeam.or(wrongPage).first().waitFor()
    assert.equal(
      await wrongTeam.count(),
      0,
      'a different team cannot supply the filtered installations',
    )
    const retry = dialog.getByRole('button', { name: '重试', exact: true })
    await retry.waitFor()
    listReply = { ...otherPage, teamId: a.id }
    await Promise.all([page.waitForResponse(filterUrl), retry.click()])
    await retry.waitFor()
    assert.equal(await wrongTeam.count(), 0)
    listReply = { ...otherPage, teamId: a.id, after: ext(a), items: [], next: null }
    await Promise.all([page.waitForResponse(filterUrl), retry.click()])
    await retry.waitFor()
    assert.equal(await dialog.getByText('还没有团队采用的平台扩展').count(), 0)
    assert.ok(methods.length >= 3 && methods.every((method) => method === 'GET'))
    await page.unroute(filterUrl)
    await retry.click()
    const filteredList = page.url()
    const installationA = dialog.getByRole('button', { name: /设备备注.*设备组甲/ })
    await installationA.press('Enter')
    await dialog.getByRole('heading', { name: '设备备注', exact: true }).waitFor()
    const backToInstallations = dialog.getByRole('button', { name: '返回安装目录', exact: true })
    await expectRowFocus(backToInstallations)
    await dialog.getByText('尚未配对', { exact: false }).waitFor()
    await dialog.locator('summary').filter({ hasText: '依赖这份扩展的资源' }).click()
    await dialog.getByText('设备交接手册', { exact: true }).waitFor()
    await dialog.locator('summary').filter({ hasText: '定义与制品版本' }).click()
    await dialog.getByText(initial.artifact.digest, { exact: true }).waitFor()
    await dialog.getByRole('link', { name: '在设置中查看' }).click()
    const detail = page.getByRole('region', { name: '团队扩展', exact: true })
    await detail.getByRole('heading', { name: '设备备注', exact: true }).waitFor()
    const key = generateKeyPairSync('ed25519').privateKey
    const pairing = await f.json('POST', '/api/nodes', {
      nodeKey: publicIdentity(key),
      teamId: a.id,
    })
    peer = await openPeer(f.endpoint, pairing, key)
    await detail.getByText(/已配对，在线/).waitFor()
    assert.equal((await f.json('GET', item(a))).runtime, 'unverified')
    assert.equal((await f.json('GET', item(b))).environment.status, 'unpaired')
    await peer.stop()
    peer = undefined
    await detail.getByText(/已配对，离线/).waitFor()
    await page.reload({ waitUntil: 'commit' })
    await detail.getByText(/已配对，离线/).waitFor()
    assert.equal(await detail.getByRole('button', { name: /启用|打开扩展/ }).count(), 0)
    // Preserve the selected installation if its next detail read reports that it is gone.
    const selectedAddress = page.url()
    const detailPath = f.base + item(a)
    const missing = await f.api('GET', item(a, ext(b)))
    assert.equal(missing.status, 404)
    const unavailable = await missing.json()
    await page.route(detailPath, (route) => route.fulfill({ status: 404, json: unavailable }))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await detail.getByRole('alert').filter({ hasText: 'team_extension_missing' }).waitFor()
    assert.equal(page.url(), selectedAddress)
    assert.equal(await detail.getByRole('heading', { name: '设备备注', exact: true }).count(), 0)
    assert.equal(await detail.getByRole('button', { name: /设备组乙/ }).count(), 0)
    await page.unroute(detailPath)
    await page.goBack()
    await dialog.getByRole('heading', { name: '设备备注', exact: true }).waitFor()
    await backToInstallations.press('Enter')
    await expectRowFocus(installationA)
    assert.equal(page.url(), filteredList)
    await dialog.getByLabel('选择团队', { exact: true }).selectOption(b.id)
    await dialog.getByRole('button', { name: /设备备注.*设备组乙/ }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: /设备备注.*设备组甲/ }).count(), 0)
    await dialog.getByRole('button', { name: /设备备注.*设备组乙/ }).click()
    await dialog.getByText('尚未配对', { exact: false }).waitFor()
    await capture('detail', dialog)
    const skillPath = '/api/skill-installations',
      appPath = '/api/team-applications'
    const skills = await f.json('GET', skillPath)
    assert.deepEqual(
      skills.items.map((row) => row.state),
      ['program-required', 'program-required'],
    )
    const body = Buffer.from('---\nname: Reading-Desk\n---\n\n核对设备序列号。\n')
    const ticket = await f.json('POST', '/api/skill-library/imports', {
      requestId: randomUUID(),
      metadata: { id: 'Reading-Desk', title: '设备盘点步骤', version: '1.0.0', categories: [] },
      files: [{ path: 'SKILL.md', bytes: body.length, digest: sha256(body) }],
    })
    assert.equal(
      (
        await page.request.put(f.base + '/api/skill-library/imports/' + ticket.id + '/content', {
          headers: { 'content-type': 'application/octet-stream' },
          data: body,
        })
      ).status(),
      200,
    )
    const edition = await f.json('GET', '/api/skill-library/' + ticket.id)
    const input = {
      source: { kind: 'local-skill', id: edition.id, digest: edition.digest },
      target: { mode: 'add-resources', teamId: a.id, selected: [edition.resource] },
    }
    const preview = await f.json('POST', '/api/team-preparations/preview', input)
    await f.json('POST', '/api/team-preparations', {
      ...input,
      requestId: randomUUID(),
      digest: preview.digest,
    })
    const installed = await f.json('GET', skillPath + '?status=installed')
    assert.deepEqual(
      installed.items.map((row) => [row.teamId, row.editionId, row.state]),
      [[a.id, edition.id, 'ready']],
    )
    assert.equal(
      (await f.json('GET', skillPath + '?status=preparing&q=' + encodeURIComponent('设备组乙')))
        .items[0].teamId,
      b.id,
    )
    assert.equal((await f.api('GET', skillPath + '?status=invented')).status, 400)
    const apps = (await f.json('GET', appPath + '?q=' + encodeURIComponent('设备组乙'))).items
    assert.equal(apps.length, 3)
    assert.ok(apps.every((app) => app.teamId === b.id))
    await dialog.getByRole('button', { name: '技能', exact: true }).click()
    const status = dialog.getByLabel('真实技能安装状态'),
      search = dialog.getByLabel('搜索真实技能安装')
    await status.selectOption('installed')
    await search.fill('Reading-Desk')
    await dialog.getByRole('button', { name: /设备盘点步骤.*设备组甲/ }).click()
    const drawer = page.getByRole('dialog')
    await drawer.locator('pre').filter({ hasText: '核对设备序列号。' }).waitFor()
    await drawer.getByRole('link').first().click()
    await drawer.waitFor({ state: 'hidden' })
    assert.equal(await status.inputValue(), 'installed')
    assert.equal(await search.inputValue(), 'Reading-Desk')
    await status.selectOption('preparing')
    await search.fill('设备组乙')
    const method = dialog.getByRole('button', { name: /盘点核对.*设备组乙/ })
    await method.waitFor()
    assert.equal(await dialog.getByRole('button', { name: /设备组甲/ }).count(), 0)
    await method.click()
    const program = page.getByRole('dialog', { name: '盘点核对' })
    await program.getByText('equipment-reader', { exact: true }).waitFor()
    await program.getByRole('link', { name: '查看团队资源配置' }).click()
    await page.waitForURL(/#employees\?/)
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('team'), b.id)
    await page.goBack()
    await program.getByRole('button', { name: '关闭', exact: true }).click()
    await method.waitFor()
    await dialog.getByRole('button', { name: '返回市场', exact: true }).click()
    await page.getByRole('region', { name: '应用模块' }).waitFor()
    assert.equal(
      await page.getByRole('button', { name: '已安装', exact: true }).getAttribute('aria-pressed'),
      'true',
    )
    assert.match(
      await page.getByRole('link', { name: /远程备注.*设备组乙/ }).getAttribute('href'),
      /mcpApplication=/,
    )
    assert.match(
      await page.getByRole('link', { name: /本地备注.*设备组乙/ }).getAttribute('href'),
      /^#employees\?/,
    )
    const applications = page.getByRole('region', { name: '应用模块' })
    const appSearch = applications.getByRole('textbox', { name: '搜索模块' })
    await appSearch.fill('设备登记')
    const chosenApp = applications.getByRole('link', { name: /设备登记.*设备组乙/ })
    await chosenApp.focus()
    const originalDirectory = page.url()
    await chosenApp.press('Enter')
    await page.waitForURL(/#employees\?/)
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('team'), b.id)
    await page.getByRole('heading', { name: '团队准备', exact: true }).waitFor()
    await page.goBack()
    await chosenApp.waitFor()
    assert.equal(page.url(), originalDirectory)
    assert.equal(await appSearch.inputValue(), '设备登记')
    async function expectRowFocus(row) {
      const link = await row.elementHandle()
      try {
        await page.waitForFunction((el) => el === el.ownerDocument.activeElement, link, {
          timeout: 5000,
        })
      } finally {
        await link.dispose()
      }
    }
    await expectRowFocus(chosenApp)
    await appSearch.fill('远程备注')
    const remoteApp = applications.getByRole('link', { name: /远程备注.*设备组乙/ })
    await remoteApp.press('Enter')
    await page.waitForURL(/mcpApplication=/)
    const connection = page.getByRole('dialog', { name: '远程备注', exact: true })
    await connection.waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await connection.getByRole('link', { name: '返回', exact: true }).press('Enter')
    await connection.waitFor({ state: 'hidden' })
    await expectRowFocus(remoteApp)
    assert.equal(await appSearch.inputValue(), '远程备注')
    await page.goto(f.base + '/#market?type=plugin', { waitUntil: 'commit' })
    await page.getByRole('button', { name: '安装与维护', exact: true }).click()
    await dialog.getByRole('button', { name: /设备备注.*设备组甲/ }).waitFor()
    const many = await recordTeam(f.json, '分页组', declarations(51))
    const path = root + '?team=' + many.id
    const first = await f.json('GET', path),
      last = await f.json('GET', path + '&after=' + first.next)
    assert.equal(first.items.length, 50)
    assert.equal(last.items.length, 1)
    assert.equal(last.next, null)
    assert.equal(new Set([...first.items, ...last.items].map((r) => r.id)).size, 51)
    assert.equal((await f.json('GET', root + '?team=' + a.id)).items.length, 1)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(f.base + '/#settings?section=extensions&extensionTeam=' + many.id, {
      waitUntil: 'domcontentloaded',
    })
    await detail.getByRole('link', { name: '下一页' }).press('Enter')
    const lastRow = detail.getByRole('button', { name: /设备备注.*分页组/ })
    await lastRow.waitFor()
    const secondPage = page.url()
    assert.equal(
      new URLSearchParams(new URL(secondPage).hash.split('?')[1]).get('extensionAfter'),
      first.next,
    )
    await lastRow.press('Enter')
    const back = detail.getByRole('button', { name: '返回安装目录' })
    await expectRowFocus(back)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expectRowFocus(back)
    await back.press('Enter')
    await expectRowFocus(lastRow)
    assert.equal(page.url(), secondPage)
    await lastRow.press('Enter')
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('extension'),
      last.items[0].id,
    )
  },
)
