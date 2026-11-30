import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

const root = '/api/material-library'
test(
  'the original library views have localized labels and remain reachable at phone width',
  { timeout: 120000 },
  async (t) => {
    const { base, ctx, closePeers } = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    closePeers(() => browser.close())
    const locales = [
      ['zh-CN', '我的收藏'],
      ['zh-TW', '我的收藏'],
      ['en', 'Favorites'],
      ['ja', 'お気に入り'],
      ['ko', '즐겨찾기'],
      ['vi', 'Yêu thích'],
      ['es', 'Favoritos'],
      ['fr', 'Favoris'],
      ['de', 'Favoriten'],
      ['pt', 'Favoritos'],
    ]
    for (const [locale, label] of locales) {
      const context = await browser.newContext({ locale, viewport: { width: 390, height: 844 } })
      try {
        assert.ok(
          (
            await context.request.post(base + '/api/session/login', {
              data: { password: 'synthetic owner' },
            })
          ).ok(),
        )
        const page = await context.newPage()
        await page.goto(base + '/#materials')
        const tab = page.getByRole('button', { name: label, exact: true })
        await tab.focus()
        await page.keyboard.press('Enter')
        await page.getByRole('heading', { name: label, exact: true }).waitFor()
        assert.equal(await tab.getAttribute('aria-current'), 'page')
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth),
        )
      } finally {
        await context.close()
      }
    }
  },
)
const change = (expectedRevision, action) => ({
  requestId: randomUUID(),
  expectedRevision,
  change: action,
})
async function document(json, title, body, source = { kind: 'authored' }) {
  return (
    await json('POST', '/api/materials', {
      requestId: randomUUID(),
      title,
      body,
      format: 'markdown',
      source,
    })
  ).documentId
}
test(
  'owner library folders, visits and favorites preserve identity across retries, search and pagination',
  { timeout: 90000 },
  async (t) => {
    const { api, json } = await protocolFixture(t, { pairAssistant: false })
    const first = await document(json, '同名资料', '原文甲'),
      second = await document(json, '同名资料', '原文乙', { kind: 'file-import', name: 'guide.md' })
    const team = await recordTeam(json, '样本团队')
    assert.equal((await api('GET', root, undefined, '')).status, 401)
    for (const path of [root, root + '/items', root + '/items/' + first])
      assert.equal((await api('GET', path + '?asEmployee=' + randomUUID())).status, 403)
    const edit = (body) => json('POST', root + '/changes', body)
    const list = (suffix) => json('GET', root + '/items?' + suffix)
    const create = change(0, { kind: 'createFolder', parent: null, name: '项目' })
    const [folder, replay] = await Promise.all([edit(create), edit(create)])
    assert.deepEqual(replay, folder)
    assert.equal(
      (
        await api('POST', root + '/changes', {
          ...create,
          change: { ...create.change, name: '换名' },
        })
      ).status,
      409,
    )
    const child = await edit(
      change(1, { kind: 'createFolder', parent: folder.folderId, name: '记录' }),
    )
    assert.equal(
      (
        await api(
          'POST',
          root + '/changes',
          change(2, { kind: 'moveFolder', folder: folder.folderId, parent: child.folderId }),
        )
      ).status,
      409,
    )
    await edit(change(2, { kind: 'place', document: first, folder: child.folderId }))
    await edit(change(3, { kind: 'renameFolder', folder: folder.folderId, name: '轮值' }))
    await edit(change(4, { kind: 'moveFolder', folder: child.folderId, parent: null }))
    assert.equal((await list('view=space&folder=' + folder.folderId)).items.length, 0)
    await edit(change(5, { kind: 'moveFolder', folder: child.folderId, parent: folder.folderId }))
    const bookmark = change(6, { kind: 'favorite', document: first, favorite: true })
    await edit(bookmark)
    await edit(change(7, { kind: 'favorite', document: first, favorite: false }))
    assert.deepEqual(await edit(bookmark), { revision: 7, folderId: null })
    assert.deepEqual((await list('view=star')).items, [])
    assert.equal(
      (
        await api(
          'POST',
          root + '/changes',
          change(6, { kind: 'favorite', document: second, favorite: true }),
        )
      ).status,
      409,
    )
    assert.equal((await json('GET', root)).revision, 8)
    assert.equal(
      (await list('view=mine&q=' + encodeURIComponent('轮值 / 记录'))).items[0].id,
      first,
    )
    assert.deepEqual(
      (await list('view=space&folder=' + folder.folderId)).items.map((i) => i.id),
      [first],
    )
    assert.deepEqual((await list('view=space&direct=1&folder=' + folder.folderId)).items, [])
    assert.equal((await api('GET', root + '/items?view=space&folder=' + randomUUID())).status, 404)
    assert.deepEqual(
      (await list('view=local')).items.map((i) => i.id),
      [second],
    )
    assert.deepEqual((await list('view=recent')).items, [])
    const visit = { requestId: randomUUID(), version: 1 }
    const visitPath = (id) => root + '/items/' + id + '/visits'
    await json('POST', visitPath(first), visit)
    await json('POST', visitPath(second), { requestId: randomUUID(), version: 1 })
    await json('POST', visitPath(first), visit)
    assert.deepEqual(
      (await list('view=recent')).items.map((i) => i.id),
      [second, first],
    )
    assert.equal((await api('POST', visitPath(second), visit)).status, 409)
    assert.equal(
      (await api('POST', visitPath(first), { requestId: randomUUID(), version: 77 })).status,
      404,
    )
    assert.equal(
      (await json('GET', '/api/teams/' + team.id + '/materials')).items.some(
        (i) => i.id === first || i.documentId === first,
      ),
      false,
    )

    for (let n = 0; n < 52; n++) await document(json, '分页 ' + (n % 2), '来源 ' + n)
    const page = await list('view=mine&q=' + encodeURIComponent('分页'))
    assert.equal(page.total, 52)
    assert.equal(page.items.length, 50)
    const next = await list('view=mine&q=' + encodeURIComponent('分页') + '&cursor=' + page.next)
    assert.equal(next.total, 52)
    assert.equal(next.next, null)
    assert.equal(new Set([...page.items, ...next.items].map((i) => i.id)).size, 52)
    assert.equal((await api('GET', root + '/items?view=star&cursor=' + page.next)).status, 400)
  },
)

