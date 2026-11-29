import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'the installed applications directory supports keyboard refresh without an extension management entry in every workbench language',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    f.closePeers(() => browser.close())
    const initial = await browser.newContext()
    const login = await initial.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.ok(login.ok())
    const session = await initial.storageState()
    await initial.close()
    for (const [locale, apps, search, records] of [
      ['zh-TW', '應用程式', '搜尋模組', '應用程式安裝記錄'],
      ['zh-CN', '应用', '搜索模块', '应用安装记录'],
      ['en', 'Applications', 'Search modules', 'App installation records'],
      ['ja', 'アプリ', 'モジュールを検索', 'アプリのインストール履歴'],
      ['ko', '앱', '모듈 검색', '앱 설치 기록'],
      ['vi', 'Ứng dụng', 'Tìm mô-đun', 'Lịch sử cài đặt ứng dụng'],
      ['es', 'Aplicaciones', 'Buscar módulos', 'Historial de instalación de aplicaciones'],
      [
        'fr',
        'Applications',
        'Rechercher des modules',
        'Historique des installations d’applications',
      ],
      ['de', 'Anwendungen', 'Module suchen', 'Installationsverlauf für Anwendungen'],
      ['pt', 'Aplicativos', 'Pesquisar módulos', 'Histórico de instalação de aplicativos'],
    ]) {
      const context = await browser.newContext({
        locale,
        storageState: session,
        viewport: { width: 390, height: 844 },
      })
      const page = await context.newPage()
      try {
        page.setDefaultTimeout(10000)
        await openWorkbenchPage(
          page,
          f.base + '/#market?type=apps&applicationView=installed',
          'signed-in',
        )
        const input = page.getByRole('textbox', { name: search, exact: true })
        await input.waitFor()
        const categories = page
          .getByRole('navigation')
          .filter({ has: page.locator('select option[value="apps"]') })
        assert.equal(
          await categories.getByRole('combobox').locator('option:checked').innerText(),
          apps,
          locale,
        )
        await page.setViewportSize({ width: 1280, height: 880 })
        assert.equal(
          await categories
            .getByRole('button', { name: apps, exact: true })
            .getAttribute('aria-current'),
          'page',
          locale,
        )
        await page.setViewportSize({ width: 390, height: 844 })
        const queryResponse = () =>
          page.waitForResponse((r) => {
            const u = new URL(r.url())
            return (
              u.pathname === '/api/team-applications' &&
              u.searchParams.get('q') === 'demo' &&
              r.request().method() === 'GET'
            )
          })
        await Promise.all([queryResponse(), input.fill('demo')])
        assert.equal(
          await page.getByRole('button', { name: records, exact: true }).count(),
          0,
          locale,
        )
        await input.press('Tab')
        const [directory] = await Promise.all([queryResponse(), page.keyboard.press('Enter')])
        assert.equal(directory.status(), 200, locale)
        assert.deepEqual((await directory.json()).items, [], locale)
        assert.equal(await input.inputValue(), 'demo', locale)
      } catch (error) {
        t.diagnostic('Installed applications in ' + locale + ' at ' + new URL(page.url()).hash)
        throw error
      } finally {
        await context.close()
      }
    }
  },
)
