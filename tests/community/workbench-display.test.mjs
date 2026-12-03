import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { openWorkbenchAccount, openWorkbenchPage } from './open-workbench-page.mjs'
import { until } from './compose-project.mjs'

const path = '/api/settings/display'
test('display preferences belong to the deployment owner and reject lost updates across browsers', async (t) => {
  const { api, json, ctx } = await protocolFixture(t, { pairAssistant: false })
  const defaults = await json('GET', path)
  assert.equal(defaults.revision, 0)
  assert.equal(defaults.preferences.developerTools, true)
  assert.deepEqual(defaults.preferences.text, { size: 14, family: '' })
  assert.equal((await api('GET', path, undefined, '')).status, 401)
  assert.equal((await api('GET', path + '?asEmployee=1')).status, 403)
  assert.equal((await api('GET', '/api/deployment/release', undefined, '')).status, 401)
  const release = await json('GET', '/api/deployment/release')
  assert.equal(
    release.version,
    JSON.parse(await readFile('packages/teloa/platform/package.json', 'utf8')).version,
  )
  assert.equal(release.edition, 'community')
  const update = (expectedRevision, preferences) => ({
    requestId: randomUUID(),
    expectedRevision,
    preferences,
  })
  const invalid = update(0, { ...defaults.preferences, code: { size: 17, family: '' } })
  assert.equal((await api('PUT', path, invalid)).status, 422)
  const a = update(0, { ...defaults.preferences, theme: 'dark' })
  const b = update(0, { ...defaults.preferences, language: 'de' })
  const results = await Promise.all([api('PUT', path, a), api('PUT', path, b)])
  assert.deepEqual(results.map((item) => item.status).sort(), [200, 409])
  const winner = results[0].ok ? a : b
  const first = await json('GET', path)
  assert.deepEqual(first, { revision: 1, preferences: winner.preferences })
  const third = update(1, {
    ...first.preferences,
    text: { size: 18, family: ' Arial Narrow,  monospace ' },
  })
  await json('PUT', path, third)
  assert.deepEqual(await json('PUT', path, winner), { revision: 1 })
  assert.equal((await api('PUT', path, { ...winner, preferences: third.preferences })).status, 409)
  const saved = await json('GET', path)
  assert.equal(saved.revision, 2)
  assert.deepEqual(saved.preferences.text, { size: 18, family: '"Arial Narrow", monospace' })
  assert.equal(
    (await api('PUT', path, update(2, { ...saved.preferences, developerTools: 'true' }))).status,
    422,
  )
  const hide = update(2, { ...saved.preferences, developerTools: false })
  assert.deepEqual(await json('PUT', path, hide), { revision: 3 })
  const olderPage = { ...saved.preferences, theme: 'light' }
  delete olderPage.developerTools
  const oldEdit = update(3, olderPage)
  assert.deepEqual(await json('PUT', path, oldEdit), { revision: 4 })
  assert.deepEqual(await json('PUT', path, oldEdit), { revision: 4 })
  assert.equal((await json('GET', path)).preferences.developerTools, false)
  // A display document written before the coding-tools field keeps its fonts and revision.
  const prior = await ctx.database.pool.query(
    "UPDATE workspace_display_preferences SET preferences = preferences - 'developerTools' WHERE revision = 4",
  )
  assert.equal(prior.rowCount, 1)
  assert.deepEqual(await json('GET', path), {
    revision: 4,
    preferences: { ...olderPage, developerTools: true },
  })
  assert.equal((await json('GET', '/api/settings/profile')).basics.language, null)
})

