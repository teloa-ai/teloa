import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import {
  publicIdentity,
  readSkillArchive,
  sha256,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { registerTeamSkillHost } from '../../packages/teloa/platform/lib/domains/nodes/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { adoptSkillProgram } from './skill-program-team.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { sampleProgramArchive, sampleProgramManifest } from './skill-program-sample.mjs'

const bytes = Buffer.from([0, 255, 0, 3, 176, 7])
const digest = sha256(bytes)
const adopt = (f, name, artifactDigest = digest) => adoptSkillProgram(f, name, artifactDigest)
test('the fixed archive preserves stored and compressed files and exposes only declared entries present in that edition', async () => {
  for (const options of [{ level: 0 }, { root: 'inventory-1.0' }]) {
    const archive = sampleProgramArchive(options)
    const actual = await readSkillArchive(archive, sha256(archive))
    assert.deepEqual(actual.manifest, sampleProgramManifest)
    assert.equal(actual.files.get('data/标签.txt').toString('utf8'), '合成样品')
    assert.equal(actual.files.size, 5)
    await assert.rejects(readSkillArchive(archive, digest))
  }
  for (const archive of [
    sampleProgramArchive({
      manifest: {
        ...sampleProgramManifest,
        scripts: [{ id: 'missing', entry: 'scripts/new.mjs', applications: [] }],
      },
    }),
    sampleProgramArchive({
      manifest: {
        ...sampleProgramManifest,
        scripts: Array(2).fill(sampleProgramManifest.scripts[0]),
      },
    }),
    sampleProgramArchive({ skillText: '' }),
  ])
    await assert.rejects(readSkillArchive(archive, sha256(archive)))
})
test('fixed program files and owner decisions are scoped to one adoption and repairable after damage or a lost receipt', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false }),
    a = await adopt(f, '盘点甲组'),
    b = await adopt(f, '盘点乙组')
  const session = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
  const cookie = session.headers.get('set-cookie').split(';')[0]
  const put = (path, data, extra = {}) =>
    fetch(f.base + path, {
      method: 'PUT',
      headers: { cookie, 'content-type': 'application/octet-stream', ...extra },
      body: data,
    })
  const command = {
    requestId: randomUUID(),
    versionId: a.initial.versionId,
    digest,
    previousRevision: 0,
    granted: true,
  }
  assert.equal(a.initial.versionId, b.initial.versionId)
  assert.equal(a.initial.file.state, 'required')
  assert.equal(a.initial.permission, null)
  assert.equal(a.initial.isolation, 'unverified')
  assert.deepEqual(a.initial.executionHost, {
    registration: 'unpaired',
    lastVerifiedReceiptAt: null,
  })
  assert.notEqual(a.resource, b.resource)
  assert.equal((await f.api('GET', a.path, undefined, '')).status, 401)
  assert.equal((await f.api('GET', a.path + '?asEmployee=' + randomUUID())).status, 403)
  assert.equal((await put(a.artifact + '?asEmployee=' + randomUUID(), bytes)).status, 403)
  assert.equal((await put(a.artifact.replace(a.team, b.team), bytes)).status, 404)
  assert.equal((await put(a.artifact.replace(digest, '0'.repeat(64)), bytes)).status, 409)
  assert.equal(
    (await put(a.artifact.replace(a.initial.versionId, randomUUID()), bytes)).status,
    409,
  )
  assert.equal((await put(a.artifact, Buffer.from('wrong bytes'))).status, 422)
  assert.equal((await put(a.artifact, bytes, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await f.api('POST', a.path + '/permissions', command)).status, 409)
  assert.equal((await f.api('GET', a.artifact)).status, 409)
  const directoryChanges = async () =>
    (
      await f.ctx.database.pool.query(
        "SELECT count(*)::int AS n FROM workbench_changes WHERE change->>'kind'='workChanged'",
      )
    ).rows[0].n
  const before = await directoryChanges()
  const writes = await Promise.all([put(a.artifact, bytes), put(a.artifact, bytes)])
  for (const response of writes) {
    assert.equal(response.status, 200)
    assert.deepEqual((await response.json()).file, { state: 'verified', bytes: bytes.length })
  }
  assert.equal(await directoryChanges(), before + 1)
  const original = await f.api('GET', a.artifact)
  assert.equal(original.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(original.headers.get('content-type'), 'application/octet-stream')
  assert.match(original.headers.get('content-disposition'), /^attachment;/)
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes)
  assert.deepEqual(await f.json('GET', a.artifact + '/manifest'), {
    versionId: a.initial.versionId,
    digest,
    manifest: null,
    applications: [],
  })
  assert.equal((await f.json('GET', b.path)).file.state, 'required')
  assert.deepEqual((await f.json('GET', '/api/skill-installations?status=installed')).items, [])
  const row = (
    await f.ctx.database.pool.query('SELECT id FROM team_resource_artifacts WHERE resource_id=$1', [
      a.resource,
    ])
  ).rows
  assert.equal(row.length, 1)
  const onDisk = join(f.dir, 'sealed', row[0].id, 'content')
  const decisions = await Promise.all(
    [command, { ...command, requestId: randomUUID() }].map((c) =>
      f.api('POST', a.path + '/permissions', c),
    ),
  )
  assert.deepEqual(decisions.map((r) => r.status).sort(), [200, 409])
  const accepted = (await decisions.find((r) => r.ok).json()).receipt
  assert.equal(accepted.revision, 1)
  const retry = { ...command, requestId: accepted.requestId }
  assert.deepEqual((await f.json('POST', a.path + '/permissions', retry)).receipt, accepted)
  assert.equal(
    (await f.api('POST', a.path + '/permissions', { ...retry, granted: false })).status,
    409,
  )
  await writeFile(onDisk, Buffer.alloc(bytes.length, 0))
  assert.equal((await f.json('GET', a.path)).file.state, 'damaged')
  assert.equal((await f.api('GET', a.artifact)).status, 409)
  const revoke = { ...command, granted: false, previousRevision: 1, requestId: randomUUID() }
  const revoked = await f.json('POST', a.path + '/permissions', revoke)
  const receiptPath = a.path + '/permissions/' + accepted.requestId
  assert.deepEqual(await f.json('GET', receiptPath), {
    versionId: a.initial.versionId,
    digest,
    receipt: accepted,
    current: revoked.receipt,
  })
  assert.equal((await f.api('GET', a.path + '/permissions/' + randomUUID())).status, 404)
  assert.equal(
    (await f.api('GET', receiptPath.replace(a.team, b.team).replace(a.resource, b.resource)))
      .status,
    404,
  )
  assert.equal((await f.api('GET', receiptPath + '?asEmployee=' + randomUUID())).status, 403)
  assert.deepEqual(await f.json('POST', a.path + '/permissions', retry), {
    receipt: accepted,
    current: revoked.receipt,
  })
  const regrant = { ...command, previousRevision: 2, requestId: randomUUID() }
  assert.equal((await f.api('POST', a.path + '/permissions', regrant)).status, 409)
  await rm(onDisk)
  assert.equal((await f.json('GET', a.path)).file.state, 'damaged')
  const restored = await (await put(a.artifact, bytes)).json()
  assert.deepEqual(restored.file, { state: 'verified', bytes: bytes.length })
  assert.deepEqual(restored.permission, revoked.receipt)
  assert.equal((await put(b.artifact, bytes)).status, 200)
  assert.equal((await f.json('GET', b.path)).permission, null)
  assert.equal((await f.api('POST', b.path + '/permissions', retry)).status, 409)
  assert.equal((await f.json('POST', a.path + '/permissions', regrant)).current.revision, 3)
  assert.equal(
    (
      await f.ctx.database.pool.query('SELECT enabled FROM team_resources WHERE id=$1', [
        a.resource,
      ])
    ).rows[0].enabled,
    false,
  )
})

