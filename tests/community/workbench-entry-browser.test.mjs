import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

async function checkDialogAppearance(page) {
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  const { surface, card, ink, frameInk, font, frameFont, overflow } = await dialog.evaluate(
    (el) => {
      const doc = el.ownerDocument
      const win = doc.defaultView
      const style = win.getComputedStyle(el)
      const frame = win.getComputedStyle(doc.querySelector('[data-guest-workbench]'))
      return {
        surface: style.backgroundColor,
        card: win.getComputedStyle(doc.querySelector('[data-composer-card]')).backgroundColor,
        ink: style.color,
        frameInk: frame.color,
        font: style.fontFamily,
        frameFont: frame.fontFamily,
        overflow: el.scrollWidth > el.clientWidth,
      }
    },
  )
  assert.equal(surface, card)
  assert.equal(ink, frameInk)
  assert.equal(font, frameFont)
  assert.equal(overflow, false)
}

test('guest tools open the themed account dialog and preserve a draft through sign-in', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const { revision, preferences } = await f.json('GET', '/api/settings/display')
  await f.json('PUT', '/api/settings/display', {
    requestId: randomUUID(),
    expectedRevision: revision,
    preferences: { ...preferences, theme: 'light' },
  })
  const browser = await launchLoopbackFirefox()
  f.closePeers(() => browser.close())
  const page = await browser.newPage({
    locale: 'zh-CN',
    colorScheme: 'dark',
    viewport: { width: 390, height: 844 },
  })
  const requests = new Set()
  page.on('request', (request) => {
    if (['fetch', 'xhr', 'eventsource'].includes(request.resourceType()))
      requests.add(new URL(request.url()).pathname)
  })
  await openWorkbenchPage(page, f.base, 'signed-out')
  const guest = page.locator('[data-guest-home]')
  const draft = guest.getByRole('textbox')
  const start = guest.getByRole('button', { name: '开始工作' })
  const text = '整理本周待办\n先核对资料'
  assert.ok(await start.isDisabled())
  await draft.fill(text)
  const tabs = page.getByRole('navigation', { name: '工作台', exact: true })
  await tabs.getByRole('button', { name: '自动化' }).click()
  await page.getByRole('heading', { name: '自动化', exact: true }).waitFor()
  await tabs.getByRole('button', { name: '总览' }).click()
  assert.equal(await draft.inputValue(), text)
  const dialog = page.getByRole('dialog')
  for (const trigger of [
    guest.getByRole('button', { name: '附件', exact: true }),
    guest.getByRole('button', { name: '执行环境', exact: true }),
    guest.getByRole('button', { name: '语音输入', exact: true }),
    guest.getByRole('region', { name: '继续工作' }).getByRole('button'),
    start,
  ]) {
    await trigger.focus()
    await trigger.press('Enter')
    await checkDialogAppearance(page)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.ok(await trigger.evaluate((el) => el === el.ownerDocument.activeElement))
    assert.equal(await draft.inputValue(), text)
  }
  assert.deepEqual([...requests], ['/api/session'])
  await start.click()
  const password = dialog.getByLabel('密码', { exact: true })
  await password.fill('wrong password')
  const login = dialog.getByRole('button', { name: '登录', exact: true })
  await login.click()
  await dialog.getByRole('alert').waitFor()
  await password.fill('synthetic owner')
  await login.click()

  const frame = page.locator('[data-guest-workbench][data-theme="light"]')
  const card = frame.locator('[data-composer-card]')
  const editor = card.locator('[data-composer-input]')
  await editor.getByText('先核对资料').waitFor()
  assert.equal(await editor.innerText(), text)
  const topic = await frame
    .locator('[data-conversation-session]')
    .getAttribute('data-conversation-session')
  assert.deepEqual((await f.json('GET', '/conversations/' + topic + '/messages')).messages, [])
  const place = card.locator('[data-conversation-place]')
  const send = card.getByRole('button', { name: '发送消息', exact: true })
  await place.waitFor()
  for (const width of [320, 390, 1366]) {
    await page.setViewportSize({ width, height: 844 })
    const contextBox = await place.boundingBox()
    const sendBox = await send.boundingBox()
    assert.ok(
      sendBox.y < contextBox.y + contextBox.height,
      'send shares a row with the tools at ' + width,
    )
    assert.ok(sendBox.x + sendBox.width <= width)
    assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  await page.locator('header').getByRole('button', { name: '账号', exact: true }).click()
  await checkDialogAppearance(page)
  await dialog.getByRole('button', { name: '退出登录' }).click()
  await guest.waitFor()
  assert.equal(await draft.inputValue(), '')
})
