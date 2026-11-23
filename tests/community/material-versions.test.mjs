import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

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
    const browser = await firefox.launch()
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
    await second.getByRole('button', { name: '保存版本' }).click()
    await second.getByRole('alert').getByText('A稿').waitFor()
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
