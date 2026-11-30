import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

const storageKey = 'teloa.keybindings.v1'
const button = (root, name) => root.getByRole('button', { name, exact: true })
const editSettings = (page) => button(page, '修改设置快捷键')
const originalDialog = (page) => page.getByRole('dialog', { name: '快捷键', exact: true })
async function workbench(t, paired = false) {
  const f = paired
    ? await pairedEnvironments(t)
    : await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await launchLoopbackFirefox()
  t.after(() => browser.close())
  async function device(platform = 'Win32', width = 1320, locale = 'zh-CN', withoutLocks = false) {
    const context = await browser.newContext({
      locale,
      viewport: { width, height: width < 500 ? 844 : 900 },
      reducedMotion: 'reduce',
      colorScheme: 'light',
    })
    await context.addInitScript(
      ({ platform, withoutLocks, storageKey }) => {
        Object.defineProperty(navigator, 'platform', { value: platform })
        if (withoutLocks) Object.defineProperty(navigator, 'locks', { value: undefined })
        const write = Storage.prototype.setItem
        Storage.prototype.setItem = function (key, value) {
          if (key === storageKey && globalThis.refuseShortcutWrite)
            throw new DOMException('Synthetic storage limit', 'QuotaExceededError')
          return write.call(this, key, value)
        }
      },
      { platform, withoutLocks, storageKey },
    )
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    return context
  }
  async function visit(context, hash = 'settings?section=general') {
    const page = await context.newPage()
    page.setDefaultTimeout(13000)
    const response = await page.goto(f.base + '/#' + hash, { waitUntil: 'domcontentloaded' })
    assert.ok(response?.ok(), 'the workbench document was served')
    if (hash.startsWith('settings'))
      await page.locator('[data-teloa-settings-page=general]').waitFor()
    else await page.locator('[data-composer-input]').waitFor()
    return page
  }
  return { ...f, device, visit }
}
async function evidence(page, name) {
  if (process.env.TELOA_UI_EVIDENCE)
    await page.screenshot({
      path: join(process.env.TELOA_UI_EVIDENCE, name),
      animations: 'disabled',
    })
}

test(
  'the original reference edits a physical shortcut, survives a failed write, and restores only this browser profile',
  { timeout: 110000 },
  async (t) => {
    const f = await workbench(t)
    const context = await f.device('MacIntel')
    const first = await f.visit(context)
    await button(first, '编辑快捷键').click()
    const search = first.getByRole('searchbox', { name: '搜索快捷键' })
    await search.waitFor()
    assert.ok(await search.evaluate((el) => el === el.ownerDocument.activeElement))
    const colors = () =>
      originalDialog(first).evaluate((el) => ({
        panel: el.ownerDocument.defaultView.getComputedStyle(el).backgroundColor,
        text: el.ownerDocument.defaultView.getComputedStyle(el.querySelector('h2')).color,
      }))
    assert.deepEqual(await colors(), { panel: 'rgb(244, 242, 237)', text: 'rgb(28, 27, 25)' })
    await evidence(first, 'current-shortcut-reference.png')
    await first.emulateMedia({ colorScheme: 'dark' })
    await until(
      colors,
      (value) => value.text === 'rgb(236, 233, 227)' && value.panel !== 'rgb(244, 242, 237)',
      'original dark theme reaches modal',
    )
    await first.emulateMedia({ colorScheme: 'light' })
    await search.fill('preferences')
    assert.equal(await originalDialog(first).getByRole('listitem').count(), 1)
    await search.fill('')
    await editSettings(first).click()
    const recorder = button(first, '按下快捷键')
    await recorder.focus()
    await first.keyboard.press('Meta+Slash')
    await first.getByText('已被「快捷键速查」占用', { exact: true }).first().waitFor()
    assert.equal(await first.evaluate((k) => localStorage.getItem(k), storageKey), null)
    await first.evaluate(() => {
      globalThis.refuseShortcutWrite = true
    })
    await first.keyboard.press('Meta+Shift+KeyY')
    await button(first, '重试保存').waitFor()
    assert.equal(await first.evaluate((k) => localStorage.getItem(k), storageKey), null)
    await first.evaluate(() => {
      globalThis.refuseShortcutWrite = false
    })
    await button(first, '重试保存').click()
    await editSettings(first).waitFor()
    assert.equal(
      (await first.evaluate((k) => JSON.parse(localStorage.getItem(k)), storageKey)).profiles[
        'web:macos'
      ]['settings.open'].code,
      'KeyY',
    )
    await first.keyboard.press('Escape')
    await originalDialog(first).waitFor({ state: 'hidden' })
    await first.goto(f.base + '/#materials?section=all')
    await first.locator('[data-guest-workbench]').waitFor()
    await first.keyboard.press('Meta+Shift+KeyY')
    await first.locator('[data-teloa-settings-page=general]').waitFor()
    await first.keyboard.press('Meta+Shift+KeyY')
    await first.waitForURL('**/#materials?section=all')
    const tab = await f.visit(context)
    await button(tab, '编辑快捷键').click()
    await button(tab, '恢复全部默认').click()
    const confirm = tab.getByRole('dialog', { name: '恢复全部默认快捷键？' })
    assert.ok(await button(confirm, '取消').evaluate((el) => el === el.ownerDocument.activeElement))
    await button(confirm, '取消').click()
    assert.ok(await button(tab, '恢复全部默认').isEnabled())
    await button(tab, '恢复全部默认').click()
    await button(confirm, '恢复默认').click()
    await confirm.waitFor({ state: 'hidden' })
    await until(
      () => button(tab, '恢复全部默认').isEnabled(),
      (active) => !active,
      'default shortcuts restored',
    )
    await tab.keyboard.press('Escape')
    const phone = await f.visit(await f.device('MacIntel', 390))
    await button(phone, '编辑快捷键').click()
    await phone.getByRole('searchbox').waitFor()
    await evidence(phone, 'current-shortcut-mobile.png')
    assert.equal(await phone.evaluate((k) => localStorage.getItem(k), storageKey), null)
    const linux = await f.visit(await f.device('Linux armv8l', 390))
    await button(linux, '编辑快捷键').click()
    await editSettings(linux).locator('..').getByText('暂无快捷键', { exact: true }).waitFor()
  },
)