test('a settings tab clears a confirmed logout even when its next identity read fails', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await launchLoopbackFirefox()
  f.closePeers(() => browser.close())
  const context = await browser.newContext({ locale: 'zh-CN' })
  assert.ok(
    (
      await context.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  const account = await context.newPage()
  await openWorkbenchPage(account, f.base, 'signed-in')
  const settings = await context.newPage()
  await openWorkbenchPage(settings, f.base + '/#settings?section=general', 'signed-in')
  await settings.locator('[data-teloa-settings-page="general"]').waitFor()
  await settings.route(f.base + '/api/session', (route) => route.fulfill({ status: 503 }))
  await openWorkbenchAccount(account)
  await account.getByRole('button', { name: '退出登录', exact: true }).click()
  await settings.locator('header').getByRole('button', { name: '登录', exact: true }).waitFor({
    timeout: 12_000,
  })
  assert.equal(await settings.locator('[data-teloa-settings-page="general"]').count(), 0)
})

test('foreground checks let slow owner settings finish and still receive a later revision', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await launchLoopbackFirefox()
  f.closePeers(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', colorScheme: 'light' })
  const login = await page.request.post(f.base + '/api/session/login', {
    data: { password: 'synthetic owner' },
  })
  assert.ok(login.ok())
  await openWorkbenchPage(page, f.base + '/#settings?section=general', 'signed-in')
  const general = page.locator('[data-teloa-settings-page="general"]')
  await general.getByRole('button', { name: '深色', exact: true }).waitFor()
  const foreground = () =>
    page.evaluate(() => {
      if (globalThis.document.hidden) return false
      globalThis.document.dispatchEvent(new Event('visibilitychange'))
      return true
    })
  await page.bringToFront()
  const profilePath = '/api/settings/profile'
  const display = f.holdSuccessfulResponses('GET', path)
  const profile = f.holdSuccessfulResponses('GET', profilePath)
  const attention = f.holdSuccessfulResponses('GET', '/workbench/attention/count')
  try {
    const [displayRequest, profileRequest] = await Promise.all([
      page.waitForRequest((r) => r.url() === f.base + path && r.method() === 'GET'),
      page.waitForRequest((r) => r.url() === f.base + profilePath && r.method() === 'GET'),
      foreground().then((visible) => assert.equal(visible, true)),
    ])
    await Promise.all([display.received, profile.received, attention.received])
    for (let i = 0; i < 2; i++) assert.equal(await foreground(), true)
    assert.equal(display.count(), 1)
    assert.equal(profile.count(), 1)
    display.release()
    profile.release()
    for (const request of [displayRequest, profileRequest]) {
      const response = await request.response()
      assert.ok(response?.ok(), request.failure()?.errorText ?? 'settings response missing')
      assert.equal(await response.finished(), null)
    }
    const current = await f.json('GET', path)
    await f.json('PUT', path, {
      requestId: randomUUID(),
      expectedRevision: current.revision,
      preferences: { ...current.preferences, theme: 'dark' },
    })
    await until(
      () => page.locator('[data-guest-workbench]').getAttribute('data-theme'),
      (value) => value === 'dark',
      'saved owner theme after delayed foreground reads',
    )
  } finally {
    display.release()
    profile.release()
    attention.release()
  }
})

test(
  'Firefox keeps the original appearance, language, font and About controls usable across devices',
  { timeout: 140000 },
  async (t) => {
    const { json, ctx, base } = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    async function open(locale, width, scheme) {
      const context = await browser.newContext({
        locale,
        viewport: { width, height: width < 500 ? 844 : 900 },
        colorScheme: scheme,
        reducedMotion: 'reduce',
      })
      const login = await context.request.post(base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
      assert.ok(login.ok())
      const page = await context.newPage()
      page.setDefaultTimeout(14000)
      const session = await openWorkbenchPage(
        page,
        base + '/#settings?section=general',
        'signed-in',
      )
      assert.deepEqual(session, await login.json())
      await page.locator('[data-teloa-settings-page="general"] fieldset[aria-label]').waitFor()
      return page
    }
    const main = await open('zh-CN', 1320, 'light'),
      phone = await open('en-US', 390, 'dark')
    const desktopFrame = main.locator('[data-guest-workbench]'),
      mobileFrame = phone.locator('[data-guest-workbench]')
    assert.equal(await desktopFrame.getAttribute('data-theme'), 'light')
    assert.equal(await mobileFrame.getAttribute('data-theme'), 'dark')
    async function checkBrowserColor(frame) {
      const { background, colors } = await frame.evaluate((element) => ({
        background: element.ownerDocument.defaultView.getComputedStyle(element).backgroundColor,
        colors: Array.from(
          element.ownerDocument.head.querySelectorAll('meta[name="theme-color"]'),
          (meta) => {
            const style = element.ownerDocument.createElement('span').style
            style.backgroundColor = meta.content
            return style.backgroundColor
          },
        ),
      }))
      assert.deepEqual(colors, [background])
    }
    await checkBrowserColor(desktopFrame)
    await checkBrowserColor(mobileFrame)
    for (const scheme of ['light', 'dark']) {
      await phone.emulateMedia({ colorScheme: scheme })
      await until(
        () => mobileFrame.getAttribute('data-theme'),
        (value) => value === scheme,
        'system appearance',
      )
      await checkBrowserColor(mobileFrame)
    }
    const profile = main.getByRole('region', { name: '个人资料', exact: true })
    await profile.getByRole('textbox', { name: '显示名称' }).fill('验收用户')
    await profile.getByRole('button', { name: '保存' }).click()
    await profile.getByRole('status').waitFor()
    assert.equal((await json('GET', '/api/settings/profile')).basics.displayName, '验收用户')
    assert.equal(await profile.getByLabel('工作语言').count(), 0)
    const source = await json('GET', '/api/settings/models')
    const suggestions = main.getByRole('checkbox', { name: /下一条建议/ })
    await suggestions.uncheck()
    assert.ok(await phone.getByRole('checkbox', { name: /suggestion/i }).isChecked())
    assert.deepEqual(await json('GET', '/api/settings/models'), source)
    // Drop only the reply after the server accepted the change.
    let drop = true
    await main.route('**/api/settings/display', async (route) => {
      if (drop && route.request().method() === 'PUT') {
        drop = false
        assert.ok((await route.fetch()).ok())
        await route.abort()
      } else await route.continue()
    })
    await main.getByRole('button', { name: '深色', exact: true }).click()
    await until(
      () => desktopFrame.getAttribute('data-theme'),
      (v) => v === 'dark',
      'confirmed lost display receipt',
    )
    await checkBrowserColor(desktopFrame)
    assert.equal(await main.getByRole('alert').count(), 0)
    await main.getByRole('button', { name: '更多字体设置' }).click()
    await main.getByRole('button', { name: '增大字号', exact: true }).click()
    const textFont = main.getByRole('textbox', { name: '正文字体', exact: true })
    await textFont.fill('Arial Narrow, monospace')
    await textFont.press('Enter')
    await until(
      () => json('GET', path),
      (v) => v.preferences.text.family === '"Arial Narrow", monospace',
      'saved chosen font family',
    )
    await main.getByRole('button', { name: '增大代码字号' }).click()
    await main.getByRole('button', { name: '增大终端字号' }).click()
    await until(
      () =>
        mobileFrame.evaluate((el) =>
          el.ownerDocument.defaultView
            .getComputedStyle(el)
            .getPropertyValue('--dsh-terminal-font-size'),
        ),
      (v) => v === '14px',
      'other device sees new font settings',
    )
    assert.equal(
      await desktopFrame.evaluate((el) =>
        el.ownerDocument.defaultView.getComputedStyle(el).getPropertyValue('--dsh-code-font-size'),
      ),
      '12px',
    )
    assert.match(
      await desktopFrame.evaluate(
        (el) => el.ownerDocument.defaultView.getComputedStyle(el).fontFamily,
      ),
      /Arial Narrow/,
    )
    await main.getByRole('button', { name: '语言', exact: true }).focus()
    await main.keyboard.press('Enter')
    await main.getByRole('menuitem', { name: 'English', exact: true }).click()
    await until(
      () => main.locator('html').getAttribute('lang'),
      (v) => v === 'en',
      'document language',
    )
    assert.equal((await json('GET', '/api/settings/profile')).basics.language, null)
    await main.reload()
    await main.getByRole('button', { name: 'Dark', exact: true }).waitFor()
    assert.equal(
      await main.getByRole('button', { name: 'Dark', exact: true }).getAttribute('aria-pressed'),
      'true',
    )
    assert.ok(!(await main.getByRole('checkbox', { name: /suggestion/i }).isChecked()))
    await main.getByRole('button', { name: 'More font settings' }).click()
    const family = main.getByRole('textbox', { name: 'Text font', exact: true })
    await family.fill('')
    await family.press('Enter')
    await until(
      () => json('GET', path),
      (v) => v.preferences.text.family === '',
      'restore the original text font',
    )
    await main.unroute('**/api/settings/display')
    let reject = true
    await main.route('**/api/settings/display', async (route) => {
      if (reject && route.request().method() === 'PUT') {
        reject = false
        return route.abort()
      }
      return route.continue()
    })
    await main.getByRole('button', { name: 'Light', exact: true }).click()
    await main
      .getByRole('alert')
      .filter({ hasText: /cannot confirm/i })
      .waitFor()
    assert.equal(await desktopFrame.getAttribute('data-theme'), 'dark')
    await main.getByRole('button', { name: 'Light', exact: true }).click()
    await until(
      () => desktopFrame.getAttribute('data-theme'),
      (v) => v === 'light',
      'retry the rejected write',
    )
    await main.getByRole('button', { name: 'Dark', exact: true }).click()
    await until(
      () => desktopFrame.getAttribute('data-theme'),
      (v) => v === 'dark',
      'return to dark appearance',
    )
    const about = main.getByRole('button', { name: 'About', exact: true })
    await about.click()
    const release = await json('GET', '/api/deployment/release')
    await main.getByText('v' + release.version, { exact: true }).waitFor()
    assert.equal(await main.locator('tr[aria-current="true"]').count(), 1)
    const support = main.getByRole('link', { name: 'support@teloa.ai', exact: true })
    assert.equal(await support.getAttribute('href'), 'mailto:support@teloa.ai')
    const qr = main.getByRole('button', { name: 'Support the author', exact: true })
    await qr.click()
    await main.getByRole('dialog').getByRole('img').waitFor()
    await main.keyboard.press('Escape')
    await until(
      () => qr.evaluate((el) => el === el.ownerDocument.activeElement),
      Boolean,
      'QR dialog restored keyboard focus',
    )
    const outgoing = []
    await main.route('https://feedback.teloa.ai/**', (route) => {
      if (route.request().method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-headers': 'content-type',
            'access-control-allow-methods': 'POST',
          },
        })
      const payload = route.request().postDataJSON()
      outgoing.push(payload)
      return route.fulfill({
        json: { stored: true, receiptId: 'TF-' + randomUUID(), notification: 'pending' },
        headers: { 'access-control-allow-origin': '*' },
      })
    })
    await main.getByRole('button', { name: 'Send feedback', exact: true }).click()
    const feedback = main.getByRole('dialog')
    await feedback.getByRole('textbox', { name: 'Details' }).fill('Synthetic display test feedback')
    assert.deepEqual(outgoing, [])
    await feedback.getByRole('button', { name: 'Confirm and send' }).click()
    await feedback.getByRole('status').getByText(/TF-/).waitFor()
    assert.equal(outgoing.length, 1)
    assert.equal(outgoing[0].message, 'Synthetic display test feedback')
    assert.equal(outgoing[0].appVersion, release.version)
    assert.equal(outgoing[0].email, '')
    await main.reload()
    await support.waitFor()
    assert.equal(
      await main.locator('[data-teloa-settings-page]').getAttribute('data-teloa-settings-page'),
      'teloa-about',
    )
    await phone.goto(base + '/#settings?section=teloa-about')
    await phone.getByText('v' + release.version, { exact: true }).waitFor()
    assert.equal(
      await phone
        .locator('#settings-content')
        .evaluate((el) => el.scrollWidth > el.clientWidth + 1),
      false,
    )
    // Keep the direct link's active settings tab visible on a narrow screen.
    const activeTab = phone.locator('nav [aria-current="page"][aria-controls="settings-content"]')
    const box = await activeTab.boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390)
    await main.goto(base + '/#settings?section=general')
    await main.getByRole('button', { name: 'Language', exact: true }).click()
    await main.getByRole('menuitem', { name: '简体中文', exact: true }).click()
    await phone.getByRole('heading', { name: '关于', exact: true }).waitFor()
    await main.getByRole('checkbox', { name: /下一条建议/ }).check()
    await main.getByRole('button', { name: '更多字体设置' }).click()
    if (process.env.TELOA_UI_EVIDENCE) {
      await Promise.all(
        [main, phone].map((page) =>
          page.evaluate(() => globalThis.document.fonts.ready.then(() => true)),
        ),
      )
      await main.locator('#settings-content').evaluate((el) => {
        el.scrollTop = 0
      })
      await main.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-display-settings.png'),
      })
      await phone.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-about-mobile.png'),
      })
    }
    const missedRead = phone.waitForResponse(
      (response) => response.url().endsWith(path) && response.status() === 503,
    )
    await phone.route('**' + path, (route) =>
      route.fulfill({ status: 503, json: { error: 'temporary_read_failure' } }),
    )
    await main.getByRole('button', { name: '浅色', exact: true }).click()
    await missedRead
    await phone.getByRole('heading', { name: '关于', exact: true }).waitFor()
    assert.equal(await mobileFrame.getAttribute('data-theme'), 'dark')
    await phone.unroute('**' + path)
    await main.getByRole('button', { name: '增大终端字号' }).click()
    await until(
      () => mobileFrame.getAttribute('data-theme'),
      (value) => value === 'light',
      'next notification recovered the missed display revision',
    )
  },
)

