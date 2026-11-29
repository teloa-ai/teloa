import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'

const digest = (value) => createHash('sha256').update(value).digest('hex')
const method = '---\nname: Reading-Desk\n---\n\n核对表格的两列，并记录方法版本。\n'
const fileRows = [
  ['SKILL.md', Buffer.from(method)],
  ['examples/count.bin', Buffer.from([0, 255, 30, 99])],
  ['notes/table.md', Buffer.from('核对两个读数。\n')],
]
const inventory = (files) =>
  files.map(([path, body]) => ({ path, bytes: body.length, digest: digest(body) }))
const metadata = { id: 'Reading-Desk', title: 'Reading-Desk', version: '1.0.0', categories: [] }
const root = '/api/skill-library'
test(
  'a local skill import keeps the original files and edition after failed, repeated and competing uploads',
  { timeout: 95000 },
  async (t) => {
    const { ctx, api, base, json, dir } = await protocolFixture(t, { pairAssistant: false })
    const login = await api('POST', '/api/session/login', { password: 'synthetic owner' })
    const cookie = login.headers.get('set-cookie').split(';')[0]
    const upload = (id, body, session = cookie) =>
      fetch(base + root + '/imports/' + id + '/content', {
        method: 'PUT',
        headers: { cookie: session, 'content-type': 'application/octet-stream' },
        body,
      })
    const request = { requestId: randomUUID(), metadata, files: inventory(fileRows) }
    assert.equal((await api('POST', root + '/imports', request, '')).status, 401)
    for (const files of [
      [{ ...request.files[0], path: '../SKILL.md' }],
      [request.files[0], request.files[0]],
      [request.files[0], { ...request.files[1], path: 'nested/SKILL.md' }],
      [{ ...request.files[0], bytes: 2 * 1024 * 1024 + 1 }],
      Array.from({ length: 12 }, (_, i) => ({
        ...request.files[0],
        path: i === 0 ? 'SKILL.md' : 'data' + String(i).padStart(2, '0'),
        bytes: 2 * 1024 * 1024,
      })),
    ])
      assert.equal((await api('POST', root + '/imports', { ...request, files })).status, 422)
    const ticket = await json('POST', root + '/imports', request)
    assert.equal(ticket.ready, false)
    assert.deepEqual(await json('GET', root), { items: [] })
    assert.equal((await api('GET', root + '/' + ticket.id)).status, 404)
    const retry = await json('POST', root + '/imports', { ...request, requestId: randomUUID() })
    assert.equal(retry.id, ticket.id)
    const variant = { ...request, metadata: { ...metadata, title: '另一个内容' } }
    assert.equal((await api('POST', root + '/imports', variant)).status, 409)
    const competitor = await json('POST', root + '/imports', {
      ...variant,
      requestId: randomUUID(),
    })
    const bytes = Buffer.concat(fileRows.map((e) => e[1])),
      damaged = Buffer.from(bytes)
    damaged[0] ^= 1
    assert.equal((await upload(ticket.id, bytes, '')).status, 401)
    assert.equal((await upload(ticket.id, bytes.subarray(1))).status, 422)
    assert.equal((await upload(ticket.id, damaged)).status, 422)
    assert.equal((await api('GET', root + '/' + ticket.id)).status, 404)
    const invalid = Buffer.from([255, 254])
    const bad = await json('POST', root + '/imports', {
      requestId: randomUUID(),
      metadata: { ...metadata, id: 'invalid-text' },
      files: inventory([['SKILL.md', invalid]]),
    })
    assert.equal((await upload(bad.id, invalid)).status, 422)
    assert.equal((await api('GET', root + '/' + bad.id)).status, 404)
    const accepted = await Promise.all([upload(ticket.id, bytes), upload(competitor.id, bytes)])
    assert.deepEqual(accepted.map((r) => r.status).sort(), [200, 409])
    const winner = accepted[0].ok ? ticket : competitor
    assert.equal((await upload(winner.id, bytes)).status, 200)
    assert.equal((await json('GET', root)).items.length, 1)
    const saved = await json('GET', root + '/' + winner.id)
    assert.equal(saved.text, method)
    assert.deepEqual(saved.files, request.files)
    assert.equal(saved.digest, winner.digest)
    assert.equal(
      (await api('GET', root + '/' + winner.id + '?asEmployee=' + randomUUID())).status,
      403,
    )
    const download = await api('GET', root + '/' + winner.id + '/files/1')
    assert.equal(download.headers.get('content-type'), 'application/octet-stream')
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), fileRows[1][1])
    const [teams, grants] = await Promise.all([
      ctx.database.pool.query('SELECT count(*)::int AS count FROM teams WHERE NOT is_general'),
      ctx.database.pool.query('SELECT count(*)::int AS count FROM employee_tool_grants'),
    ])
    assert.equal(teams.rows[0].count, 0)
    assert.equal(grants.rows[0].count, 0)
    await writeFile(join(dir, 'sealed', winner.id, 'content'), damaged)
    assert.equal((await api('GET', root + '/' + winner.id + '/files/0')).status, 409)
    const restore = await json('POST', root + '/imports', {
      ...request,
      requestId: randomUUID(),
      metadata: saved.metadata,
    })
    assert.equal(restore.id, winner.id)
    assert.equal(restore.ready, false)
    assert.equal((await upload(restore.id, bytes)).status, 200)
    assert.equal((await json('GET', root + '/' + winner.id)).digest, winner.digest)
  },
)

