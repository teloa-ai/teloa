import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { until } from './compose-project.mjs'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test('a material link only displays and records the document and edition the owner selected', async (t) => {
  const { ctx, base, json, closePeers, holdSuccessfulResponses } = await protocolFixture(t, {
    pairAssistant: false,
  })
  const team = await recordTeam(json, '资料阅读团队')
  const create = (body) =>
    json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      format: 'text',
      title: '同名阅读资料',
      body,
    })
  const first = await create('甲资料已选正文')
  const other = await create('乙资料独立正文')
  const versions = (id) => '/api/materials/' + id + '/versions'
  await json('POST', versions(first.documentId), {
    requestId: randomUUID(),
    expectedVersion: 1,
    format: 'text',
    title: '甲资料新版',
    body: '乙版本之外的甲资料新版',
  })
  const teamPath = '/api/teams/' + team.id + '/materials/' + first.documentId
  await json('PUT', teamPath + '/use', {
    expectedRevision: 0,
    use: { mode: 'fixed', version: 1, searchable: false },
  })
  const [otherBody, newerBody, otherHistory] = await Promise.all([
    json('GET', versions(other.documentId) + '/1'),
    json('GET', versions(first.documentId) + '/2'),
    json('GET', versions(other.documentId)),
  ])
  ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await ctx.lifecycle.flush()
  const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
  closePeers(() => browser.close())
  const context = await browser.newContext({ locale: 'zh-CN' })
  assert.ok(
    (
      await context.request.post(base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  const page = await context.newPage()
  const reader = page.locator('[data-library-reader]')
  const warning = reader.getByRole('alert')
  const retry = reader.getByRole('button', { name: '重试', exact: true })
  const visits = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/visits'))
      visits.push([new URL(request.url()).pathname, request.postDataJSON().version])
  })
  let substitute = otherBody
  const deliver = (route) => (substitute ? route.fulfill({ json: substitute }) : route.continue())
  await page.route('**' + versions(first.documentId) + '/1', deliver)
  await page.goto(base + '/#materials?id=' + first.documentId + '&version=1')
  await warning
    .or(reader.getByText(otherBody.body, { exact: true }))
    .first()
    .waitFor()
  assert.equal(
    await reader.getByText(otherBody.body, { exact: true }).count(),
    0,
    'the other document cannot appear on this link',
  )
  await warning.waitFor()
  assert.deepEqual(visits, [])

  async function retryWith(value, path) {
    const recovery = value === null ? holdSuccessfulResponses('GET', path) : undefined
    substitute = value
    await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === path && response.request().method() === 'GET',
      ),
      retry.click().finally(() => recovery?.release()),
    ])
  }
  const firstEdition = versions(first.documentId) + '/1'
  await retryWith(newerBody, firstEdition)
  await warning.waitFor()
  assert.equal(await reader.getByText(newerBody.body, { exact: true }).count(), 0)
  assert.deepEqual(visits, [])
  const visited = page.waitForResponse(
    (r) => new URL(r.url()).pathname.endsWith('/' + first.documentId + '/visits') && r.ok(),
  )
  await retryWith(null, firstEdition)
  await reader.getByText('甲资料已选正文', { exact: true }).waitFor()
  await visited
  assert.deepEqual(visits, [['/api/material-library/items/' + first.documentId + '/visits', 1]])

  await page.route('**' + versions(first.documentId), (route) =>
    route.fulfill({ json: otherHistory }),
  )
  await page.goto(base + '/?history-check#materials?id=' + first.documentId)
  await warning.waitFor()
  assert.equal(await reader.getByRole('combobox').count(), 0)
  assert.equal(await reader.getByText(otherBody.body, { exact: true }).count(), 0)
  // A background refresh can already recover the reader while Playwright moves to the retry button.
  // Hold the real replies until both the other device's change and the owner's retry reach the platform.
  const recovery = holdSuccessfulResponses('GET', versions(first.documentId))
  try {
    await page.unroute('**' + versions(first.documentId))
    await create('触发资料目录更新')
    await until(recovery.count, (n) => n > 0, 'background version check')
    const previousReads = recovery.count()
    await retry.click()
    await until(recovery.count, (n) => n > previousReads, 'owner retries the original history')
  } finally {
    recovery.release()
  }
  await reader.getByText(newerBody.body, { exact: true }).waitFor()

  substitute = otherBody
  await page.route('**' + teamPath + '/versions/1', deliver)
  await page.goto(
    base + '/#materials?view=team&team=' + team.id + '&id=' + first.documentId + '&version=1',
  )
  await warning.waitFor()
  assert.equal(await reader.getByText(otherBody.body, { exact: true }).count(), 0)
  await retryWith(newerBody, teamPath + '/versions/1')
  await warning.waitFor()
  assert.equal(await reader.getByText(newerBody.body, { exact: true }).count(), 0)
  const teamEdition = teamPath + '/versions/1'
  const slowEdition = holdSuccessfulResponses('GET', teamEdition)
  try {
    substitute = null
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await until(slowEdition.count, (n) => n > 0, 'the team is rechecking the selected edition')
    assert.ok(
      await retry.isVisible(),
      'the original retry remains available until the team edition is verified',
    )
    assert.equal(await reader.getByText(otherBody.body, { exact: true }).count(), 0)
    const previousReads = slowEdition.count()
    await retry.click()
    await until(slowEdition.count, (n) => n > previousReads, 'retry reads the same team edition')
  } finally {
    slowEdition.release()
  }
  const teamBody = reader.getByText('甲资料已选正文', { exact: true })
  await teamBody.waitFor()
  const recheck = holdSuccessfulResponses('GET', teamEdition)
  try {
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await until(recheck.count, (n) => n > 0, 'the open team material is being rechecked')
    assert.equal(
      await teamBody.count(),
      0,
      'previously readable content is hidden during revalidation',
    )
  } finally {
    recheck.release()
  }
  await teamBody.waitFor()
})

