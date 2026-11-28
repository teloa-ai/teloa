import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

test(
  'opening the bundled example retries the same package and respects later navigation',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, {
      pairAssistant: false,
      catalog: { directory: resolve('team-packages') },
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    f.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    const login = await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.equal(login.status(), 200)
    await openWorkbenchPage(page, f.base + '/#home', 'signed-in')
    const button = page.getByRole('button', { name: '看看示例', exact: true })
    const submitted = []
    let catalogReads = 0,
      created
    await page.route('**/api/team-examples', async (route) => {
      if (route.request().method() === 'GET') {
        catalogReads++
        return catalogReads === 1 ? route.continue() : route.fulfill({ json: { examples: [] } })
      }
      submitted.push(route.request().postDataJSON())
      const response = await route.fetch()
      const body = await response.json()
      if (submitted.length === 1) {
        created = body
        return route.fulfill({
          response,
          json: { ...body, package: { ...body.package, key: 'different-example' } },
        })
      }
      return route.fulfill({ response })
    })
    await button.press('Enter')
    await page.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' }).waitFor()
    assert.equal(new URL(page.url()).hash, '#home')
    await button.press('Enter')
    await page.locator('[data-dashboard="' + created.dashboardId + '"]').waitFor()
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('team'),
      created.teamId,
    )
    assert.equal(catalogReads, 1)
    assert.deepEqual(submitted, [submitted[0], submitted[0]])
    assert.deepEqual(
      (await f.json('GET', '/api/teams')).teams.filter((t) => t.isExample).map((t) => t.id),
      [created.teamId],
    )
    await page.unroute('**/api/team-examples')

    let previews = 0
    const previewPath = f.base + '/api/team-preparations/preview'
    const countPreviews = (request) => {
      if (request.url() === previewPath) previews++
    }
    page.on('request', countPreviews)
    await page.route(
      f.base + '/api/team-examples/' + created.teamId,
      async (route) => {
        const response = await route.fetch()
        const body = await response.json()
        await route.fulfill({ response, json: { ...body, teamId: randomUUID() } })
      },
      { times: 1 },
    )
    await page.getByRole('link', { name: '从此包创建正式团队' }).press('Enter')
    await page.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' }).waitFor()
    assert.equal(previews, 0)
    page.off('request', countPreviews)

    await page.evaluate(() => {
      globalThis.location.hash = 'home'
    })
    await button.waitFor()
    // Delay delivery of an actual server response past navigation within the same document.
    await page.evaluate(() => {
      const fetch = globalThis.fetch.bind(globalThis)
      globalThis.fetch = async (...args) => {
        const response = await fetch(...args)
        if (args[1]?.method === 'POST' && new URL(response.url).pathname === '/api/team-examples') {
          const body = await response.text()
          await new Promise((resolve) => {
            globalThis.deliverExampleReceipt = resolve
          })
          return new Response(body, { status: response.status, headers: response.headers })
        }
        return response
      }
    })
    await button.press('Enter')
    await page.waitForFunction(() => typeof globalThis.deliverExampleReceipt === 'function')
    await page.evaluate(() => {
      globalThis.location.hash = 'market'
    })
    await page.locator('[data-catalog-row="security-operations"]').waitFor()
    await page.evaluate(async () => {
      globalThis.deliverExampleReceipt()
      await new Promise((resolve) =>
        globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)),
      )
    })
    assert.equal(new URL(page.url()).hash, '#market')
    assert.equal(
      (await f.json('GET', '/api/team-examples/' + created.teamId)).teamId,
      created.teamId,
    )
  },
)