test(
  'the original skill directory dialog saves, reopens and previews its selected files on desktop and narrow screens',
  { timeout: 95000 },
  async (t) => {
    const { dir, base, ctx, json } = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const folder = join(dir, 'skill-directory')
    await mkdir(join(folder, 'examples'), { recursive: true })
    await mkdir(join(folder, 'notes'), { recursive: true })
    for (const [path, bytes] of fileRows) await writeFile(join(folder, path), bytes)
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 850 } })
    page.setDefaultTimeout(10000)
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const entry = base + '/#market?type=skill'
    const [directory] = await Promise.all([
      page.waitForResponse(base + root),
      page.goto(entry, { waitUntil: 'domcontentloaded' }),
    ])
    assert.deepEqual((await directory.json()).items, [])
    const open = page.getByRole('button', { name: '导入技能', exact: true })
    const menu = page.locator('summary[aria-label="创建或导入"]')
    const dialog = page.getByRole('dialog', { name: '导入独立技能' })
    await menu.click()
    await open.click()
    await dialog.getByLabel('独立技能目录').setInputFiles(folder)
    await dialog.getByText('本地版本 v1.0.0', { exact: true }).waitFor()
    await dialog.locator('summary').click()
    await dialog.getByLabel('资源标识', { exact: true }).fill('wrong id')
    const save = dialog.getByRole('button', { name: '保存技能内容', exact: true })
    await save.click()
    await dialog.locator('[aria-invalid="true"]').waitFor()
    assert.equal((await json('GET', root)).items.length, 0)
    await dialog.getByLabel('资源标识', { exact: true }).fill(metadata.id)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await menu.click()
    await open.click()
    await dialog.getByText('本地版本 v1.0.0', { exact: true }).waitFor()
    const screenshot = async (name, locator) => {
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await locator.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, name),
          animations: 'disabled',
        })
      }
    }
    await screenshot('current-skill-import-desktop.png', dialog)
    await page.setViewportSize({ width: 390, height: 844 })
    await screenshot('current-skill-import-narrow.png', dialog)
    await page.route(
      '**/api/skill-library/imports/*/content',
      async (route) => {
        const stored = await route.fetch()
        assert.equal(stored.status(), 200)
        await route.abort('failed')
      },
      { times: 1 },
    )
    await save.click()
    await dialog.getByRole('alert').waitFor()
    const original = (await json('GET', root)).items
    assert.equal(original.length, 1)
    await save.click()
    const title = page.getByRole('heading', { name: metadata.title, exact: true })
    await title.waitFor()
    const href = page.url()
    assert.ok(href.includes('localSkill='))
    const library = await json('GET', root)
    assert.equal(library.items.length, 1)
    assert.equal(library.items[0].id, original[0].id)
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 850 })
      await page.reload()
      await title.waitFor()
      assert.equal(await page.locator('article pre').first().textContent(), method)
      await page.locator('summary').filter({ hasText: '配套文件' }).click()
      const binary = page
        .locator('li')
        .filter({ has: page.locator('summary').filter({ hasText: 'examples/count.bin' }) })
      await binary.locator('summary').click()
      await binary.getByText('此文件不能作为文本预览，可下载原始字节。', { exact: true }).waitFor()
      const download = page.waitForEvent('download')
      await binary.getByRole('button', { name: '下载原文件' }).click()
      const sample = await download
      assert.equal(sample.suggestedFilename(), 'count.bin')
      assert.deepEqual(await readFile(await sample.path()), fileRows[1][1])
      await page.getByRole('link', { name: '返回市场' }).click()
      const entry = page.getByRole('link', { name: /Reading-Desk/u })
      if (width === 1280) {
        await entry.and(page.locator(':focus')).waitFor({ timeout: 5000 })
      }
      await page.getByRole('searchbox').fill('reading-desk')
      await entry.press('Enter')
      await title.waitFor()
    }
  },
)