test(
  'material reads, retrieval and redistribution follow the current team grant and fixed edition',
  { timeout: 120000 },
  async (t) => {
    const { json, api, ctx } = await protocolFixture(t, { pairAssistant: false })
    const a = await recordTeam(json, '资料甲'),
      b = await recordTeam(json, '资料乙')
    const original = '  ' + '界'.repeat(1018) + '跨段检索术语 ' + '🌱说明\r\n',
      digest = createHash('sha256').update(original).digest('hex')
    const input = {
      source: { kind: 'file-import', name: 'guide.md' },
      format: 'markdown',
      title: '同名资料',
      body: original,
      requestId: randomUUID(),
    }
    const [one, replay] = await Promise.all([
      json('POST', '/api/materials', input),
      json('POST', '/api/materials', input),
    ])
    assert.deepEqual(one, replay)
    assert.equal(one.digest, digest)
    assert.equal((await api('POST', '/api/materials', { ...input, title: '改参' })).status, 409)
    assert.equal(
      (
        await api('POST', '/api/materials', {
          ...input,
          source: { kind: 'file-import', name: '../other.md' },
        })
      ).status,
      422,
    )
    const v = '/api/materials/' + one.documentId + '/versions',
      team = (id) => '/api/teams/' + id + '/materials',
      use = (id) => team(id) + '/' + one.documentId + '/use'
    assert.equal((await api('GET', v + '/1', undefined, '')).status, 401)
    assert.equal((await json('GET', v + '/1')).body, original)
    assert.equal((await json('GET', v + '/1')).distributable, false)
    assert.equal(
      (await json('GET', team(a.id))).items.some((item) => item.documentId === one.documentId),
      false,
    )
    assert.equal((await api('GET', team(b.id) + '/' + one.documentId + '/versions/1')).status, 404)
    const fixed = { expectedRevision: 0, use: { mode: 'fixed', version: 1, searchable: true } }
    const grant = await json('PUT', use(a.id), fixed)
    assert.deepEqual(await json('PUT', use(a.id), fixed), grant)
    const search = (id, q) => json('GET', team(id) + '/search?q=' + encodeURIComponent(q))
    assert.equal((await search(a.id, '跨段检索术语')).items[0].digest, digest)
    assert.deepEqual((await search(b.id, '同名资料')).items, [])
    assert.equal((await json('GET', v + '/1')).distributable, false)
    const revised = {
      expectedVersion: 1,
      format: 'markdown',
      title: '同名资料',
      body: '更新的内容\n',
    }
    const receipts = await Promise.all([
      api('POST', v, { ...revised, requestId: randomUUID() }),
      api('POST', v, { ...revised, requestId: randomUUID() }),
    ])
    assert.deepEqual(receipts.map((r) => r.status).sort(), [200, 409])
    assert.deepEqual(
      (await json('GET', v)).versions.map((row) => row.version),
      [2, 1],
    )
    assert.equal((await api('GET', team(a.id) + '/' + one.documentId + '/versions/2')).status, 404)
    await json('PUT', use(b.id), {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: false },
    })
    assert.deepEqual((await search(b.id, '更新')).items, [])
    assert.equal(
      (await json('GET', team(b.id) + '/' + one.documentId + '/versions/2')).body,
      revised.body,
    )
    await json('PUT', v + '/1/distribution', { expectedRevision: 0, allowed: true })
    assert.equal((await json('GET', v + '/2')).distributable, false)
    await json('PUT', use(a.id), { expectedRevision: 1, use: { mode: 'remove' } })
    assert.deepEqual((await search(a.id, '跨段检索术语')).items, [])
    assert.equal((await api('GET', team(a.id) + '/' + one.documentId + '/versions/1')).status, 404)
    assert.equal((await api('PUT', use(a.id), fixed)).status, 409)
    assert.equal(
      (await json('GET', '/api/materials?q=' + encodeURIComponent('同名'))).items.length,
      1,
    )
    assert.equal((await json('GET', '/api/materials?q=nomatch')).items.length, 0)
    const { rows } = await ctx.database.pool.query(
      'SELECT count(*)::int AS n FROM material_versions WHERE document_id=$1',
      [one.documentId],
    )
    assert.equal(rows[0].n, 2)
  },
)

