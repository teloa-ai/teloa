import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test('the desktop opener keeps each file or directory gesture on its supplied target and shows one local error', async (t) => {
  const fixture = await buildBrowserFixture(
    'tests/community/optional-settings/desktop-open.tsx',
    'DesktopOpenReview',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  for (const width of [1366, 390]) {
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width, height: 844 } })
    const network = [],
      errors = []
    page.on('request', (req) => network.push(req.url()))
    page.on('pageerror', (err) => errors.push(err.message))
    await page.setContent('<html lang="zh-CN"><body><div id="root"></div></body></html>')
    await page.addStyleTag({ content: fixture.css })
    await page.addScriptTag({ content: fixture.code })
    const display = (state) =>
      page.evaluate((value) => globalThis.desktopOpenReview.display(value), state)
    const calls = () => page.evaluate(() => globalThis.desktopOpenReview.calls)
    const settle = (ok) =>
      page.evaluate((result) => globalThis.desktopOpenReview.settle(result), ok)
    const file = {
      kind: 'file',
      binding: 'sample/file-a',
      defaultId: 'viewer',
      failed: false,
      applications: [
        { id: 'editor', name: '样品编辑器', icon: 'https://example.invalid/icon.png' },
        { id: 'viewer', name: '样品查看器', icon: null },
      ],
    }
    const split = page.locator('[data-open-target]')
    assert.equal(await split.count(), 0)
    await display(file)
    const primary = page.getByRole('button', { name: '用 样品查看器 打开', exact: true })
    const more = page.getByRole('button', { name: '更多打开方式', exact: true })
    await primary.waitFor()
    await more.press('Enter')
    const menu = page.getByRole('menu')
    await menu.getByRole('menuitem', { name: '样品查看器（默认）' }).waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await menu.screenshot({
        animations: 'disabled',
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-desktop-open-' + width + '.png'),
      })
    }
    assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), [
      '样品编辑器',
      '样品查看器（默认）',
      '显示文件位置',
    ])
    await menu.getByRole('menuitem', { name: '样品编辑器', exact: true }).press('Enter')
    await page.waitForFunction(() => globalThis.desktopOpenReview.calls.length === 1)
    assert.ok(await primary.isDisabled())
    await split
      .locator('button')
      .first()
      .evaluate((button) => button.click())
    assert.deepEqual(await calls(), [
      { binding: file.binding, operation: { kind: 'application', id: 'editor' } },
    ])
    await settle(false)
    await page.getByRole('alert').getByText('打开失败，请重试').waitFor()
    assert.equal(
      (await page.locator('body').innerText()).includes('synthetic private diagnostic'),
      false,
    )
    await primary.press('Enter')
    await page.waitForFunction(() => globalThis.desktopOpenReview.calls.length === 2)
    const next = {
      ...file,
      binding: 'sample/file-b',
      applications: [],
      defaultId: undefined,
      prominent: true,
    }
    await display(next)
    const reveal = page.getByRole('button', { name: '显示文件位置', exact: true })
    await reveal.waitFor()
    await settle(false)
    assert.equal(await page.getByRole('alert').count(), 0)
    assert.equal(await more.count(), 0)
    await reveal.click()
    await settle(true)
    assert.deepEqual((await calls()).at(-1), {
      binding: next.binding,
      operation: { kind: 'reveal' },
    })
    const directory = {
      ...file,
      kind: 'directory',
      binding: 'sample/folder',
      defaultId: 'no-longer-installed',
      locale: 'en',
    }
    await display(directory)
    await page.getByRole('button', { name: 'Open in 样品编辑器' }).press('Enter')
    assert.deepEqual((await calls()).at(-1), {
      binding: directory.binding,
      operation: { kind: 'application', id: 'editor' },
    })
    await settle(true)
    await display({ ...directory, applications: [] })
    await split.waitFor({ state: 'detached' })
    await display({ ...file, failed: true, applications: [], defaultId: undefined })
    await more.click()
    assert.ok(await menu.getByRole('menuitem', { name: '无法获取应用列表' }).isDisabled())
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
    await display(null)
    await split.waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate(() => globalThis.desktopOpenReview.refreshes), [
      file.binding,
      file.binding,
    ])
    assert.deepEqual(network, [])
    assert.deepEqual(errors, [])
    await page.close()
  }
})
