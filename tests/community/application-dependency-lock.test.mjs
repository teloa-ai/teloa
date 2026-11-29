import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { inspectApplicationLock } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { application, lockDocument, preparations, source } from './application-program-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

function pin(program, document) {
  const bytes = Buffer.from(JSON.stringify(document, null, 2) + '\n')
  program.dependencyLock.sha256 = createHash('sha256').update(bytes).digest('hex')
  return bytes
}

test('application lock review resolves nested and hoisted dependencies without treating optional packages as required', () => {
  const program = application('mcp').definition.program
  function inspect(edit) {
    const doc = lockDocument(program),
      path = 'node_modules/' + program.package
    edit(doc.packages, doc.packages[path], path)
    return inspectApplicationLock(pin(program, doc), program)
  }
  assert.deepEqual(
    inspect((packages, main, path) => {
      packages[path + '/node_modules/sample-units'] = packages['node_modules/sample-units']
      delete packages['node_modules/sample-units']
      main.optionalDependencies = { 'device-specific': '^2' }
      main.peerDependencies = { 'optional-integration': '1.x' }
      main.peerDependenciesMeta = { 'optional-integration': { optional: true } }
      packages[path + '/node_modules/sample-units'].dependencies = { 'sample-catalog': '*' }
      packages['node_modules/sample-catalog'] = { ...main, dependencies: {} }
    }),
    { packages: 3 },
  )
  for (const edit of [
    (packages) => {
      delete packages['node_modules/sample-units']
    },
    (_packages, main) => {
      main.peerDependencies = { 'additional-reader': '^2' }
    },
    (_packages, main) => {
      main.version = '2.3.2'
    },
    (packages) => {
      packages[''].dependencies.other = '1.0.0'
    },
    (packages) => {
      packages['node_modules/sample-units'].integrity = 'any'
    },
    (packages) => {
      packages['node_modules/sample-units'].version = '~1.0.2'
    },
    (packages) => {
      packages['node_modules/sample-units'].link = true
    },
    (packages) => {
      packages['node_modules/../other'] = packages['node_modules/sample-units']
    },
    (packages) => {
      packages['node_modules/sample-units'].resolved = 'file:relative.tgz'
    },
    (packages) => {
      packages['node_modules/sample-units'].resolved =
        'https://sample:fixture@example.invalid/a.tgz'
    },
  ])
    assert.throws(() => inspect(edit), /application_lock/)
})

test(
  'an owner verifies, downloads and repairs one team application lock while program readiness and the second installation remain independent',
  { timeout: 120000 },
  async (t) => {
    let visits = 0
    const registry = createServer((_req, res) => {
      visits++
      res.end()
    }).listen(0, '127.0.0.1')
    await once(registry, 'listening')
    t.after(() => new Promise((done) => registry.close(done)))
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const app = application('mcp'),
      program = app.definition.program
    const lock = lockDocument(program)
    for (const [location, row] of Object.entries(lock.packages)) {
      if (location)
        row.resolved = 'http://127.0.0.1:' + registry.address().port + '/read-only-fixture.tgz'
    }
    const bytes = pin(program, lock)
    const invalidApp = application('cli'),
      incomplete = lockDocument(invalidApp.definition.program)
    delete incomplete.packages['node_modules/sample-units']
    const invalidBytes = pin(invalidApp.definition.program, incomplete)
    async function adopt(name) {
      const input = { source: source([app, invalidApp]), target: { mode: 'new-team', name } }
      const view = await f.json('POST', preparations + '/preview', input)
      return (
        await f.json('POST', preparations, {
          ...input,
          requestId: randomUUID(),
          digest: view.digest,
          createAnother: true,
        })
      ).team
    }
    const team = await adopt('样品甲组'),
      second = await adopt('样品乙组')
    function edition(team, key) {
      const installed = team.resources.find((r) => r.resource.key === key)
      return {
        id: installed.id,
        path:
          '/api/teams/' +
          team.id +
          '/applications/' +
          installed.id +
          '/versions/' +
          installed.versionId +
          '/locks/' +
          installed.resource.definition.program.dependencyLock.sha256,
      }
    }
    const one = edition(team, app.key),
      two = edition(second, app.key)
    const browser = await firefox.launch()
    f.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const upload = (path, data) =>
      page.request.put(f.base + path, {
        headers: { 'content-type': 'application/octet-stream' },
        data,
      })
    assert.equal((await f.api('GET', one.path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', one.path + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await upload(one.path + '?asEmployee=' + randomUUID(), bytes)).status(), 403)
    assert.equal((await upload(one.path.replace(team.id, second.id), bytes)).status(), 404)
    assert.equal(
      (await f.api('GET', one.path.replace(program.dependencyLock.sha256, 'b'.repeat(64)))).status,
      409,
    )
    assert.equal((await upload(one.path, Buffer.from('different bytes'))).status(), 422)
    const wrong = edition(team, invalidApp.key)
    const rejected = await upload(wrong.path, invalidBytes)
    assert.equal(rejected.status(), 422)
    assert.equal((await rejected.json()).error, 'incomplete_application_lock')
    assert.deepEqual(await f.json('GET', wrong.path), { state: 'required' })
    await page.goto(
      f.base + '/#employees?' + new URLSearchParams({ team: team.id, resource: one.id }),
      { waitUntil: 'domcontentloaded' },
    )
    const panel = page.getByRole('region', { name: '依赖锁文件', exact: true })
    const file = { name: 'lock.json', mimeType: 'application/json', buffer: bytes }
    async function save() {
      await panel.locator('input[type=file]').setInputFiles(file)
      const saveFile = panel.getByRole('button', { name: '核验并保存文件' })
      await pressMouseOn(page, saveFile)
      const held = f.holdSuccessfulResponses('GET', one.path)
      try {
        await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await t.waitFor(() => assert.ok(held.count()), { timeout: 10000 })
        await page.mouse.up()
      } finally {
        held.release()
      }
      await panel.getByText('已核验依赖锁，含 2 个固定版本的程序包。').waitFor()
    }
    await save()
    const download = page.waitForEvent('download')
    await panel.getByRole('link', { name: '下载已核验的原件' }).click()
    assert.deepEqual(await readFile(await (await download).path()), bytes)
    assert.deepEqual(await f.json('GET', two.path), { state: 'required' })
    const row = (
      await f.ctx.database.pool.query(
        'SELECT id FROM team_resource_artifacts WHERE resource_id=$1',
        [one.id],
      )
    ).rows[0]
    await writeFile(join(f.dir, 'sealed', row.id, 'content'), Buffer.alloc(bytes.length))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await panel.getByText('已登记的文件缺失或损坏，请重新提供原件。').waitFor()
    assert.equal((await f.api('GET', one.path + '/file')).status, 409)
    await save()
    assert.deepEqual(await f.json('GET', one.path), {
      state: 'verified',
      bytes: bytes.length,
      packages: 2,
    })
    const roster = await f.json('GET', '/api/teams/' + team.id + '/readiness')
    assert.ok(roster.resources.find((r) => r.id === one.id).missing.includes('binding:program'))
    assert.equal((await f.api('GET', two.path + '/file')).status, 404)
    assert.equal(visits, 0)
  },
)
