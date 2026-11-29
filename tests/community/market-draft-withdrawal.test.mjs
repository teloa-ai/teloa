import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'a signed catalog withdrawal during assistant selection or append preserves each original private draft',
  { timeout: 85000 },
  async (t) => {
    const keys = generateKeyPairSync('ed25519')
    const bytes = Buffer.from(
      JSON.stringify({
        format: 'teloa.market-index/v2',
        catalogVersion: '9999.1.1.1',
        entries: [],
      }),
    )
    const signature = sign(null, bytes, keys.privateKey)
    const server = createServer((req, res) => {
      if (req.url === '/index.json') return res.end(bytes)
      if (req.url === '/index.json.sig') return res.end(signature)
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
    const f = await protocolFixture(t, {
      pairAssistant: false,
      catalog: {
        indexUrl: 'http://127.0.0.1:' + server.address().port + '/index.json',
        publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      },
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const personal = await f.json('POST', '/conversations/assistant', {})
    const teamsBefore = (await f.json('GET', '/api/teams')).teams.map((team) => team.id).sort()
    const listing = (await f.json('GET', '/api/catalog/teams')).market.entries.find(
      (e) => e.id === 'teloa.grok-sales-team',
    )
    const contents =
      '/api/catalog/publications/' +
      listing.id +
      '/versions/' +
      listing.version +
      '/contents?digest=' +
      listing.digest
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    async function market(draft) {
      const page = await browser.newPage({ locale: 'zh-CN' })
      page.setDefaultTimeout(12000)
      assert.ok(
        (
          await page.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      await openWorkbenchPage(page, f.base + '/#conversation=' + personal.id, 'signed-in')
      await page.locator('[data-composer-input]').fill(draft)
      await page.goto(f.base + '/#market', { waitUntil: 'domcontentloaded' })
      await page.locator('[data-catalog-row="teloa.grok-sales-team"]').click()
      const dialog = page.getByRole('dialog', { name: '销售协作团队' })
      await dialog.locator('[data-market-contents]').waitFor()
      return { page, dialog, ask: dialog.getByRole('button', { name: '先问问它适不适合我' }) }
    }
    const occupied = await market('保留这段私人草稿'),
      empty = await market('')
    await occupied.ask.click()
    const append = occupied.dialog.getByRole('button', { name: '追加到原草稿' })
    await append.waitFor()
    const checking = Promise.withResolvers(),
      finishCheck = Promise.withResolvers()
    const contentsURL = f.base + contents
    await occupied.page.route(contentsURL, async (route) => {
      const response = await route.fetch()
      checking.resolve()
      await finishCheck.promise
      await route.fulfill({ response }).catch(() => {})
    })
    try {
      await append.click()
      await checking.promise
      await occupied.dialog.getByRole('button', { name: '取消', exact: true }).click()
    } finally {
      finishCheck.resolve()
      await occupied.page.unrouteAll({ behavior: 'wait' })
    }
    await append.waitFor({ state: 'hidden' })
    await occupied.ask.click()
    await append.waitFor()
    const accepted = Promise.withResolvers(),
      release = Promise.withResolvers()
    await empty.page.route('**/conversations/assistant', async (route) => {
      const response = await route.fetch()
      accepted.resolve()
      await release.promise
      await route.fulfill({ response }).catch(() => {})
    })
    try {
      await empty.ask.click()
      await accepted.promise
      await f.json('POST', '/api/catalog/refresh', {})
      assert.equal((await f.api('GET', contents)).status, 404)
    } finally {
      release.resolve()
    }
    await append.click()
    for (const [view, expected] of [
      [occupied, '保留这段私人草稿'],
      [empty, ''],
    ]) {
      const result = await Promise.race([
        view.dialog
          .getByRole('alert')
          .filter({ hasText: '暂时读不到这个模板带来的内容。' })
          .waitFor()
          .then(() => 'withdrawn'),
        view.page
          .waitForURL((url) => url.hash === '#conversation=' + personal.id)
          .then(() => 'inserted'),
      ])
      assert.equal(result, 'withdrawn')
      await view.page.goto(f.base + '/#conversation=' + personal.id, {
        waitUntil: 'domcontentloaded',
      })
      const draft = view.page.locator('[data-composer-input]')
      await draft.waitFor()
      assert.equal((await draft.innerText()).trim(), expected)
    }
    assert.equal(
      (await f.json('GET', '/conversations/' + personal.id + '/messages')).messages.length,
      0,
    )
    assert.deepEqual(
      (await f.json('GET', '/api/teams')).teams.map((team) => team.id).sort(),
      teamsBefore,
    )
  },
)