test(
  'Firefox imports UTF-8, keeps the second editor draft through a conflict, and reads the original edition',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, json, closePeers } = await protocolFixture(t, { pairAssistant: false })
    const a = await recordTeam(json, '浏览器资料团队')
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    closePeers(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1340, height: 900 },
    })
    const page = await context.newPage()
    const errors = []
    context.on('page', (p) => p.on('pageerror', (error) => errors.push(error.message)))
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.getByRole('button', { name: '资料', exact: true }).click()
    const original = '  合成手册：版本一\n'
    await page
      .locator('input[type=file][accept=".md,.txt"]')
      .setInputFiles({ name: 'manual.txt', mimeType: 'text/plain', buffer: Buffer.from(original) })
    await page.getByRole('button', { name: '保存版本' }).click()
    await page.getByRole('heading', { name: 'manual.txt' }).waitFor()
    const id = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('id')
    assert.ok(id)
    const second = await context.newPage()
    await second.goto(page.url())
    await Promise.all(
      [page, second].map((p) => p.getByRole('button', { name: '编辑资料' }).click()),
    )
    await page.getByRole('tabpanel').locator('textarea').fill('A稿\n')
    await second.getByRole('tabpanel').locator('textarea').fill('保留的 B 稿\n')
    await page.getByRole('button', { name: '保存版本' }).click()
    await page.getByRole('button', { name: '编辑资料' }).waitFor()
    const unrelated = await json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      title: 'manual.txt',
      format: 'text',
      body: '独立资料的修改',
    })
    const unrelatedEdition = await json(
      'GET',
      '/api/materials/' + unrelated.documentId + '/versions/1',
    )
    const latest = '**/api/materials/' + id + '/versions/2'
    await second.route(latest, (route) => route.fulfill({ json: unrelatedEdition }))
    const revisionWrites = []
    second.on('request', (req) => {
      if (
        req.method() === 'POST' &&
        new URL(req.url()).pathname === '/api/materials/' + id + '/versions'
      )
        revisionWrites.push(req.postDataJSON().requestId)
    })
    await second.getByRole('button', { name: '保存版本' }).click()
    const retryRead = second.getByRole('button', { name: '重试', exact: true })
    await retryRead.waitFor()
    assert.equal(await second.getByText(unrelatedEdition.body, { exact: true }).count(), 0)
    assert.equal(await second.getByRole('button', { name: /保留草稿/ }).count(), 0)
    assert.equal(await second.getByRole('button', { name: '保存版本' }).isDisabled(), true)
    await second.unroute(latest)
    await retryRead.click()
    await second.getByRole('alert').getByText('A稿').waitFor()
    assert.equal(revisionWrites.length, 1, 'checking the conflict did not submit the edit again')
    assert.equal(
      await second.getByRole('tabpanel').locator('textarea').inputValue(),
      '保留的 B 稿\n',
    )
    await second.getByRole('button', { name: /保留草稿/ }).click()
    await second.getByRole('button', { name: '保存版本' }).click()
    await second.getByRole('button', { name: '编辑资料' }).waitFor()
    const version = second.getByLabel('资料版本', { exact: true })
    await version.selectOption('1')
    await second.getByText('合成手册：版本一', { exact: true }).waitFor()
    const changed = second.waitForResponse(
      (r) => r.url().endsWith('/1/distribution') && r.request().method() === 'PUT' && r.ok(),
    )
    await second.getByLabel('允许分发第 1 版').click()
    await changed
    await second.locator('label input:checked').first().waitFor()
    await second.getByLabel('业务团队', { exact: true }).selectOption(a.id)
    const pinned = second.waitForResponse(
      (r) => r.url().endsWith('/use') && r.request().method() === 'PUT' && r.ok(),
    )
    await second.getByRole('button', { name: /固定.*1|停在.*1/ }).click()
    await pinned
    assert.equal((await json('GET', '/api/teams/' + a.id + '/materials/' + id + '/use')).version, 1)
    assert.equal((await json('GET', '/api/materials/' + id + '/versions/1')).body, original)
    assert.equal((await json('GET', '/api/materials/' + id + '/versions/3')).body, '保留的 B 稿\n')
    assert.deepEqual(errors, [])
  },
)
