import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { publicIdentity, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { collectAlerts } from './collection/alert-source.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

test(
  'a fresh offline owner opens removable fictitious records and creates an empty independent team from the identical release',
  { timeout: 90000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'teloa-bundled-example-'))
    await cp('team-packages', directory, { recursive: true })
    let attempted = 0
    const unavailable = createServer((_req, res) => {
      attempted++
      res.writeHead(503)
      res.end()
    }).listen(0, '127.0.0.1')
    await once(unavailable, 'listening')
    t.after(async () => {
      await new Promise((done) => unavailable.close(done))
      await rm(directory, { recursive: true, force: true })
    })
    const { ctx, base, api, json, journal, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
      catalog: {
        directory,
        indexUrl: 'http://127.0.0.1:' + unavailable.address().port + '/index.json',
      },
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const count = async (table) =>
      Number((await ctx.database.pool.query('SELECT count(*) AS n FROM ' + table)).rows[0].n)
    assert.equal(await count('team_package_cache'), 0)
    assert.equal(await count('official_team_catalog'), 0)
    assert.equal(await count('node_bindings'), 0)
    assert.equal((await json('GET', '/api/teams')).teams.length, 1)
    assert.equal((await api('GET', '/api/team-examples', undefined, '')).status, 401)
    const catalog = await json('GET', '/api/catalog/teams')
    const { package: ref } = (await json('GET', '/api/team-examples')).examples[0]
    const packageDir = join(directory, 'teams', ref.source, ref.key, ref.version),
      file = join(packageDir, 'example.json'),
      indexPath = join(directory, 'index.json')
    const sample = await readFile(file, 'utf8'),
      index = await readFile(indexPath, 'utf8')
    assert.equal(ref.digest, sha256(await readFile(join(packageDir, 'team.json'))))
    assert.equal(catalog.teams[0].exampleDigest, sha256(sample))
    const open = { requestId: randomUUID(), package: ref }
    await writeFile(file, sample + ' ')
    assert.equal((await api('POST', '/api/team-examples', open)).status, 422)
    // A validly hashed but internally inconsistent fixture also rolls back its team and records.
    const broken = JSON.parse(sample)
    broken.sources.push({ ...broken.sources[0], definition: 'missing-source' })
    const bytes = JSON.stringify(broken),
      changed = JSON.parse(index)
    changed.teams[0].exampleDigest = sha256(bytes)
    await writeFile(file, bytes)
    await writeFile(indexPath, JSON.stringify(changed))
    assert.equal((await api('POST', '/api/team-examples', open)).status, 422)
    assert.equal(await count('teams'), 1)
    assert.equal(await count('business_record_index'), 0)
    await writeFile(file, sample)
    await writeFile(indexPath, index)

    const browser = await firefox.launch()
    closePeers(() => browser.close())
    const context = await browser.newContext({ locale: 'zh-CN' })
    const page = await context.newPage(),
      outbound = []
    page.setDefaultTimeout(10000)
    const primary = Promise.withResolvers()
    const binding = Promise.withResolvers()
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin === base) {
        if (url.pathname === '/conversations/assistant') await primary.promise
        if (/^\/conversations\/[^/]+\/context$/.test(url.pathname)) await binding.promise
      }
      if (url.origin === base || ['data:', 'blob:'].includes(url.protocol)) return route.continue()
      outbound.push(url.origin)
      return route.abort()
    })
    await openWorkbenchPage(page, base, 'signed-out')
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    const [login] = await Promise.all([
      page.waitForResponse(base + '/api/session/login'),
      page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click(),
    ])
    assert.equal(login.status(), 200)
    assert.equal((await login.json()).status, 'signed-in')
    const exampleReply = (method) =>
      page.waitForResponse(
        (response) =>
          response.url() === base + '/api/team-examples' && response.request().method() === method,
      )
    const openExample = page.getByRole('button', { name: '看看示例', exact: true })
    await openExample.waitFor({ timeout: 30000 })
    const drag = await pressMouseOn(page, openExample)
    await page.mouse.move(drag.right + 40, drag.bottom + 40)
    await page.mouse.up()
    assert.equal(await count('teams'), 1)
    const press = await pressMouseOn(page, openExample)
    primary.resolve()
    // Loading the assistant environment shifts the button after the user has pressed it.
    await page.locator('[data-conversation-binding]').waitFor()
    assert.equal(
      await openExample.evaluate(
        (button, { clientX, clientY }) =>
          button.contains(button.ownerDocument.elementFromPoint(clientX, clientY)),
        press,
      ),
      false,
      'the button has moved away from the stationary pointer',
    )
    const [catalogue, creation] = await Promise.all([
      exampleReply('GET'),
      exampleReply('POST'),
      page.mouse.up().finally(() => binding.resolve()),
    ])
    assert.equal(catalogue.status(), 200)
    assert.deepEqual((await catalogue.json()).examples[0].package, ref)
    assert.equal(creation.status(), 200)
    const created = await creation.json()
    assert.deepEqual(created.package, ref)
    assert.equal(created.exampleDigest, sha256(sample))
    await page.waitForURL((url) => {
      if (!url.hash.startsWith('#business?')) return false
      const query = new URLSearchParams(url.hash.slice('#business?'.length))
      return query.get('team') === created.teamId && query.get('board') === created.dashboardId
    })
    await page.getByRole('heading', { name: '安全运营团队（示例）' }).waitFor()
    const cards = page.locator('[data-view-count]')
    await cards.first().waitFor()
    assert.deepEqual(await cards.allTextContents(), ['1', '1', '0'])
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await page.screenshot({ path: join(process.env.TELOA_UI_EVIDENCE, 'offline-example.png') })
    }
    const [opened, again] = await Promise.all([
      json('POST', '/api/team-examples', open),
      json('POST', '/api/team-examples', { ...open, requestId: randomUUID() }),
    ])
    assert.deepEqual(opened, created)
    assert.deepEqual(again, opened)
    assert.deepEqual(await json('POST', '/api/team-examples', open), opened)
    assert.equal(
      (
        await api('POST', '/api/team-examples', {
          ...open,
          package: { ...ref, digest: '0'.repeat(64) },
        })
      ).status,
      409,
    )
    const example = await json('GET', '/api/teams/' + opened.teamId)
    assert.equal(example.isExample, true)
    const source = (await json('GET', '/api/teams/' + example.id + '/sources')).sources[0]
    assert.deepEqual(
      [source.isExample, source.connectionId, source.collectorId],
      [true, null, null],
    )
    const sourceRoot =
      '/api/teams/' + example.id + '/sources/' + source.id + '/rules/' + source.ruleId
    assert.equal((await api('POST', sourceRoot + '/sync')).status, 409)
    assert.equal(
      (
        await api('PUT', sourceRoot + '/schedule', {
          enabled: true,
          everySeconds: 60,
          expectedRevision: 0,
        })
      ).status,
      409,
    )
    assert.equal(
      (
        await api('POST', '/api/nodes', {
          teamId: example.id,
          nodeKey: publicIdentity(journal.key),
        })
      ).status,
      409,
    )
    assert.equal(await count('work_turns'), 0)
    const path = '/api/team-preparations/preview'
    const [previewResponse] = await Promise.all([
      page.waitForResponse(base + path),
      page.getByRole('link', { name: '从此包创建正式团队' }).click(),
    ])
    assert.equal(previewResponse.status(), 200)
    const pinned = previewResponse.request().postDataJSON()
    assert.deepEqual(pinned.source, { kind: 'official', ...ref, bundled: true })
    assert.equal((await previewResponse.json()).digest, ref.digest)
    const changedSource = { ...pinned, source: { ...pinned.source, digest: '0'.repeat(64) } }
    const rejected = await api('POST', path, changedSource)
    assert.equal(rejected.status, 409)
    assert.equal((await rejected.json()).error, 'package_preview_changed')
    await page.getByRole('tab', { name: '准备团队' }).click()
    await page.getByLabel('团队名称').fill('正式值班组')
    const create = page.getByRole('button', { name: '确认创建团队' })
    assert.equal(await create.isEnabled(), true)
    await create.click()
    await page.getByRole('heading', { name: '正式值班组' }).waitFor()
    const formal = (await json('GET', '/api/teams')).teams.find((r) => r.name === '正式值班组')
    assert.notEqual(formal.id, example.id)
    assert.equal(formal.isExample, false)
    const stored = (
      await ctx.database.pool.query(
        'SELECT team_id,digest,version FROM team_preparations ORDER BY created_at',
      )
    ).rows
    assert.deepEqual(
      stored.map((r) => [r.digest, r.version]),
      [
        [ref.digest, ref.version],
        [ref.digest, ref.version],
      ],
    )
    const newTeam = await json('GET', '/api/teams/' + formal.id)
    assert.deepEqual(
      newTeam.resources.map((r) => r.digest).sort(),
      example.resources.map((r) => r.digest).sort(),
    )
    assert.notEqual(newTeam.environmentId, example.environmentId)
    assert.deepEqual((await json('GET', '/api/teams/' + formal.id + '/sources')).sources, [])
    assert.deepEqual((await json('GET', '/api/teams/' + formal.id + '/accounts')).accounts, [])
    const recordType = newTeam.resources.find((r) => r.resource.kind === 'record-type').id
    assert.deepEqual(
      (await json('GET', '/api/teams/' + formal.id + '/record-types/' + recordType)).rows,
      [],
    )
    assert.equal((await api('DELETE', '/api/team-examples/' + formal.id)).status, 404)
    const readRows = async (teamId, typeId) =>
      (await json('GET', '/api/teams/' + teamId + '/record-types/' + typeId)).rows
    const exampleType = example.resources.find((r) => r.resource.kind === 'record-type').id
    const sampleRows = await readRows(example.id, exampleType)
    assert.equal(sampleRows.length, 3)
    const employeeView = '?asEmployee=' + newTeam.employees[0].id
    const examples = '/api/team-examples'
    const receiptsBefore = await count('team_example_requests')
    for (const [method, path, body] of [
      ['GET', examples],
      ['GET', examples + '/' + example.id],
      ['POST', examples, { ...open, requestId: randomUUID() }],
      ['DELETE', examples + '/' + example.id],
    ]) {
      assert.equal((await api(method, path + employeeView, body)).status, 403)
      assert.equal((await api(method, path + employeeView, body, '')).status, 401)
    }
    assert.equal(await count('team_example_requests'), receiptsBefore)
    assert.deepEqual(await json('GET', examples + '/' + example.id), created)
    assert.deepEqual(await readRows(example.id, exampleType), sampleRows)
    const { facts } = await collectAlerts(t, json, newTeam, ['after-source-connected'])
    assert.deepEqual(
      (await readRows(formal.id, recordType)).map((r) => r.recordId),
      [facts[0].recordId],
    )
    assert.deepEqual(await readRows(example.id, exampleType), sampleRows)
    const exampleResource = example.resources.find((r) => r.resource.kind === 'application')
    const sameApplication = newTeam.resources.find(
      (r) => r.resource.kind === 'application' && r.resource.key === exampleResource.resource.key,
    )
    const detailPage = await context.newPage()
    const resourceLink = (team, resource) =>
      base + '/#employees?' + new URLSearchParams({ team, resource })
    const originalLink = resourceLink(example.id, exampleResource.id)
    await detailPage.goto(originalLink)
    const teamChoice = detailPage.getByRole('combobox', { name: '业务团队', exact: true })
    const readiness = detailPage.getByRole('heading', { name: '团队准备', exact: true })
    await readiness.waitFor()
    assert.equal(await teamChoice.inputValue(), example.id)
    await page.goto(base + '/#business?team=' + example.id + '&board=' + opened.dashboardId)
    // The directory cancels its sibling reads as soon as one confirms the team is gone.
    const teamPath = base + '/api/teams/' + example.id
    const scopedReads = [teamPath, teamPath + '/accounts', teamPath + '/readiness']
    const missingTeam = (response) =>
      scopedReads.includes(response.url()) && response.status() === 404
    const [, removal] = await Promise.all([
      detailPage.waitForResponse(missingTeam),
      page.waitForResponse(
        (response) =>
          response.url() === base + '/api/team-examples/' + example.id &&
          response.request().method() === 'DELETE',
      ),
      page.getByRole('button', { name: '移除示例团队' }).click(),
    ])
    assert.equal(removal.status(), 200)
    assert.deepEqual(await removal.json(), { teamId: example.id, removed: true })
    await readiness.waitFor({ state: 'hidden', timeout: 5000 })
    assert.equal(detailPage.url(), originalLink)
    assert.equal(await teamChoice.inputValue(), example.id)
    assert.equal(
      await detailPage
        .getByRole('button', { name: exampleResource.resource.title, exact: true })
        .count(),
      0,
    )
    const retry = detailPage.getByRole('button', { name: '重试', exact: true })
    const [retryResult] = await Promise.all([
      detailPage.waitForResponse(missingTeam),
      retry.press('Enter'),
    ])
    assert.equal(retryResult.status(), 404)
    await detailPage.goto(resourceLink(formal.id, sameApplication.id))
    await readiness.waitFor()
    assert.equal(await teamChoice.inputValue(), formal.id)
    await detailPage.close()
    await page.getByRole('heading', { name: '通用团队' }).waitFor()
    assert.equal((await api('GET', '/api/teams/' + example.id)).status, 404)
    assert.deepEqual(
      (await json('GET', '/api/work/plans')).items.map((p) => p.teamId),
      [formal.id],
    )
    assert.equal((await api('POST', '/api/team-examples', open)).status, 410)
    const changesBeforeRetry = await count('workbench_changes')
    assert.equal((await json('DELETE', '/api/team-examples/' + example.id)).removed, true)
    assert.equal(await count('workbench_changes'), changesBeforeRetry)
    assert.equal((await json('GET', '/api/teams/' + formal.id)).name, '正式值班组')
    const reopened = await json('POST', '/api/team-examples', { ...open, requestId: randomUUID() })
    assert.notEqual(reopened.teamId, example.id)
    assert.equal(attempted, 0)
    assert.deepEqual(outbound, [])
  },
)
