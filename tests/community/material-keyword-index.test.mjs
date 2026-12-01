import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

const create = (json, title, body) =>
  json('POST', '/api/materials', {
    requestId: randomUUID(),
    title,
    body,
    format: 'text',
    source: { kind: 'authored' },
  })
const adopt = (json, root, id, revision, searchable) =>
  json('PUT', root + '/' + id + '/use', {
    expectedRevision: revision,
    use: { mode: 'follow', searchable },
  })
const grant = (json, root, id, employee, revision, access) =>
  json('PUT', root + '/' + id + '/employees/' + employee, { expectedRevision: revision, access })
const rebuildPath = (root, doc) =>
  root + '/' + doc.documentId + '/versions/' + doc.version + '/search-index'

test(
  'keyword index reports and repairs the effective edition without changing adoption or grants',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, api, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const team = await recordTeam(json, '关键词团队'),
      other = await recordTeam(json, '关键词团队')
    const { employee, peer } = await activateTeamEmployee(json, team, endpoint)
    closePeers(() => peer.stop())
    const root = '/api/teams/' + team.id + '/materials',
      otherRoot = '/api/teams/' + other.id + '/materials'
    const doc = await create(json, '值班手册', '甲'.repeat(2050) + '交班术语')
    const unlisted = await create(json, '同名资料', '未加入的内容')
    const hidden = await create(json, '同名资料', '没有员工授权')
    await adopt(json, root, doc.documentId, 0, true)
    await adopt(json, root, unlisted.documentId, 0, false)
    await adopt(json, root, hidden.documentId, 0, true)
    await grant(json, root, doc.documentId, employee.id, 0, 'read')
    await grant(json, root, unlisted.documentId, employee.id, 0, 'read')
    const scope = '?asEmployee=' + employee.id
    const status = async () => (await json('GET', root + '/search-status' + scope)).items
    const enrollment = await json('GET', root + '/' + doc.documentId + '/use')
    assert.deepEqual(
      (await status()).find((x) => x.documentId === doc.documentId),
      {
        documentId: doc.documentId,
        version: 1,
        title: '值班手册',
        digest: doc.digest,
        useRevision: 1,
        passages: 3,
      },
    )
    assert.equal((await status()).find((x) => x.documentId === unlisted.documentId).passages, null)
    assert.ok(!(await status()).some((x) => x.documentId === hidden.documentId))
    assert.equal((await api('GET', root + '/search-status', undefined, '')).status, 401)
    assert.equal((await api('GET', otherRoot + '/search-status' + scope)).status, 404)
    const changePath = root + '/' + doc.documentId + '/search-status'
    const exclude = { expectedVersion: 1, expectedRevision: 1, searchable: false }
    assert.equal((await api('PUT', changePath + scope, exclude)).status, 403)
    const removed = await json('PUT', changePath, exclude)
    assert.equal(removed.changed, true)
    assert.equal((await json('PUT', changePath, exclude)).changed, false)
    assert.equal((await status()).find((x) => x.documentId === doc.documentId).passages, null)
    assert.equal((await api('PUT', changePath, { ...exclude, searchable: true })).status, 409)
    await json('PUT', changePath, {
      ...exclude,
      expectedRevision: removed.revision,
      searchable: true,
    })
    const restored = await json('GET', root + '/' + doc.documentId + '/use')
    assert.deepEqual(restored, { ...enrollment, revision: 3 })
    const rebuild = rebuildPath(root, doc)
    assert.equal((await api('PUT', rebuild + scope, { digest: doc.digest })).status, 403)
    assert.equal(
      (await api('PUT', rebuildPath(otherRoot, doc), { digest: doc.digest })).status,
      404,
    )
    assert.equal((await api('PUT', rebuild, { digest: '0'.repeat(64) })).status, 409)
    assert.equal(
      (await api('PUT', rebuildPath(root, unlisted), { digest: unlisted.digest })).status,
      404,
    )
    await ctx.database.pool.query(
      'DELETE FROM material_search_passages WHERE document_id=$1 AND version=1',
      [doc.documentId],
    )
    assert.equal((await status()).find((x) => x.documentId === doc.documentId).passages, 0)
    assert.equal(
      (await json('GET', root + '/search' + scope + '&q=' + encodeURIComponent('交班术语'))).items
        .length,
      0,
    )
    const receipt = await json('PUT', rebuild, { digest: doc.digest })
    assert.deepEqual(receipt, {
      documentId: doc.documentId,
      version: 1,
      digest: doc.digest,
      passages: 3,
    })
    assert.deepEqual(await json('PUT', rebuild, { digest: doc.digest }), receipt)
    assert.deepEqual(await json('GET', root + '/' + doc.documentId + '/use'), restored)
    assert.deepEqual(
      (
        await json('GET', root + '/search' + scope + '&q=' + encodeURIComponent('交班术语'))
      ).items.map((x) => x.documentId),
      [doc.documentId],
    )
    const revision = await json('POST', '/api/materials/' + doc.documentId + '/versions', {
      requestId: randomUUID(),
      expectedVersion: 1,
      title: '第二版',
      format: 'text',
      body: '不同正文',
    })
    assert.equal(revision.version, 2)
    assert.equal((await api('PUT', rebuild, { digest: doc.digest })).status, 409)
    await grant(json, root, doc.documentId, employee.id, 1, 'none')
    assert.ok(!(await status()).some((x) => x.documentId === doc.documentId))
    await adopt(json, root, doc.documentId, restored.revision, false)
    assert.equal(
      (await api('PUT', rebuildPath(root, revision), { digest: revision.digest })).status,
      404,
    )
  },
)