test(
  'Firefox restores the original library views and follows one saved document across two signed-in devices',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, json, closePeers } = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    closePeers(() => browser.close())
    async function device(width) {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme: 'light',
        reducedMotion: 'reduce',
      })
      assert.ok(
        (
          await context.request.post(base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      await openWorkbenchPage(page, base + '/#materials', 'signed-in')
      await page.getByRole('heading', { name: '还没有访问记录', exact: true }).waitFor()
      if (process.env.TELOA_UI_EVIDENCE)
        await page.locator('section[data-mobile-detail]').screenshot({
          path: join(
            process.env.TELOA_UI_EVIDENCE,
            'current-material-library-' + (width === 390 ? 'narrow' : 'desktop') + '.png',
          ),
        })
      return page
    }
    const desktop = await device(1360),
      phone = await device(390)
    const first = await document(json, '轮值手册', '第一份资料的已存正文')
    await document(json, '其他手册', '第二份资料的已存正文')
    const views = (page) => page.getByRole('navigation', { name: '浏览资料' })
    const rows = (page) => page.getByRole('table', { name: '浏览资料' })
    await desktop.getByRole('button', { name: '新建文件夹', exact: true }).click()
    const dialog = desktop.getByRole('dialog')
    await dialog.getByLabel('文件夹名称').fill('交班')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await desktop.getByRole('heading', { name: '交班', exact: true }).waitFor()
    await views(desktop).getByRole('button', { name: '全部资料' }).click()
    await rows(desktop).getByRole('button', { name: '收藏 轮值手册' }).click()
    await rows(desktop).getByRole('button', { name: '取消收藏 轮值手册' }).waitFor()
    await rows(desktop).getByRole('button', { name: '轮值手册', exact: true }).click()
    const reader = desktop.locator('[data-library-reader]')
    await reader.getByText('第一份资料的已存正文').waitFor()
    await reader.getByRole('button', { name: '移动', exact: true }).click()
    await dialog.getByRole('combobox').selectOption({ label: '交班' })
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await until(
      () => json('GET', root + '/items?view=star'),
      (page) => page.items[0]?.location === '交班',
      'saved folder placement',
      10000,
    )
    await views(phone).getByRole('button', { name: '全部资料' }).click()
    await rows(phone).getByRole('button', { name: '轮值手册', exact: true }).waitFor()
    const opening = await phone.evaluate(() => {
      // Exercise consecutive actions before the browser delivers the hashchange event.
      const buttons = [...globalThis.document.querySelectorAll('button')]
      const favorites = buttons.find((button) => button.textContent.trim() === '我的收藏')
      const material = buttons.find((button) => button.textContent.trim() === '轮值手册')
      if (!favorites || !material) throw Error('Missing library controls')
      favorites.click()
      const selectedView = new URLSearchParams(globalThis.location.hash.split('?')[1]).get('view')
      material.click()
      const opened = new URLSearchParams(globalThis.location.hash.split('?')[1])
      return { selectedView, openedView: opened.get('view'), document: opened.get('id') }
    })
    assert.deepEqual(opening, { selectedView: 'star', openedView: 'star', document: first })
    const phoneReader = phone.locator('[data-library-reader]')
    await phoneReader.getByRole('button', { name: '返回列表' }).click()
    const selectedFavorites = views(phone)
      .getByRole('button', { name: '我的收藏' })
      .and(phone.locator('[aria-current="page"]'))
    await selectedFavorites.waitFor()
    const search = phone.getByRole('searchbox', { name: '搜索资料名称或所在位置' })
    await search.fill('交班')
    await rows(phone).getByRole('button', { name: '轮值手册', exact: true }).click()
    await phone.locator('[data-library-reader]').getByText('第一份资料的已存正文').waitFor()
    await phone.reload({ waitUntil: 'domcontentloaded' })
    await phone.locator('[data-library-reader]').getByRole('button', { name: '返回列表' }).click()
    await selectedFavorites.waitFor()
    assert.equal(await search.inputValue(), '交班')
    await rows(phone).getByRole('button', { name: '取消收藏 轮值手册' }).click()
    await phone.getByRole('heading', { name: '没有找到匹配的资料' }).waitFor()
    await phone.getByRole('button', { name: '清空搜索' }).click()
    await views(phone).getByRole('button', { name: '最近访问' }).click()
    await rows(phone).getByRole('button', { name: '轮值手册', exact: true }).waitFor()
    assert.deepEqual(
      (await json('GET', root + '/items?view=recent')).items.map((i) => i.id),
      [first],
    )
    const favorites = '**/api/material-library/items?view=star'
    await phone.route(favorites, async (route) => {
      const retried = await phone.evaluate(
        () => globalThis.document.documentElement.dataset.retriedFavorites,
      )
      return retried
        ? route.continue()
        : route.fulfill({ status: 503, json: { error: 'library_unavailable' } })
    })
    await views(phone).getByRole('button', { name: '我的收藏' }).click()
    await phone.getByRole('alert').waitFor()
    assert.equal(await phone.getByRole('heading', { name: '还没有资料' }).count(), 0)
    const retry = phone.getByRole('button', { name: '重试', exact: true })
    await retry.evaluate((button) => {
      button.addEventListener(
        'click',
        (event) => {
          if (event.isTrusted)
            button.ownerDocument.documentElement.dataset.retriedFavorites = 'true'
        },
        { capture: true, once: true },
      )
    })
    const [retried] = await Promise.all([
      phone.waitForResponse(
        (response) =>
          response.url().endsWith('/api/material-library/items?view=star') && response.ok(),
      ),
      retry.click(),
    ])
    assert.deepEqual((await retried.json()).items, [])
    await phone.getByRole('heading', { name: '还没有资料' }).waitFor()
    await phone.unroute(favorites)
  },
)