test(
  'same-origin tabs arbitrate simultaneous offline preference edits and retain damaged or newer documents',
  { timeout: 110000 },
  async (t) => {
    const f = await workbench(t),
      context = await f.device('Win32', 1320, 'zh-CN', true)
    const pages = await Promise.all([f.visit(context), f.visit(context)])
    await Promise.all(pages.map((page) => button(page, '编辑快捷键').click()))
    await editSettings(pages[0]).click()
    await button(pages[1], '修改快捷键速查快捷键').click()
    await Promise.all(
      pages.map((page, i) => page.keyboard.press(i ? 'Control+Shift+KeyU' : 'Control+Shift+KeyY')),
    )
    const raw = await until(
      () => pages[0].evaluate((k) => localStorage.getItem(k), storageKey),
      (v) => Boolean(v),
      'one preference transaction committed',
    )
    const profile = JSON.parse(raw).profiles['web:windows']
    assert.equal(Object.keys(profile).length, 1)
    const loser = pages['settings.open' in profile ? 1 : 0]
    const review = button(loser, '已核对最新配置')
    await review.waitFor()
    await review.click()
    await button(loser, '按下快捷键').focus()
    await loser.keyboard.press(
      'settings.open' in profile ? 'Control+Shift+KeyU' : 'Control+Shift+KeyY',
    )
    const accepted = await until(
      () => loser.evaluate((k) => JSON.parse(localStorage.getItem(k)), storageKey),
      (doc) => Object.keys(doc.profiles['web:windows']).length === 2,
      'both reviewed edits saved',
    )
    assert.equal(accepted.profiles['web:windows']['settings.open'].code, 'KeyY')
    for (const content of ['{invalid', JSON.stringify({ schemaVersion: 99, profiles: {} })]) {
      await pages[0].evaluate(([k, v]) => localStorage.setItem(k, v), [storageKey, content])
      await until(
        () => editSettings(pages[1]).isDisabled(),
        Boolean,
        'peer protects unreadable preferences',
      )
      assert.equal(await pages[1].evaluate((k) => localStorage.getItem(k), storageKey), content)
      await pages[1].reload()
      await button(pages[1], '编辑快捷键').click()
      await until(
        () => editSettings(pages[1]).isDisabled(),
        Boolean,
        'reload preserves original document',
      )
      assert.equal(await pages[1].evaluate((k) => localStorage.getItem(k), storageKey), content)
      await pages[0].evaluate(
        ([k, v]) => localStorage.setItem(k, JSON.stringify(v)),
        [storageKey, accepted],
      )
      await until(
        () => editSettings(pages[1]).isEnabled(),
        Boolean,
        'repaired configuration is editable',
      )
    }
  },
)