test(
  'workbench retrieves search readiness, rebuilds on request, and drops a revoked trial result',
  { timeout: 100000 },
  async (t) => {
    const { ctx, json, endpoint, base, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '值班资料组')
    const { employee, peer } = await activateTeamEmployee(json, team, endpoint)
    let browser
    closePeers(async () => {
      await browser?.close()
      await peer.stop()
    })
    const root = '/api/teams/' + team.id + '/materials'
    const doc = await create(json, '值班须知', '交接前核对封面日期。'),
      other = await create(json, '值班须知', '同名的未授权版本。')
    // Creating a document refreshes the library. Only its later adoption belongs in the mouse gesture.
    const later = await create(json, '补充手册', '本次按下按钮后才加入。')
    for (const row of [doc, other]) await adopt(json, root, row.documentId, 0, true)
    await grant(json, root, doc.documentId, employee.id, 0, 'read')
    browser = await firefox.launch()
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    assert.ok(
      (
        await context.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage(),
      errors = [],
      writes = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (req) => {
      if (req.method() === 'PUT' && req.url().endsWith('/search-index')) writes.push(req.url())
    })
    async function openDrawer(hash) {
      await page.goto(base + '/' + hash)
      await page.getByLabel('更多详情', { exact: true }).click()
      await page.getByRole('button', { name: '检索管理', exact: true }).click()
      const drawer = page.getByRole('dialog', { name: '检索管理' })
      await drawer.waitFor()
      return drawer
    }
    async function openTrial(drawer, scoped = false) {
      const summary = drawer.getByText('关键词试搜与命中片段', { exact: true })
      if (scoped) {
        // Rechecking a scoped index can move the trial disclosure while the user's mouse is down.
        await drawer.getByText('资料索引状态', { exact: true }).press('Enter')
        const current = drawer.getByRole('link', { name: '值班须知 · v1', exact: true })
        await current.waitFor()
        const match = (url) =>
          url.pathname.endsWith('/materials/search-status') &&
          url.searchParams.get('asEmployee') === employee.id
        const started = Promise.withResolvers(),
          release = Promise.withResolvers()
        const before = await pressMouseOn(page, summary)
        await page.route(match, async (route) => {
          started.resolve()
          await release.promise
          await route.continue().catch(() => {})
        })
        try {
          const refresh = drawer.getByRole('button', { name: '刷新', exact: true })
          await refresh.focus()
          await page.keyboard.press('Enter')
          await started.promise
          await current.waitFor({ state: 'detached' })
          await until(
            () =>
              summary.evaluate(
                (el, y) => {
                  const b = el.getBoundingClientRect()
                  return y < b.top || y > b.bottom
                },
                before.y + before.height / 2,
              ),
            Boolean,
            'the scoped index refresh moved the disclosure',
            5000,
          )
          await page.mouse.up()
          assert.equal(await summary.evaluate((el) => el.closest('details').open), true)
        } finally {
          release.resolve()
          await page.unroute(match)
        }
      } else await summary.click()
      await drawer.getByRole('textbox', { name: '试搜内容' }).fill('封面日期')
      const submit = drawer.getByRole('button', { name: '开始试搜' })
      if (scoped) {
        // Keyboard presses do not wait for a disabled control to become actionable.
        await until(() => submit.isEnabled(), Boolean, 'scope rechecked before keyboard search')
        await submit.press('Enter')
      } else {
        const statusPath = root + '/search-status'
        const match = (url) =>
          url.pathname === statusPath && url.searchParams.get('asEmployee') === employee.id
        const checking = Promise.withResolvers()
        const release = Promise.withResolvers()
        const held = async (route) => {
          checking.resolve()
          await release.promise
          await route.continue().catch(() => {})
        }
        const searches = []
        const observe = (request) => {
          const url = new URL(request.url())
          if (url.pathname === root + '/search') searches.push(url.searchParams.get('q'))
        }
        await pressMouseOn(page, submit)
        page.on('request', observe)
        await page.route(match, held)
        try {
          await drawer.getByRole('button', { name: '刷新', exact: true }).press('Enter')
          await checking.promise
          await until(() => submit.isDisabled(), Boolean, 'trial disabled during access check')
          await page.mouse.up()
          assert.deepEqual(searches, [])
          release.resolve()
          await until(
            () => searches.length,
            (count) => count > 0,
            'pressed trial search',
            5000,
          )
          assert.deepEqual(searches, ['封面日期'])
        } finally {
          release.resolve()
          await page.mouse.up()
          await page.unroute(match, held)
          page.off('request', observe)
        }
      }
      await drawer.getByRole('region').filter({ hasText: '交接前核对封面日期。' }).last().waitFor()
    }
    let drawer = await openDrawer('#materials')
    await drawer.getByRole('combobox').selectOption(team.id)
    await drawer.getByText('资料索引状态', { exact: true }).click()
    const editionLinks = drawer.getByRole('link', { name: '值班须知 · v1', exact: true })
    const expectedDocuments = [doc.documentId, other.documentId].sort()
    await until(
      () =>
        editionLinks.evaluateAll((links) =>
          links.map((link) => new URLSearchParams(link.hash.split('?')[1]).get('id')).sort(),
        ),
      (ids) => ids.length === 2 && ids.every((id, i) => id === expectedDocuments[i]),
      'both authorized editions in the same directory read',
    )
    const row = drawer
      .getByRole('listitem')
      .filter({ has: page.locator('a[href*="' + doc.documentId + '"]') })
      .first()
    await row.getByRole('button', { name: '移出', exact: true }).click()
    await row.getByRole('button', { name: '加入', exact: true }).click()
    await row.getByRole('button', { name: '移出', exact: true }).waitFor()
    const chunkRows = drawer.getByRole('listitem').filter({ hasText: /值班须知 · v1 · 1 个索引块/ })
    async function expandDuringRefresh(label) {
      const summary = drawer.getByText(label, { exact: true })
      const refresh = drawer.getByRole('button', { name: '刷新', exact: true })
      const statusRead = Promise.withResolvers(),
        releaseStatus = Promise.withResolvers()
      const statusRoute = '**/materials/search-status'
      // A read already in flight must be free to restore the control before its next press.
      const previous = page.waitForResponse(
        (response) => response.url().endsWith('/materials/search-status') && response.ok(),
      )
      await refresh.click()
      await previous
      await pressMouseOn(page, summary)
      await page.route(statusRoute, async (route) => {
        statusRead.resolve()
        await releaseStatus.promise
        await route.continue()
      })
      try {
        await refresh.focus()
        await page.keyboard.press('Enter')
        await statusRead.promise
        await summary.waitFor({ state: 'hidden' })
        assert.equal(await chunkRows.count(), 0)
        await page.mouse.up()
        assert.equal(writes.length, 0)
      } finally {
        releaseStatus.resolve()
      }
      await summary.waitFor()
      assert.equal(await summary.evaluate((element) => element.closest('details').open), true)
      await page.unroute(statusRoute)
    }
    await expandDuringRefresh('技术详情')
    await until(
      () => chunkRows.count(),
      (count) => count === 2,
      'two authorized index entries',
    )
    await expandDuringRefresh('更多')
    await drawer.getByRole('button', { name: /重建/ }).click()
    await drawer.getByRole('status').filter({ hasText: '已完成' }).waitFor()
    assert.ok(writes.some((path) => path.includes(doc.documentId)))
    const baselineWrites = writes.length
    const target = '**/versions/*/search-index'
    let applied
    await page.route(target, async (route) => {
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      applied = await response.json()
      await route.abort('failed')
    })
    await drawer.getByText('更多', { exact: true }).click()
    const rebuild = drawer.getByRole('button', { name: '重建索引', exact: true })
    const indexRead = Promise.withResolvers(),
      releaseRead = Promise.withResolvers()
    const statusRoute = '**/materials/search-status'
    // A status refresh can already be in flight after the preceding rebuild. Let it finish
    // and restore the open menu before holding the separate read under the user's mouse press.
    const previousRead = page.waitForResponse(
      (response) => response.url().endsWith('/materials/search-status') && response.ok(),
    )
    await drawer.getByRole('button', { name: '刷新', exact: true }).press('Enter')
    await previousRead
    await pressMouseOn(page, rebuild)
    try {
      await page.route(statusRoute, async (route) => {
        indexRead.resolve()
        await releaseRead.promise
        await route.continue().catch(() => {})
      })
      await drawer.getByRole('button', { name: '刷新', exact: true }).press('Enter')
      await indexRead.promise
      await rebuild.waitFor({ state: 'hidden' })
      assert.equal(writes.length, baselineWrites)
      await page.mouse.up()
    } finally {
      releaseRead.resolve()
      await page.unroute(statusRoute)
    }
    await drawer.getByRole('alert').filter({ hasText: '刷新核对' }).waitFor({ timeout: 10000 })
    await drawer.getByRole('button', { name: '刷新', exact: true }).click()
    await drawer.getByRole('link', { name: '值班须知 · v1', exact: true }).first().waitFor()
    assert.equal(writes.length, baselineWrites + 1)
    assert.ok(applied.passages > 0)
    await page.unroute(target)

    const beforeChange = writes.length
    // Wait for the menu to be actionable after any status read triggered by the previous operation.
    await drawer.getByText('更多', { exact: true }).click()
    await pressMouseOn(page, rebuild)
    try {
      await adopt(json, root, later.documentId, 0, true)
      await drawer.getByRole('button', { name: '刷新', exact: true }).press('Enter')
      await drawer.getByRole('link', { name: '补充手册 · v1', exact: true }).waitFor()
      assert.equal(writes.length, beforeChange)
    } finally {
      await page.mouse.up()
    }
    await drawer.getByRole('status').filter({ hasText: '已完成' }).waitFor()
    assert.deepEqual(
      writes.slice(beforeChange).sort(),
      [doc, other].map((source) => base + rebuildPath(root, source)).sort(),
    )

    await drawer.getByRole('button', { name: '关闭', exact: true }).click()
    drawer = await openDrawer(
      '#materials?' + new URLSearchParams({ team: team.id, employee: employee.id }),
    )
    await drawer.getByText('资料索引状态', { exact: true }).click()
    await drawer.getByRole('link', { name: '值班须知 · v1', exact: true }).waitFor()
    assert.equal(await drawer.getByRole('combobox').count(), 0)
    assert.equal(await drawer.getByText('更多', { exact: true }).count(), 0)
    await openTrial(drawer)
    const link = drawer.locator('a[href*="passage="]')
    await drawer.getByRole('button', { name: '刷新', exact: true }).click()
    await link.waitFor()
    assert.ok((await link.getAttribute('href')).includes(doc.documentId))
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [width, suffix] of [
        [1366, 'desktop'],
        [390, 'narrow'],
      ]) {
        await page.setViewportSize({ width, height: 880 })
        await page.evaluate(
          () =>
            new Promise((done) =>
              globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done)),
            ),
        )
        await drawer.getByRole('region', { name: '命中片段：值班须知' }).waitFor()
        await page.screenshot({
          clip: await drawer.boundingBox(),
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-keyword-index-' + suffix + '.png'),
          animations: 'disabled',
        })
        assert.ok(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      }
    }
    await link.click()
    await page
      .locator('[data-retrieval-excerpt] pre')
      .filter({ hasText: '交接前核对封面日期。' })
      .waitFor()
    drawer = await openDrawer(
      '#materials?' + new URLSearchParams({ team: team.id, employee: employee.id }),
    )
    await openTrial(drawer, true)
    await grant(json, root, doc.documentId, employee.id, 1, 'none')
    await drawer.locator('a[href*="passage="]').waitFor({ state: 'detached' })
    await drawer.getByText('已加入 0 份资料', { exact: true }).waitFor()
    assert.ok(!(await drawer.textContent()).includes('封面日期。'))
    assert.deepEqual(errors, [])
  },
)
