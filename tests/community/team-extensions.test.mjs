import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { publicIdentity, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'

function declarations(count = 1) {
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
      artifact: 'notes-reader',
      artifactVersion: '2.1.0',
      digest: sha256('synthetic notes reader bytes'),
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
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    await page.goto(f.base + '/#market?type=apps')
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
    await dialog.getByLabel('选择团队', { exact: true }).selectOption(a.id)
    await dialog.getByRole('button', { name: /设备备注.*设备组甲/ }).click()
    await dialog.getByRole('heading', { name: '设备备注', exact: true }).waitFor()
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
    await page.reload()
    await detail.getByText(/已配对，离线/).waitFor()
    assert.equal(await detail.getByRole('button', { name: /启用|打开扩展/ }).count(), 0)
    await page.goBack()
    await dialog.getByRole('heading', { name: '设备备注', exact: true }).waitFor()
    await dialog.getByRole('button', { name: '返回安装目录', exact: true }).click()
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
    await page.getByRole('link', { name: /设备登记.*设备组乙/ }).click()
    await page.waitForURL(/#employees\?/)
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('team'), b.id)
    await page.goto(f.base + '/#market?type=plugin')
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
  },
)