test(
  'actual browser gestures open the selected Node terminal, keep composition local, and create a single conversation',
  { timeout: 100000 },
  async (t) => {
    const f = await workbench(t, true),
      page = await f.visit(await f.device('Win32'), 'conversation=' + f.conversation.id)
    const writes = []
    let terminalSockets = 0
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/workbench/terminal') return
      terminalSockets++
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return
        const frame = JSON.parse(payload)
        if (frame.type === 'write') writes.push(frame.text)
      })
    })
    const target = page.getByRole('combobox', { name: '执行环境' })
    const releaseRead = Promise.withResolvers()
    let changing = false
    let waitingForRead = false
    await page.route('**' + f.root + '/context', async (route) => {
      if (route.request().method() === 'POST') changing = true
      else if (changing) {
        waitingForRead = true
        await releaseRead.promise
      }
      await route.continue().catch(() => {})
    })
    try {
      await target.selectOption(f.container.id)
      await until(() => waitingForRead, Boolean, 'environment read-back held after the write')
      assert.equal(await target.isDisabled(), true)
      await page.keyboard.press('Control+Backquote')
      assert.deepEqual((await f.json('GET', f.root + '/terminals')).terminals, [])
    } finally {
      releaseRead.resolve()
    }
    await until(
      async () => (await target.isEnabled()) && (await target.inputValue()) === f.container.id,
      Boolean,
      'the workbench has read the selected Node back',
    )
    const composer = page.locator('[data-composer-input]')
    await composer.focus()
    await composer.evaluate((el) =>
      el.dispatchEvent(
        new el.ownerDocument.defaultView.CompositionEvent('compositionstart', { bubbles: true }),
      ),
    )
    await page.keyboard.press('Control+Backquote')
    await composer.evaluate((el) =>
      el.dispatchEvent(
        new el.ownerDocument.defaultView.CompositionEvent('compositionend', { bubbles: true }),
      ),
    )
    assert.deepEqual((await f.json('GET', f.root + '/terminals')).terminals, [])
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Control+Backquote')
    const screen = page.locator('[data-terminal-state=connected]')
    await screen.waitFor()
    const [terminal] = (await f.json('GET', f.root + '/terminals')).terminals
    assert.equal(terminal.environmentId, f.container.id)
    assert.equal(await screen.getAttribute('data-sidebar-terminal'), terminal.id)
    const input = page.getByRole('textbox', { name: '终端输入' })
    const panel = page.getByRole('complementary', { name: '文件浏览器', exact: true })
    const docked = await panel.boundingBox()
    assert.ok(docked && docked.width < page.viewportSize().width)
    const socketCount = terminalSockets
    await input.press('Control+Alt+Enter')
    const leaveFullscreen = panel.getByRole('button', { name: '退出全屏', exact: true })
    await leaveFullscreen.waitFor()
    assert.equal((await panel.boundingBox()).width, page.viewportSize().width)
    assert.ok(await input.evaluate((element) => element === element.ownerDocument.activeElement))
    assert.deepEqual(writes, [])
    await leaveFullscreen.click()
    await panel.getByRole('button', { name: '全屏', exact: true }).waitFor()
    assert.equal((await panel.boundingBox()).width, docked.width)
    assert.equal(terminalSockets, socketCount)
    assert.equal(await screen.getAttribute('data-sidebar-terminal'), terminal.id)
    await input.focus()
    await input.pressSequentially('cat marker.txt')
    await input.press('Enter')
    await screen
      .locator('.xterm-rows')
      .getByText('container default', { exact: true })
      .first()
      .waitFor()
    await input.press('Control+Alt+KeyP')
    const tree = page.getByRole('tab', { name: '文件', exact: true, selected: true })
    await tree.waitFor({ timeout: 4500 })
    assert.ok(await tree.evaluate((tab) => tab === tab.ownerDocument.activeElement))
    const fileTree = page.locator('[data-files-body]')
    await fileTree.getByRole('button', { name: 'marker.txt', exact: true }).waitFor()
    await fileTree.locator('[data-files-auto-refresh]').click()
    await writeFile(join(f.container.directory, 'from-the-selected-node.txt'), 'synthetic data')
    const directoryRequests = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname.endsWith('/directories')) directoryRequests.push(url.pathname)
    })
    await composer.press('Control+Alt+KeyR')
    await tree.press('Control+Alt+KeyR')
    await fileTree
      .getByRole('button', { name: 'from-the-selected-node.txt', exact: true })
      .waitFor()
    assert.deepEqual(directoryRequests, ['/api/environments/' + f.container.id + '/directories'])
    assert.ok(await tree.evaluate((tab) => tab === tab.ownerDocument.activeElement))
    await tree.press('ArrowRight')
    await screen.waitFor()
    assert.equal(await screen.getAttribute('data-sidebar-terminal'), terminal.id)
    assert.equal(writes.join(''), 'cat marker.txt\r')
    assert.deepEqual(
      (await f.json('GET', f.root + '/terminals')).terminals.map((t) => t.id),
      [terminal.id],
    )
    await input.press('Control+Backquote')
    const second = screen.and(
      page.locator('[data-sidebar-terminal]:not([data-sidebar-terminal="' + terminal.id + '"])'),
    )
    await second.waitFor()
    const secondId = await second.getAttribute('data-sidebar-terminal')
    assert.ok(secondId)
    await composer.press('Control+Alt+KeyW')
    assert.deepEqual(
      (await f.json('GET', f.root + '/terminals')).terminals.map((t) => t.id).sort(),
      [terminal.id, secondId].sort(),
    )
    const writesBeforeClose = writes.length
    const [termination] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith(f.root + '/terminals/' + secondId) &&
          response.request().method() === 'DELETE',
      ),
      second.getByRole('textbox', { name: '终端输入' }).press('Control+Alt+KeyW'),
    ])
    assert.deepEqual(await termination.json(), { closed: true })
    assert.equal(writes.length, writesBeforeClose)
    assert.deepEqual(
      (await f.json('GET', f.root + '/terminals')).terminals.map((t) => t.id),
      [terminal.id],
    )
    await page.locator('[data-environment-panel-toggle]').click()
    await composer.focus()
    await composer.press('Control+Alt+KeyP')
    await tree.waitFor()
    assert.ok(await tree.evaluate((tab) => tab === tab.ownerDocument.activeElement))
    const options = page.locator('[data-teloa-conversation-options]')
    await options.click()
    const openMenu = page.getByRole('menu').filter({ has: page.getByRole('menuitem') })
    await openMenu.waitFor()
    const sessions = (await f.json('GET', '/conversations')).conversations.length
    await page.keyboard.press('Control+Alt+KeyN')
    assert.equal((await f.json('GET', '/conversations')).conversations.length, sessions)
    await page.keyboard.press('Escape')
    await openMenu.waitFor({ state: 'hidden' })
    await composer.focus()
    await page.keyboard.press('Control+Slash')
    await originalDialog(page).waitFor()
    const before = (await f.json('GET', '/conversations')).conversations.length
    await page.keyboard.press('Control+Alt+KeyN')
    assert.equal((await f.json('GET', '/conversations')).conversations.length, before)
    await page.keyboard.press('Control+Alt+KeyW')
    await originalDialog(page).waitFor({ state: 'hidden' })
    assert.ok(await composer.evaluate((input) => input === input.ownerDocument.activeElement))
    await page.keyboard.down('Control')
    await page.keyboard.down('Alt')
    await page.keyboard.down('n')
    await page.keyboard.down('n')
    await page.keyboard.up('n')
    await page.keyboard.up('Alt')
    await page.keyboard.up('Control')
    await page.waitForFunction(
      (id) =>
        globalThis.location.hash.startsWith('#conversation=') &&
        globalThis.location.hash !== '#conversation=' + id,
      f.conversation.id,
    )
    assert.equal((await f.json('GET', '/conversations')).conversations.length, before + 1)
  },
)

