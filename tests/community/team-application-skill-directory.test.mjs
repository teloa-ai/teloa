import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

function declarations() {
  const source = 'fixture-library',
    version = '1.0.0'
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
      key: 'notes-team',
      version,
      title: '设备交接',
      description: '合成资源',
      resources: [skill, app, remote, local],
    }),
  }
}

test(
  'team applications and skills keep their own origins, preparation status and directory navigation',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    for (const endpoint of ['/api/skill-installations', '/api/team-applications']) {
      assert.equal((await f.api('GET', endpoint, undefined, '')).status, 401)
      assert.equal((await f.api('GET', endpoint + '?asEmployee=' + randomUUID())).status, 403)
      assert.equal((await f.api('GET', endpoint + '?after=unknown')).status, 400)
      assert.deepEqual((await f.json('GET', endpoint)).items, [])
    }

    const source = declarations()
    const a = await recordTeam(f.json, '设备组甲', source),
      b = await recordTeam(f.json, '设备组乙', source)
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    f.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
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
    await page.goto(
      f.base + '/#market?type=apps&applicationView=installed&extensionDirectory=skills',
    )
    const dialog = page.getByRole('region', { name: '已安装', exact: true })
    const status = dialog.getByLabel('真实技能安装状态'),
      search = dialog.getByLabel('搜索真实技能安装')
    await status.selectOption('installed')
    const empty = dialog.getByRole('heading', { name: '没有匹配记录', exact: true })
    await empty.waitFor()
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
    await dialog.getByRole('button', { name: /设备盘点步骤.*设备组甲/ }).waitFor({ timeout: 8000 })
    assert.equal(await status.inputValue(), 'installed')
    await status.selectOption('all')
    for (const [size, width, height] of [
      ['narrow', 390, 844],
      ['desktop', 1280, 880],
    ]) {
      await page.setViewportSize({ width, height })
      for (const team of ['设备组甲', '设备组乙']) {
        const row = dialog.getByRole('button', { name: new RegExp('盘点核对.*' + team) })
        const title = await row.getByText('盘点核对', { exact: true }).boundingBox()
        const origin = await row.getByText(team + ' ·', { exact: false }).boundingBox()
        assert.ok(title && origin && origin.y >= title.y + title.height - 1, size + ': ' + team)
      }
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await dialog.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-team-skill-directory-' + size + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await status.selectOption('installed')
    await search.fill('Reading-Desk')
    const other = { ...input, target: { ...input.target, teamId: b.id } }
    const otherPreview = await f.json('POST', '/api/team-preparations/preview', other)
    await f.json('POST', '/api/team-preparations', {
      ...other,
      digest: otherPreview.digest,
      requestId: randomUUID(),
    })
    const chosenSkill = dialog.getByRole('button', { name: /设备盘点步骤.*设备组乙/ })
    await chosenSkill.press('Enter')
    const drawer = page.getByRole('dialog')
    await drawer.locator('pre').filter({ hasText: '核对设备序列号。' }).waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await drawer.getByRole('link').first().press('Enter')
    await drawer.waitFor({ state: 'hidden' })
    await expectRowFocus(chosenSkill)
    assert.equal(await status.inputValue(), 'installed')
    assert.equal(await search.inputValue(), 'Reading-Desk')
    await status.selectOption('preparing')
    const remoteInstall = skills.items.find((row) => row.teamId === b.id)
    await search.fill(remoteInstall.id)
    const filtered = dialog.getByRole('button', { name: /盘点核对.*设备组乙/ })
    await filtered.getByText('待准备程序', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: /盘点核对.*设备组甲/ }).count(), 0)
    const path = '/api/teams/' + b.id + '/skills/' + remoteInstall.id + '/program'
    const declaration = await f.json('GET', path)
    const upload = await page.request.put(
      f.base +
        path +
        '/versions/' +
        declaration.versionId +
        '/artifacts/' +
        sha256('synthetic reader'),
      {
        headers: { 'content-type': 'application/octet-stream' },
        data: Buffer.from('synthetic reader'),
      },
    )
    assert.equal(upload.status(), 200)
    await filtered
      .getByText('程序已登记，待核对运行条件', { exact: true })
      .waitFor({ timeout: 8000 })
    assert.equal(await search.inputValue(), remoteInstall.id)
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
    await expectRowFocus(method)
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
    const remoteLinks = applications.getByRole('link', { name: /^远程备注/ })
    const connectionPaths = await Promise.all(
      [a, b].map(async (team, index) => {
        const link = remoteLinks.filter({ hasText: team.name })
        const selection = new URLSearchParams((await link.getAttribute('href')).split('?')[1])
        const path = '/api/teams/' + team.id + '/applications/' + selection.get('mcpApplication')
        const config = await f.json('GET', path + '/mcp-connection')
        const settings = {
          url: `https://notes-${index + 1}.example.invalid/mcp`,
          secret: { mode: 'none' },
        }
        const account = await f.json('POST', path + '/mcp-connection', {
          requestId: randomUUID(),
          expectedDigest: config.digest,
          target: { kind: 'new', name: `备注连接 ${index + 1}`, settings },
        })
        assert.ok(account.connectionId)
        return path
      }),
    )
    async function interruptRead(path) {
      const released = Promise.withResolvers()
      t.after(() => released.resolve())
      let errorShown = false
      await page.route(f.base + path, async (route) => {
        if (!errorShown) {
          await route.fulfill({ status: 503, json: { error: 'fixture_read_unavailable' } })
        } else {
          // A live refresh can replace the error before the keyboard reaches Retry.
          await released.promise
          await route.continue().catch(() => {})
        }
      })
      return async (dialog) => {
        await dialog.getByRole('alert').filter({ hasText: 'fixture_read_unavailable' }).waitFor()
        errorShown = true
        await dialog.getByRole('button', { name: '重试', exact: true }).press('Enter')
        released.resolve()
      }
    }
    const selectedPath = connectionPaths[1]
    const retryInventory = await interruptRead(selectedPath + '/mcp-tools')
    const remoteApp = applications.getByRole('link', { name: /远程备注.*设备组乙/ })
    await remoteApp.press('Enter')
    await page.waitForURL(/mcpApplication=/)
    await retryInventory(page.getByRole('dialog'))
    const connection = page.getByRole('dialog', { name: '远程备注', exact: true })
    await connection.waitFor()
    const retryConnection = await interruptRead(selectedPath + '/mcp-connection')
    await connection.getByRole('button', { name: '设置连接', exact: true }).press('Enter')
    await retryConnection(connection)
    await connection.getByText(/备注连接 2.*notes-2\.example\.invalid/).waitFor()
    assert.equal(await connection.getByText(/notes-1\.example\.invalid/).count(), 0)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await connection.getByRole('link', { name: '返回', exact: true }).press('Enter')
    await connection.waitFor({ state: 'hidden' })
    await expectRowFocus(remoteApp)
    assert.equal(await appSearch.inputValue(), '远程备注')
  },
)
