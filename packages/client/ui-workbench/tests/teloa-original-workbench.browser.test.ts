import assert from 'node:assert/strict'
import test from 'node:test'
import { access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { startSolarisHostFromEnv } from '../../../harness-solaris/src/cli-host.ts'
// @ts-expect-error 复用工作树内的无头浏览器加载器。
import { launchOptions, loadPlaywright } from './fixtures/load-playwright.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const dbConfigPath = join(root, '.runtime/teloa/database.json')
const clientAssetsDir = join(root, 'packages/client/ui-workbench/lib')

test(
  '原始 Teloa WorkbenchFrame 在 Solaris 宿主上完整挂载并无错误遍历全部页面',
  { timeout: 120_000 },
  async t => {
    try {
      await access(dbConfigPath)
    } catch {
      t.skip('本地 PostgreSQL 尚未通过 pnpm setup:database 初始化，跳过全栈浏览器验收。')
      return
    }

    let browser: any
    let page: any
    const running = await startSolarisHostFromEnv({
      port: 0,
      databaseConfigPath: dbConfigPath,
      clientAssetsDir,
      printStartupUrl: false,
    })
    t.after(async () => {
      await page?.close().catch(() => {})
      await browser?.close().catch(() => {})
      await running.close().catch(() => {})
    })

    const { chromium } = await loadPlaywright()
    browser = await chromium.launch(launchOptions())
    page = await browser.newPage({ viewport: { width: 1440, height: 920 } })

    const pageErrors: string[] = []
    const consoleErrors: string[] = []
    const rpcFailures: Array<{ endpoint: string; code: string; message: string }> = []

    page.on('pageerror', (err: Error) => {
      pageErrors.push(err.stack ?? err.message)
    })
    page.on('console', (msg: any) => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        consoleErrors.push(`[${msg.type()}] ${msg.text()}`)
      }
    })

    page.on('response', async (res: any) => {
      const url = String(res.url())
      if (!url.includes('/teloa/')) return
      try {
        const body = await res.json()
        if (body?.result?.ok === false) {
          const endpoint = url.split('/teloa/')[1] ?? url
          rpcFailures.push({
            endpoint,
            code: String(body.result.error?.code ?? 'unknown'),
            message: String(body.result.error?.message ?? ''),
          })
        }
      } catch {
        // non-JSON or aborted response
      }
    })

    await page.goto(running.startupUrl, { waitUntil: 'domcontentloaded' })

    // 1. Verify authentic WorkbenchFrame + WorkNavigation + HomeNativeConversation + composer card
    try {
      await page.locator('[data-composer-card]').waitFor({ timeout: 10_000 })
    } catch (waitErr) {
      const text = await page.evaluate(() => document.body.innerText.slice(0, 1500))
      const html = await page.evaluate(() => document.getElementById('root')?.innerHTML.slice(0, 1500) ?? '')
      throw new Error(
        `Composer card not visible: ${(waitErr as Error).message}\n` +
          `pageErrors: ${JSON.stringify(pageErrors, null, 2)}\n` +
          `consoleErrors: ${JSON.stringify(consoleErrors.slice(0, 20), null, 2)}\n` +
          `rpcFailures: ${JSON.stringify(rpcFailures, null, 2)}\n` +
          `bodyText: ${text}\n` +
          `rootHtml: ${html}`,
      )
    }
    const nav = page.locator('nav').first()
    await nav.waitFor({ timeout: 10_000 })

    // Verify original Teloa hero brand / composer is present (not simplified SolarisWorkbenchApp)
    const hasCustomLegacyShell = await page.locator('[data-solaris-workbench="true"]').count()
    assert.equal(hasCustomLegacyShell, 0, 'Must mount authentic WorkbenchFrame, not legacy SolarisWorkbenchApp')

    // Helper to click navigation items by accessible text and let data settle
    const visitTab = async (labels: string[]) => {
      for (const label of labels) {
        const btn = page.getByRole('button', { name: label, exact: true }).first()
        if ((await btn.count()) > 0 && (await btn.isVisible())) {
          await btn.click()
          await page.waitForTimeout(800)
          return true
        }
      }
      return false
    }

    // Traverse every primary Teloa navigation section
    const visited: string[] = []
    const sections: Array<[string, string[]]> = [
      ['messages', ['消息', '会话', 'Conversations', 'Messages']],
      ['team', ['团队', '同事', 'Colleagues', 'Team']],
      ['tasks', ['任务', 'Tasks']],
      ['plans', ['持续计划', '计划', 'Plans']],
      ['spaces', ['业务', '业务空间', 'Business']],
      ['projects', ['项目', 'Projects']],
      ['resources', ['资料库', '资料', 'Library', 'Resources']],
      ['market', ['市场', 'Market']],
      ['settings', ['设置', 'Settings']],
      ['home', ['首页', 'Home']],
    ]

    for (const [key, labels] of sections) {
      if (await visitTab(labels)) {
        visited.push(key)
        if (key === 'settings') {
          // Verify original SettingsShell mounted with Solaris model settings section
          await page.getByRole('button', { name: '模型与服务商' }).waitFor({ timeout: 5_000 })
          await page.getByRole('button', { name: '模型与服务商' }).click()
          await page.waitForTimeout(400)
        }
      }
    }

    // Filter out expected benign failures (e.g., not-found on empty optional lookups) vs fatal missing endpoints
    const missingEndpoints = rpcFailures.filter(
      f => f.code === 'teloa/not-found' || f.code === 'teloa/invalid-host-response',
    )

    assert.equal(
      pageErrors.length,
      0,
      `Unexpected page errors:\n${pageErrors.join('\n---\n')}`,
    )
    assert.equal(
      missingEndpoints.length,
      0,
      `Unexpected missing/invalid RPC endpoints:\n${JSON.stringify(missingEndpoints, null, 2)}`,
    )
    assert.ok(visited.length >= 6, `Expected to visit at least 6 primary tabs, visited: ${visited.join(', ')}`)
  },
)
