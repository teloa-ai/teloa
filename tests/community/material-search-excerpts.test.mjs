import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { clickDuringUpdate } from './pointer-fixture.mjs'

test(
  'a search hit opens its original passage and line numbers in an authorized edition',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, api, base, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '交接资料组')
    const other = await recordTeam(json, '独立资料组')
    const { employee, peer } = await activateTeamEmployee(json, team, endpoint)
    let browser
    closePeers(async () => {
      await browser?.close()
      await peer.stop()
    })
    const term = '分段核对',
      title = term + '手册'
    const root = '/api/teams/' + team.id + '/materials'
    const create = (body) =>
      json('POST', '/api/materials', {
        requestId: randomUUID(),
        source: { kind: 'authored' },
        title,
        format: 'text',
        body,
      })
    const use = (doc, revision, searchable, version = null) =>
      json('PUT', root + '/' + doc.documentId + '/use', {
        expectedRevision: revision,
        use:
          version === null
            ? { mode: 'follow', searchable }
            : { mode: 'fixed', version, searchable },
      })
    const access = (doc, revision, value) =>
      json('PUT', root + '/' + doc.documentId + '/employees/' + employee.id, {
        expectedRevision: revision,
        access: value,
      })
    const prefix = Array.from('资料目录📋 · 值班备注\n'.repeat(200)).slice(0, 2046).join('')
    const body =
      prefix + term + '。乙组应在交接前核验记录。\n请记录复核时间。' + '\n处置附录'.repeat(22)
    const first = await create('在甲组的规则中执行' + term + '。')
    const second = await create(body),
      titleOnly = await create('正文只有目录。'),
      hidden = await create('内部备注' + term)
    for (const doc of [first, second, titleOnly, hidden]) await use(doc, 0, true)
    for (const doc of [first, second, titleOnly]) await access(doc, 0, 'read')
    const found = await json(
      'GET',
      root + '/search?' + new URLSearchParams({ q: term, asEmployee: employee.id }),
    )
    assert.equal(found.items.length, 3)
    assert.equal(found.items.find((x) => x.documentId === titleOnly.documentId).range, null)
    assert.ok(!found.items.some((x) => x.documentId === hidden.documentId))
    const hit = found.items.find((x) => x.documentId === second.documentId)
    assert.ok(hit.range.start > 1024)
    const points = Array.from(body),
      excerpt = points.slice(hit.range.start, hit.range.end).join('')
    assert.equal(hit.excerpt, excerpt)
    assert.match(excerpt, /分段核对。乙组/)
    const span = hit.range.start + '-' + hit.range.end
    const query = new URLSearchParams({
      passage: span,
      digest: hit.digest,
      asEmployee: employee.id,
    })
    const url = root + '/' + hit.documentId + '/versions/1/excerpt'
    const exact = url + '?' + query
    const expected = await json('GET', exact)
    assert.equal(expected.text, excerpt)
    assert.equal(expected.documentId, second.documentId)
    assert.equal(expected.version, 1)
    assert.equal(expected.firstLine, points.slice(0, hit.range.start).join('').split('\n').length)
    assert.equal(
      expected.lastLine,
      expected.firstLine + excerpt.replace(/\n$/, '').split('\n').length - 1,
    )
    assert.equal((await api('GET', exact, undefined, '')).status, 401)
    assert.equal(
      (
        await api(
          'GET',
          url + '?' + new URLSearchParams({ ...Object.fromEntries(query), digest: '0'.repeat(64) }),
        )
      ).status,
      409,
    )
    for (const passage of ['0-0', '-1-3', '0-193', '511999-512000']) {
      const changed = new URLSearchParams(query)
      changed.set('passage', passage)
      assert.equal((await api('GET', url + '?' + changed)).status, 422)
    }
    assert.equal((await api('GET', exact.replace(team.id, other.id))).status, 404)
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 880 } })
    await page.request.post(base + '/api/session/login', { data: { password: 'synthetic owner' } })
    await page.goto(
      base + '/#materials?' + new URLSearchParams({ team: team.id, employee: employee.id }),
    )
    const search = page.getByRole('searchbox', { name: '搜索资料' })
    await search.fill(term)
    const link = page.locator('a[href*="' + second.documentId + '"][href*="passage="]')
    const panel = page.locator('[data-retrieval-excerpt]')
    async function openDuringRecheck(activate) {
      const hold = Promise.withResolvers()
      const searchPath = (url) => url.pathname === root + '/search'
      const held = []
      try {
        await activate(async () => {
          await page.route(searchPath, (route) => {
            const done = hold.promise.then(() => route.continue())
            held.push(done)
            return done
          })
          const requested = page.waitForRequest((req) => searchPath(new URL(req.url())))
          await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
          await requested
          await page.locator('[data-material-recheck="pending"]').waitFor({ state: 'attached' })
          assert.equal(await page.getByText(/乙组应在交接前/).count(), 0)
        })
        await panel.locator('pre').waitFor()
        assert.equal(await panel.locator('pre').textContent(), excerpt)
      } finally {
        hold.resolve()
        await Promise.all(held)
        await page.unroute(searchPath)
      }
    }
    await openDuringRecheck(async (recheck) => {
      await link.focus()
      const href = await link.getAttribute('href')
      await recheck()
      assert.equal(
        await page.evaluate(() => globalThis.document.activeElement?.getAttribute('href')),
        href,
        'keyboard focus stays on the selected excerpt while its list is checked again',
      )
      await page.keyboard.press('Enter')
    })
    await panel.getByText('第 ' + expected.firstLine + '–' + expected.lastLine + ' 行').waitFor()
    assert.equal(await panel.getByRole('link', { name: title }).count(), 1)
    const deepLink = page.url()
    assert.equal(decodeURIComponent(deepLink).includes(term), false)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await writeFile(
        resolve(process.env.TELOA_UI_EVIDENCE, 'retrieval-excerpt.json'),
        JSON.stringify(expected),
      )
      for (const [width, suffix] of [
        [1366, 'desktop'],
        [390, 'narrow'],
      ]) {
        await page.setViewportSize({ width, height: 880 })
        await panel.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-retrieval-excerpt-' + suffix + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await page
      .getByRole('dialog', { name: '引用原片段' })
      .getByRole('button', { name: '关闭' })
      .click()
    assert.equal(await search.inputValue(), term)
    await openDuringRecheck((recheck) => clickDuringUpdate(page, link, recheck))
    const excerptPath = (location) => location.pathname === url
    await page.route(excerptPath, (route) =>
      route.fulfill({
        json: { ...expected, documentId: first.documentId, text: '另一个同名版本的正文。' },
      }),
    )
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await panel.getByRole('alert').waitFor()
    assert.equal(await panel.locator('pre, h2').count(), 0)
    await Promise.all([
      page.waitForResponse((r) => excerptPath(new URL(r.url())) && r.ok()),
      panel.getByRole('button', { name: '重试', exact: true }).press('Enter'),
    ])
    await panel.getByRole('alert').waitFor()
    assert.equal(await panel.locator('pre, h2').count(), 0)
    await page.unroute(excerptPath)
    await panel.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await panel.locator('pre').waitFor()
    assert.equal(await panel.locator('pre').textContent(), excerpt)
    await use(second, 1, false)
    await panel.getByRole('alert').waitFor()
    assert.equal(await panel.locator('pre, h2').count(), 0)
    assert.equal((await api('GET', exact)).status, 404)
    assert.equal(
      (await api('GET', root + '/' + second.documentId + '/versions/1?asEmployee=' + employee.id))
        .status,
      200,
    )
    await use(second, 2, true)
    await panel.locator('pre').waitFor()
    await access(second, 1, 'none')
    await panel.getByRole('alert').waitFor()
    await page.reload()
    await panel.getByRole('alert').waitFor()
    assert.equal(await panel.locator('pre, h2').count(), 0)
    await access(second, 2, 'read')
    await json('POST', '/api/materials/' + second.documentId + '/versions', {
      requestId: randomUUID(),
      expectedVersion: 1,
      title,
      format: 'text',
      body: '第 2 版的独立说明。',
    })
    assert.equal((await json('GET', exact)).text, excerpt)
    await use(second, 3, true, 2)
    assert.equal((await api('GET', exact)).status, 404)
  },
)
