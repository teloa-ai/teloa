import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { canonicalJson, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'signed market publications remain browsable and only an exact adapted version can prepare a team',
  { timeout: 120000 },
  async (t) => {
    const release = JSON.parse(await readFile('team-packages/index.json', 'utf8'))
    const snapshot = JSON.parse(await readFile('team-packages/market-directory.json', 'utf8'))
    const keys = generateKeyPairSync('ed25519'),
      hits = []
    const descriptor = (version) => ({
      format: 'teloa.market-catalog-entry/v1',
      id: 'sample.release-notes',
      version,
      kind: 'solution',
      solution: {
        title: { en: 'Release notes', 'zh-CN': '合成发行笔记' },
        summary: { en: 'Record changes', 'zh-CN': '记录变化' },
      },
      review: { status: 'approved', reviewedAt: '2026-11-22', reviewer: 'Synthetic reviewer' },
      recipe: 'synthetic-private-install-instructions',
    })
    const originals = [descriptor('1.0.0'), descriptor('2.0.0')]
    const index = {
      format: 'teloa.market-index/v2',
      catalogVersion: '9998.1.1.1',
      entries: originals,
    }
    const packageInfo = {
      source: 'sample',
      key: 'notes',
      version: '1.0.0',
      title: '合成笔记团队',
      description: '编辑合成笔记',
    }
    const material = {
      ...packageInfo,
      kind: 'material',
      dependencies: [],
      definition: { format: 'markdown', body: 'Synthetic release notes.' },
    }
    const document = JSON.stringify({
      format: 'teloa.team/v1',
      ...packageInfo,
      resources: [material],
    })
    const ref = ({ id, version, ...rest }) => ({
      id,
      version,
      digest: sha256(canonicalJson({ id, version, ...rest })),
    })
    const adapted = {
      ...packageInfo,
      digest: sha256(document),
      review: 'reviewed',
      resources: [],
      adaptedFrom: ref(originals[0]),
    }
    let bytes, signature
    const serve = (value) => {
      bytes = Buffer.from(JSON.stringify(value))
      signature = sign(null, bytes, keys.privateKey)
    }
    serve(index)
    const server = createServer((req, res) => {
      hits.push(req.url)
      if (req.url === '/index.json') return res.end(bytes)
      if (req.url === '/index.json.sig') return res.end(signature)
      if (req.url === '/teams/sample/notes/1.0.0/team.json') return res.end(document)
      res.writeHead(404).end()
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(
      () =>
        new Promise((done) => {
          server.closeAllConnections()
          server.close(done)
        }),
    )
    const directory = await mkdtemp(resolve(tmpdir(), 'teloa-catalog-'))
    t.after(() => rm(directory, { recursive: true, force: true }))
    await cp('team-packages', directory, { recursive: true })
    const { ctx, api, json, base, closePeers, holdSuccessfulResponses } = await protocolFixture(t, {
      pairAssistant: false,
      catalog: {
        directory,
        indexUrl: 'http://127.0.0.1:' + server.address().port + '/index.json',
        publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      },
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 900 } })
    const publicReviewCalls = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (
        /market-reviews|\/reviews(?:\/|$)|\/account\/connect\//.test(url.pathname) ||
        url.host === 'market.teloa.ai'
      )
        publicReviewCalls.push(url.host + url.pathname)
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const catalog = () => json('GET', '/api/catalog/teams')
    const refresh = () => api('POST', '/api/catalog/refresh', {})
    const target = { mode: 'new-team', name: '按版添加的笔记团队' }
    const previewPath = '/api/team-preparations/preview',
      applyPath = '/api/team-preparations'
    const source = (entry) => ({ kind: 'market', ...ref(entry) })
    const confirm = (entry) => ({
      source: source(entry),
      target,
      digest: adapted.digest,
      requestId: randomUUID(),
      createAnother: true,
    })
    const rejected = async (response, status, code) => {
      assert.equal(response.status, status)
      assert.equal((await response.json()).error, code)
    }
    const installed = await catalog()
    assert.equal(installed.market.catalogVersion, snapshot.catalogVersion)
    assert.equal(installed.market.entries.length, snapshot.entries.length)
    assert.ok(installed.market.entries.length > 0)
    assert.equal(
      installed.market.entries.filter((e) => e.compatibility === 'browse-only').length,
      snapshot.entries.length,
    )
    const contentsPath = (entry) =>
      '/api/catalog/publications/' +
      entry.id +
      '/versions/' +
      entry.version +
      '/contents?digest=' +
      entry.digest
    const covered = installed.market.entries.filter(
      (e) => e.kind === 'solution' || e.kind === 'dashboard',
    )
    assert.equal(covered.length, 6)
    for (const edition of covered) {
      const { contents } = await json('GET', contentsPath(edition))
      assert.equal(contents.digest, edition.digest)
      assert.ok(contents.resources.length)
      assert.ok(
        contents.resources.every((r) =>
          Object.keys(r).every((k) =>
            ['id', 'kind', 'title', 'translations', 'readOnly'].includes(k),
          ),
        ),
      )
    }
    const originalSales = covered.find((e) => e.id === 'teloa.grok-sales-team')
    const contentsFile = resolve(directory, 'market-package-contents.json')
    const publicBytes = await readFile(contentsFile, 'utf8')
    const modified = JSON.parse(publicBytes)
    modified.packages[0].resources[0].title += ' modified after release'
    for (const invalid of [JSON.stringify(modified), '{']) {
      await writeFile(contentsFile, invalid)
      await rejected(
        await api('GET', contentsPath(originalSales)),
        422,
        'market_contents_digest_mismatch',
      )
    }
    await rm(contentsFile)
    await rejected(
      await api('GET', contentsPath(originalSales)),
      422,
      'market_contents_digest_mismatch',
    )
    await writeFile(contentsFile, publicBytes)
    assert.equal(
      (await json('GET', contentsPath(originalSales))).contents.digest,
      originalSales.digest,
    )
    assert.equal((await api('GET', contentsPath(originalSales), undefined, '')).status, 401)
    assert.equal(
      (await api('GET', contentsPath({ ...originalSales, digest: '0'.repeat(64) }))).status,
      409,
    )
    const initialTeams = (await json('GET', '/api/teams')).teams.length
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.getByRole('navigation').getByRole('button', { name: '市场', exact: true }).click()
    await page.getByRole('navigation').getByRole('button', { name: '全部', exact: true }).click()
    const featured = installed.market.entries.find((e) => e.kind === 'dashboard')
    await page.getByRole('searchbox').fill(featured.id)
    const loadingContents = holdSuccessfulResponses('GET', contentsPath(featured))
    t.after(loadingContents.release)
    await page.locator('[data-teloa-catalog-entry="' + featured.id + '"] button').click()
    await page.getByRole('heading', { name: featured.title['zh-CN'], exact: true }).waitFor()
    assert.equal(await page.locator('[data-teloa-reviews]').count(), 0)
    assert.equal(await page.getByRole('button', { name: '添加', exact: true }).isDisabled(), true)
    const publication = page.getByRole('dialog', { name: featured.title['zh-CN'] })
    await publication.getByText(/仅供浏览/).waitFor()
    assert.equal(await loadingContents.received, 200)
    await pressMouseOn(page, publication.locator('summary'))
    loadingContents.release()
    await publication.locator('[data-market-contents]').waitFor()
    await page.mouse.up()
    await publication.getByText(featured.digest, { exact: true }).waitFor()
    await publication.getByText(featured.license, { exact: true }).waitFor()
    await publication
      .getByText(featured.capabilities.permissions[0]['zh-CN'], { exact: true })
      .waitFor()
    assert.deepEqual(hits, [])
    await page.getByRole('button', { name: /返回/ }).click()
    await page.getByRole('button', { name: '更新官方目录' }).click()
    await until(
      catalog,
      (r) => r.market.catalogVersion === index.catalogVersion,
      'signed directory selected',
    )
    await page.getByRole('button', { name: '查看目录版本' }).click()
    await page.getByRole('tooltip').filter({ hasText: index.catalogVersion }).waitFor()
    await page.keyboard.press('Escape')
    const listing = await catalog()
    assert.equal((await api('GET', contentsPath(originalSales))).status, 404)
    for (const entry of listing.market.entries) {
      assert.deepEqual(await json('GET', contentsPath(entry)), { contents: null })
    }
    assert.deepEqual(
      listing.market.entries.map((e) => e.compatibility),
      ['browse-only', 'browse-only'],
    )
    assert.ok(!JSON.stringify(listing).includes('synthetic-private-install-instructions'))
    await rejected(
      await api('POST', previewPath, { source: source(originals[0]), target }),
      409,
      'market_version_not_adapted',
    )
    await rejected(
      await api('POST', applyPath, confirm(originals[1])),
      409,
      'market_version_not_adapted',
    )
    assert.equal((await json('GET', '/api/teams')).teams.length, initialTeams)
    assert.equal(hits.filter((p) => p.includes('/teams/')).length, 0)
    serve({ ...release, revision: release.revision + 1, teams: [...release.teams, adapted] })
    assert.equal((await refresh()).status, 200)
    assert.deepEqual(
      (await catalog()).market.entries.map((e) => e.compatibility),
      ['adapted', 'browse-only'],
    )
    const preview = await json('POST', previewPath, { source: source(originals[0]), target })
    assert.equal(preview.digest, adapted.digest)
    assert.equal(preview.review, 'reviewed')
    await rejected(
      await api('POST', previewPath, {
        source: { ...source(originals[0]), digest: '0'.repeat(64) },
        target,
      }),
      409,
      'market_entry_changed',
    )
    await rejected(
      await api('POST', applyPath, confirm(originals[1])),
      409,
      'market_version_not_adapted',
    )
    await page.reload()
    await page.getByRole('navigation').getByRole('button', { name: '市场', exact: true }).click()
    await page.getByRole('searchbox').fill('合成发行笔记')
    const adaptedRow = page
      .locator('[data-teloa-catalog-entry="sample.release-notes"]')
      .filter({ hasText: '1.0.0' })
    await adaptedRow.getByRole('button').click()
    await page.getByRole('button', { name: '添加', exact: true }).click()
    await page.getByRole('tab', { name: '准备团队' }).click()
    await page.getByLabel('团队名称').fill(target.name)
    await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().endsWith('/api/catalog/teams') &&
          resp.request().method() === 'GET' &&
          resp.ok(),
      ),
      page.getByRole('button', { name: '确认创建团队' }).click(),
    ])
    await page.getByRole('heading', { name: target.name, exact: true }).waitFor()
    const after = (await json('GET', '/api/teams')).teams
    assert.equal(after.length, initialTeams + 1)
    const fresh = after.find((team) => team.name === target.name)
    const detail = await json('GET', '/api/teams/' + fresh.id)
    assert.deepEqual(
      detail.resources.map((r) => r.resource.kind),
      ['material'],
    )

    // Withdraw the adaptation after the first preview, with a second confirmation waiting for the workspace lock.
    const guard = await ctx.database.pool.connect()
    let pending
    try {
      await guard.query('BEGIN')
      await guard.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('prepare:'||id::text,0)) FROM workspaces",
      )
      pending = api('POST', applyPath, confirm(originals[0]))
      await until(
        () =>
          ctx.database.pool.query(
            "SELECT 1 FROM pg_stat_activity WHERE wait_event='advisory' AND query LIKE '%hashtextextended($1,0)%'",
          ),
        (q) => q.rowCount > 0,
        'second confirmation waiting',
      )
      serve({ ...release, revision: release.revision + 2 })
      assert.equal((await refresh()).status, 200)
    } finally {
      await guard.query('ROLLBACK')
      guard.release()
    }
    await rejected(await pending, 409, 'market_version_not_adapted')
    assert.equal((await json('GET', '/api/teams')).teams.length, initialTeams + 1)

    serve({ ...index, catalogVersion: '9998.1.1.0' })
    await rejected(await refresh(), 409, 'catalog_revision_conflict')
    serve({ ...index, entries: [originals[1]] })
    await rejected(await refresh(), 409, 'catalog_revision_conflict')
    serve({ ...index, catalogVersion: '9998.1.1.2', entries: [originals[0], originals[0]] })
    await rejected(await refresh(), 422, 'invalid_market_directory')
    signature = Buffer.alloc(64)
    await rejected(await refresh(), 422, 'catalog_signature_invalid')
    assert.deepEqual((await catalog()).market, listing.market)
    assert.deepEqual(publicReviewCalls, [])
    assert.deepEqual(errors, [])
  },
)