test(
  'the reference and physical recorder follow each of the ten workbench languages',
  { timeout: 130000 },
  async (t) => {
    const f = await workbench(t)
    const cases = [
      ['zh-CN', '编辑快捷键', '快捷键', '按下快捷键'],
      ['zh-TW', '編輯快速鍵', '快速鍵', '按下快速鍵'],
      ['en', 'Edit shortcuts', 'Keyboard shortcuts', 'Press a shortcut'],
      ['ja', 'ショートカットを編集', 'キーボードショートカット', 'キーを押してください'],
      ['ko', '단축키 편집', '키보드 단축키', '단축키 누르기'],
      ['vi', 'Chỉnh sửa phím tắt', 'Phím tắt', 'Nhấn tổ hợp phím'],
      ['es', 'Editar atajos', 'Atajos de teclado', 'Pulsa una combinación'],
      ['fr', 'Modifier les raccourcis', 'Raccourcis clavier', 'Appuyez sur les touches'],
      ['de', 'Tastenkürzel bearbeiten', 'Tastenkürzel', 'Tastenkombination drücken'],
      ['pt', 'Editar atalhos', 'Atalhos de teclado', 'Pressione as teclas'],
    ]
    for (const [locale, open, title, record] of cases) {
      const context = await f.device('Linux x86_64', 840, locale)
      const pendingAsset = Promise.withResolvers()
      if (locale === 'fr') {
        await context.route('**/fixture-optional-image.png', async (route) => {
          await pendingAsset.promise
          await route.fulfill({ status: 204 }).catch(() => {})
        })
        await context.addInitScript(() => {
          const { document, Image } = globalThis
          document.addEventListener(
            'DOMContentLoaded',
            () => {
              const image = new Image()
              image.hidden = true
              image.src = '/fixture-optional-image.png'
              document.body.append(image)
            },
            { once: true },
          )
        })
      }
      try {
        const page = await f.visit(context)
        await button(page, open).click()
        const dialog = page.getByRole('dialog', { name: title, exact: true })
        await dialog.getByRole('listitem').first().getByRole('button').click()
        const recorder = button(dialog, record)
        await recorder.waitFor()
        if (locale === 'fr')
          assert.equal(await page.evaluate(() => globalThis.document.readyState), 'interactive')
        pendingAsset.resolve()
        await page.keyboard.press('Escape')
        await recorder.waitFor({ state: 'hidden' })
        assert.ok(await dialog.isVisible(), 'closing the recorder keeps its reference open')
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'hidden' })
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : String(cause)
        throw new Error(`Shortcut reference and recorder in ${locale} — ${detail}`, { cause })
      } finally {
        pendingAsset.resolve()
        await context.close()
      }
    }
  },
)