test(
  'a paired Node keeps its terminal session while the workbench updates the visible text, code and terminal fonts',
  { timeout: 100000 },
  async (t) => {
    const f = await pairedEnvironments(
      t,
      () => 'Visible font sample with `inline-probe`.\n\n```text\nblock-probe\n```',
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1320, height: 880 },
    })
    await context.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    const sockets = []
    const writes = []
    page.on('websocket', (socket) => {
      if (!new URL(socket.url()).pathname.endsWith('/workbench/terminal')) return
      sockets.push(socket)
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return
        const frame = JSON.parse(payload)
        if (frame.type === 'write') writes.push(frame.text)
      })
    })
    await page.goto(f.base + '/#conversation=' + f.conversation.id)
    await page.locator('[data-composer-input]').fill('Show the font sample')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    const log = page.getByRole('log'),
      inline = log.locator('p code').filter({ hasText: 'inline-probe' }),
      paragraph = log.locator('p').filter({ hasText: 'Visible font sample' }),
      block = log.locator('pre code').filter({ hasText: 'block-probe' })
    await block.waitFor()
    await page.getByRole('button', { name: '工具侧栏', exact: true }).click()
    await page.getByRole('button', { name: '工作区文件', exact: true }).click()
    await page
      .locator('[data-environment-files]')
      .getByRole('button', { name: '新建终端', exact: true })
      .click()
    const screen = page.locator('[data-terminal-state=connected]'),
      rows = screen.locator('.xterm-rows')
    await rows.waitFor()
    const terminalId = await screen.getAttribute('data-sidebar-terminal')
    const value = (locator) =>
      locator.evaluate((el) => {
        const style = el.ownerDocument.defaultView.getComputedStyle(el)
        return { family: style.fontFamily, size: style.fontSize }
      })
    assert.equal((await value(rows)).size, '13px')
    const display = await f.json('GET', path)
    await f.json('PUT', path, {
      requestId: randomUUID(),
      expectedRevision: display.revision,
      preferences: {
        ...display.preferences,
        text: { size: 18, family: 'serif' },
        code: { size: 15, family: 'monospace' },
        terminal: { size: 19, family: 'Courier New' },
      },
    })
    await until(
      () => value(rows),
      (style) => style.size === '19px' && style.family.includes('Courier New'),
      'live xterm font and size',
    )
    assert.equal((await value(paragraph)).size, '18px')
    assert.equal((await value(inline)).size, '16px')
    assert.equal((await value(block)).size, '15px')
    assert.match((await value(block)).family, /^monospace/)
    assert.match((await value(paragraph)).family, /^serif/)
    const input = page.getByRole('textbox', { name: '终端输入' })
    const command = "printf 'font-%s\\n' retained"
    const start = writes.length
    await input.focus()
    await input.pressSequentially(command)
    await input.press('Enter')
    await rows.getByText('font-retained', { exact: true }).first().waitFor()
    assert.equal(writes.slice(start).join(''), command + '\r')
    assert.equal(await screen.getAttribute('data-sidebar-terminal'), terminalId)
    assert.equal(sockets.length, 1)
  },
)