test(
  'Firefox restores the pending decision for one adopted program after reload and keeps the two teams independent',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await adopt(f, '盘点甲组'),
      b = await adopt(f, '盘点乙组'),
      browser = await firefox.launch()
    f.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    const login = await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.ok(login.ok())
    const [directory] = await Promise.all([
      page.waitForResponse(
        (r) => new URL(r.url()).pathname === '/api/skill-installations' && r.ok(),
      ),
      openWorkbenchPage(page, f.base + '/#market?extensionDirectory=skills', 'signed-in'),
    ])
    const { items } = await directory.json()
    const adopted = items.find((item) => item.id === a.resource)
    assert.equal(adopted?.teamId, a.team)
    assert.equal(items.find((item) => item.id === b.resource)?.teamId, b.team)
    const own = page
      .getByRole('button')
      .filter({ has: page.getByText(adopted.title, { exact: true }) })
      .filter({ hasText: adopted.teamName })
    await own.click()
    const panel = page.getByRole('dialog', { name: '文件核对' }),
      allow = panel.getByRole('button', { name: '允许此版本的程序运行', exact: true })
    const file = panel.getByLabel('选择程序文件'),
      save = panel.getByRole('button', { name: '核验并保存文件' })
    await panel.getByText(digest, { exact: true }).waitFor()
    assert.equal(await allow.isDisabled(), true)
    await file.setInputFiles({
      name: 'reader.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('wrong'),
    })
    await save.click()
    await panel.getByRole('alert').filter({ hasText: 'SHA-256 不符' }).waitFor()
    await file.setInputFiles({
      name: 'reader.bin',
      mimeType: 'application/octet-stream',
      buffer: bytes,
    })
    await save.click()
    await panel.getByRole('link', { name: '下载已核验的原件' }).waitFor()
    await panel.getByText('此原件没有可识别的程序入口。').waitFor()
    const lost = f.dropNextResponse('POST', a.path + '/permissions')
    await allow.click()
    assert.equal(await lost, 200)
    await panel.getByRole('button', { name: '核对原程序许可请求' }).waitFor()
    await page.reload()
    await panel.getByRole('button', { name: '核对原程序许可请求' }).click()
    await panel.getByText('已允许此版本的程序运行。', { exact: true }).waitFor()
    assert.equal((await f.json('GET', a.path)).permission.revision, 1)
    assert.equal((await f.json('GET', b.path)).permission, null)
    const current = page.url()
    for (const [name, width, height] of [
      ['desktop', 1280, 880],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await panel.getByRole('button', { name: '撤销程序运行许可' }).scrollIntoViewIfNeeded()
      const bounds = await panel.boundingBox()
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1)
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await panel.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'skill-program-' + name + '.png'),
        })
      }
    }
    await panel.getByRole('button', { name: '撤销程序运行许可' }).click()
    await panel.getByText('已撤销此版本的程序运行许可。', { exact: true }).waitFor()
    // A dropped request may also never have reached the server. Looking up the original must not create a grant.
    await page.route('**' + a.path + '/permissions', (route) => route.abort(), { times: 1 })
    await allow.click()
    await panel.getByRole('button', { name: '核对原程序许可请求' }).click()
    await panel.getByRole('alert').filter({ hasText: '尚未查到原回执' }).waitFor()
    assert.equal((await f.json('GET', a.path)).permission.revision, 2)
    await panel.getByRole('button', { name: /丢弃.*恢复记录/ }).click()
    await allow.waitFor()
    await page.goto(current.replace(a.resource, b.resource).replace(a.team, b.team))
    await panel.getByText('尚未允许此版本的程序运行。', { exact: true }).waitFor()
    assert.equal(await allow.isDisabled(), true)
  },
)