test(
  'loading the owner settings during a held click preserves the shortcuts action',
  { timeout: 50000 },
  async (t) => {
    const f = await workbench(t)
    const context = await f.device('Linux x86_64', 840, 'vi')
    const gate = Promise.withResolvers()
    await context.route('**/api/settings/display', async (route) => {
      const response = await route.fetch()
      await gate.promise
      await route.fulfill({ response }).catch(() => {})
    })
    try {
      const page = await f.visit(context)
      const open = button(page, 'Chỉnh sửa phím tắt')
      await open.scrollIntoViewIfNeeded()
      const before = await open.boundingBox()
      assert.ok(before)
      await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
      await page.mouse.down()
      gate.resolve()
      await page.locator('#settings-content fieldset[aria-label]:not(:disabled)').waitFor()
      await page.mouse.up()
      await page
        .getByRole('dialog', { name: 'Phím tắt', exact: true })
        .getByRole('listitem')
        .first()
        .waitFor()
      await page.keyboard.press('Escape')
      const dialog = page.getByRole('dialog', { name: 'Phím tắt', exact: true })
      await dialog.waitFor({ state: 'hidden' })
      await open.scrollIntoViewIfNeeded()
      const settled = await open.boundingBox()
      await page.mouse.move(settled.x + settled.width / 2, settled.y + settled.height / 2)
      await page.mouse.down()
      await page.mouse.move(2, 2, { steps: 4 })
      await page.mouse.up()
      assert.equal(await dialog.count(), 0)
      await open.focus()
      await page.keyboard.press('Enter')
      await dialog.waitFor()
    } finally {
      gate.resolve()
      await context.close()
    }
  },
)
