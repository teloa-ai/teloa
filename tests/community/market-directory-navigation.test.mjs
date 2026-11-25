import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'market rows reopen the same edition and return the keyboard to its filtered directory',
  { timeout: 85000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const { teams, market } = await f.json('GET', '/api/catalog/teams')
    const pack = teams.find((e) => e.key === 'security-operations')
    const item = pack.resources.find((r) => r.kind === 'task-template')
    const foreign = market.entries.filter((e) => e.compatibility === 'browse-only').at(-1)
    const before = (await f.json('GET', '/api/teams')).teams.length
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const width of [1366, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        locale: 'zh-CN',
        reducedMotion: 'reduce',
      })
      assert.ok(
        (
          await context.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      const page = await context.newPage()
      page.setDefaultTimeout(8500)
      const parameters = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1])
      const focused = async (row) => {
        await row.waitFor()
        const handle = await row.elementHandle()
        await page.waitForFunction((el) => el === globalThis.document.activeElement, handle)
        await handle.dispose()
      }
      await page.goto(f.base + '/#market')
      const search = page.getByRole('searchbox')
      const team = page.locator('[data-catalog-row="security-operations"]')
      await team.waitFor()
      await search.fill(pack.title)
      await team.press('Enter')
      await page.getByRole('tab', { name: '包含资源' }).waitFor()
      assert.equal(parameters().get('package'), pack.key)
      assert.equal(parameters().get('version'), pack.version)
      assert.equal(parameters().get('source'), pack.source)
      await page.reload()
      await page.getByRole('tab', { name: '包含资源' }).waitFor()
      await page.getByRole('button', { name: '返回市场', exact: true }).click()
      await focused(team)
      assert.equal(await search.inputValue(), pack.title)

      await page.goto(f.base + '/#market?type=work-template')
      const resource = page
        .getByRole('button')
        .filter({ has: page.getByText(item.title, { exact: true }) })
      await resource.press('Enter')
      await page.getByRole('tab', { name: '包含资源' }).waitFor()
      assert.equal(
        parameters().get('resource'),
        [item.source, item.kind, item.key].join('/') + '@' + item.version,
      )
      const detail = page.url()
      await page.reload()
      await page.getByRole('tab', { name: '包含资源' }).waitFor()
      await page.goBack()
      await focused(resource)
      assert.equal(parameters().get('type'), 'work-template')
      const changed = new URL(detail)
      const missing = new URLSearchParams(changed.hash.split('?')[1])
      missing.set('resource', 'missing-resource@' + item.version)
      changed.hash = 'market?' + missing
      await page.goto(changed.href)
      await page.getByRole('alert').filter({ hasText: '该版本已不在当前目录中' }).waitFor()
      assert.equal(await page.getByRole('tab', { name: '准备团队' }).count(), 0)

      await page.goto(f.base + '/#market?type=all')
      const publication = page
        .locator('[data-teloa-catalog-entry="' + foreign.id + '"] button')
        .filter({ hasText: foreign.version })
      await publication.scrollIntoViewIfNeeded()
      await publication.focus()
      const top = () => publication.evaluate((el) => el.getBoundingClientRect().top)
      const previousTop = await top()
      await publication.press('Enter')
      const back = page.getByRole('button', { name: '返回市场', exact: true })
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      await page.waitForFunction(() => globalThis.document.activeElement?.closest('dialog')?.open)
      assert.equal(parameters().get('publication'), foreign.id)
      assert.equal(parameters().get('version'), foreign.version)
      assert.equal(await page.getByRole('button', { name: '添加', exact: true }).isDisabled(), true)
      await back.press('Enter')
      await focused(publication)
      const restoredTop = await top()
      assert.ok(
        Math.abs(restoredTop - previousTop) < 4,
        'row at ' +
          previousTop +
          ' before opening, ' +
          restoredTop +
          ' after returning on ' +
          width,
      )
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await page.goto(f.base + '/#market')
        const sample = page.locator('[data-catalog-row="teloa.grok-sales-team"]')
        await sample.press('Enter')
        await page.getByRole('dialog', { name: '销售协作团队' }).waitFor()
        const suffix = (width === 390 ? 'narrow' : 'desktop') + '.png'
        await page.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-market-detail-' + suffix),
          animations: 'disabled',
        })
        await page.keyboard.press('Escape')
        await focused(sample)
        await page.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-market-return-' + suffix),
          animations: 'disabled',
        })
      }
      await context.close()
    }
    assert.equal((await f.json('GET', '/api/teams')).teams.length, before)
  },
)