test('the owner can inspect actual declared scripts in Firefox before permitting a fixed program, within its adopted team', async (t) => {
  const manifest = {
    ...sampleProgramManifest,
    scripts: [
      ...sampleProgramManifest.scripts,
      {
        id: 'verify-stock',
        entry: 'scripts/stock.mjs',
        applications: [
          { application: 'test-fixtures/inventory-reader', operation: 'read' },
          { application: 'test-fixtures/inventory-reader', operation: 'unlisted' },
          { application: 'test-fixtures/logbook', operation: 'note' },
          { application: 'another/inventory-reader', operation: 'read' },
          { application: 'sample/inventory', operation: 'read' },
        ],
      },
    ],
  }
  const archive = sampleProgramArchive({ root: 'inventory', manifest })
  const expected = sha256(archive)
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const applications = [
    {
      key: 'logbook',
      title: '工作记录应用',
      definition: {
        transport: 'mcp',
        mcpTransport: 'streamable-http',
        authentication: 'none',
        tools: [{ key: 'note', title: '添加记录', action: 'write' }],
      },
    },
  ]
  const a = await adoptSkillProgram(f, '数量甲组', expected, applications),
    b = await adoptSkillProgram(f, '数量乙组', expected, applications)
  const browser = await firefox.launch()
  f.closePeers(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  await page.request.post(f.base + '/api/session/login', { data: { password: 'synthetic owner' } })
  await page.goto(f.base + '/#market?extensionDirectory=skills')
  await page.getByRole('button', { name: /文件核对.*数量甲组/ }).click()
  const panel = page.getByRole('dialog', { name: '文件核对' })
  await panel.getByText('团队环境尚未配对 Node。', { exact: true }).waitFor()
  const key = () => publicIdentity(generateKeyPairSync('ed25519').privateKey)
  const { binding } = await f.json('POST', '/api/nodes', { teamId: a.team, nodeKey: key() })
  const refresh = panel.getByRole('button', { name: '刷新列表', exact: true })
  await refresh.click()
  await panel.getByText('团队 Node 已配对，尚未登记执行器。', { exact: true }).waitFor()
  await registerTeamSkillHost(f.ctx.database, a.team, {
    nodeId: binding.nodeId,
    executorKey: key(),
    previousRevision: 0,
  })
  await refresh.click()
  await panel.getByText('团队 Node 的执行器已登记。', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '核对执行器' }).click()
  await panel.getByText('未能核实当前执行器，可重新核对。', { exact: true }).waitFor()
  await panel.getByText('尚无已核验的回执', { exact: true }).waitFor()
  assert.deepEqual((await f.json('GET', b.path)).executionHost, b.initial.executionHost)
  await panel
    .getByLabel('选择程序文件')
    .setInputFiles({ name: 'inventory.zip', mimeType: 'application/zip', buffer: archive })
  await panel.getByRole('button', { name: '核验并保存文件' }).click()
  const list = panel.getByRole('list', { name: '声明的脚本和应用操作' })
  await list.getByText('scripts/total.mjs', { exact: true }).waitFor()
  await list.getByText('未声明应用操作', { exact: true }).waitFor()
  assert.equal(await list.getByText('scripts/stock.mjs', { exact: true }).count(), 2)
  await list.getByText('sample/inventory · read', { exact: true }).first().waitFor()
  const required = (name) => list.getByText(name, { exact: true }).last().locator('..')
  assert.match(
    await required('test-fixtures/inventory-reader · read').innerText(),
    /应用声明为读取/u,
  )
  assert.match(
    await required('test-fixtures/inventory-reader · unlisted').innerText(),
    /这版应用定义未列出此操作/u,
  )
  assert.match(await required('test-fixtures/logbook · note').innerText(), /应用声明为写入/u)
  assert.match(
    await required('another/inventory-reader · read').innerText(),
    /本团队尚未采用此应用/u,
  )
  const manifestPath = a.artifact + '/manifest'
  const detail = await f.json('GET', manifestPath)
  const { applications: inspected, ...fixed } = detail
  assert.deepEqual(fixed, { versionId: a.initial.versionId, digest: expected, manifest })
  const byName = new Map(inspected.map((app) => [app.reference, app]))
  assert.equal(inspected.length, 4)
  assert.equal(byName.get('sample/inventory').installed, null)
  assert.deepEqual(byName.get('another/inventory-reader').operations, [
    { key: 'read', declaration: null },
  ])
  assert.deepEqual(byName.get('test-fixtures/inventory-reader').operations, [
    { key: 'read', declaration: 'read' },
    { key: 'unlisted', declaration: null },
  ])
  const inventoryApp = byName.get('test-fixtures/inventory-reader').installed
  assert.deepEqual(byName.get('test-fixtures/logbook').operations, [
    { key: 'note', declaration: 'write' },
  ])
  const logbook = byName.get('test-fixtures/logbook').installed
  const known = (await f.json('GET', '/api/team-applications')).items
  for (const app of [inventoryApp, logbook]) {
    assert.equal(app.id, known.find((x) => x.teamId === a.team && x.title === app.title).id)
    assert.notEqual(app.id, known.find((x) => x.teamId === b.team && x.title === app.title).id)
  }
  assert.equal(
    await required('test-fixtures/logbook · note').getByRole('link').getAttribute('href'),
    '#market?type=apps&mcpTeam=' + a.team + '&mcpApplication=' + logbook.id,
  )
  await required('test-fixtures/inventory-reader · read').getByRole('link').click()
  await page.getByRole('heading', { name: '设备读取器', exact: true }).waitFor()
  assert.equal(
    new URL(page.url()).hash,
    '#employees?team=' + a.team + '&resource=' + inventoryApp.id,
  )
  await page.goto(f.base + '/#market?extensionDirectory=skills')
  await page.getByRole('button', { name: /文件核对.*数量甲组/ }).click()
  await required('test-fixtures/logbook · note').getByRole('link').press('Enter')
  await page.getByRole('dialog', { name: '工作记录应用' }).waitFor()
  assert.equal((await f.api('GET', manifestPath, undefined, '')).status, 401)
  assert.equal((await f.api('GET', manifestPath + '?asEmployee=' + randomUUID())).status, 403)
  assert.equal((await f.api('GET', manifestPath.replace(a.team, b.team))).status, 404)
  assert.equal(
    (await f.api('GET', manifestPath.replace(a.initial.versionId, randomUUID()))).status,
    409,
  )
  assert.equal((await f.api('GET', b.artifact + '/manifest')).status, 409)
  const uploadB = await page.request.put(f.base + b.artifact, {
    headers: { 'content-type': 'application/octet-stream' },
    data: archive,
  })
  assert.equal(uploadB.status(), 200)
  const other = await f.json('GET', b.artifact + '/manifest')
  assert.deepEqual(other.manifest, manifest)
  assert.equal(
    other.applications.find((app) => app.reference === 'test-fixtures/inventory-reader').installed
      .id,
    known.find((app) => app.teamId === b.team && app.title === inventoryApp.title).id,
  )
  assert.deepEqual(
    other.applications.find((app) => app.reference === 'sample/inventory').installed,
    null,
  )
  assert.equal((await f.json('GET', a.path)).permission, null)
  assert.equal((await f.json('GET', b.path)).permission, null)
})
