import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, truncate, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import test from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

function colorSample() {
  const width = 960,
    height = 560
  function chunk(type, data) {
    const result = Buffer.alloc(12 + data.length)
    result.writeUInt32BE(data.length, 0)
    result.write(type, 4, 'ascii')
    data.copy(result, 8)
    result.writeUInt32BE(crc32(result.subarray(4, 8 + data.length)), 8 + data.length)
    return result
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const samples = Buffer.alloc((3 * width + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color =
        (x - 270) ** 2 + (y - 205) ** 2 < 94 ** 2
          ? [246, 186, 113]
          : y > height * 0.38 + x * 0.16
            ? [48, 99, 113]
            : [206, 226, 228]
      const offset = y * (width * 3 + 1) + 1 + 3 * x
      samples[offset] = color[0]
      samples[offset + 1] = color[1]
      samples[offset + 2] = color[2]
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(samples)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

test(
  'file images fit the panel, preserve per-tab zoom, expose SVG source and close on unpairing',
  { timeout: 105000 },
  async (t) => {
    const { ctx, personal, json, base, conversation, turns } = await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const png = colorSample()
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><title>Sample tile</title><rect width="160" height="90" fill="#457887"/></svg>'
    const large = join(personal.directory, 'large.png')
    await Promise.all([
      writeFile(join(personal.directory, 'landscape.png'), png),
      writeFile(join(personal.directory, 'tile.svg'), svg),
      writeFile(join(personal.directory, 'broken.png'), 'Incomplete synthetic bitmap'),
      writeFile(large, png),
    ])
    await truncate(large, 8 * 1024 * 1024 + 1)
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(12000)
    const external = [],
      errors = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== new URL(base).origin)
        external.push(url.origin)
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      const urls = (globalThis.workingImageUrls = { created: [], revoked: [] })
      const create = URL.createObjectURL.bind(URL),
        revoke = URL.revokeObjectURL.bind(URL)
      URL.createObjectURL = function (blob) {
        const url = create(blob)
        if (blob.type.startsWith('image/')) urls.created.push(url)
        return url
      }
      URL.revokeObjectURL = function (url) {
        if (urls.created.includes(url)) urls.revoked.push(url)
        return revoke(url)
      }
    })
    assert.ok(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(base + '/#conversation=' + conversation.id, { waitUntil: 'domcontentloaded' })
    const toggle = page.getByRole('button', { name: '工具侧栏', exact: true })
    const policy = '/api/background-control'
    const changeBackground = async (action) => {
      const { version } = await json('GET', policy)
      await json('POST', policy, {
        action,
        requestId: randomUUID(),
        expectedVersion: version,
        reason: '',
      })
    }
    await toggle.waitFor()
    await page.locator('[data-conversation-session="' + conversation.id + '"]').waitFor()
    const title = page.locator('header').getByRole('heading', { name: 'Teloa', exact: true })
    const directory = page.getByRole('button', { name: '会话目录', exact: true })
    await title.waitFor()
    for (const width of [320, 390, 1366]) {
      await page.setViewportSize({ width, height: 900 })
      const [left, heading, right] = await Promise.all(
        [directory, title, toggle].map((control) => control.boundingBox()),
      )
      assert.ok(left.x + left.width <= heading.x && heading.x + heading.width <= right.x + 1)
      assert.ok(Math.abs(left.y + left.height / 2 - right.y - right.height / 2) <= 1)
      const inset = await toggle.evaluate((button) =>
        parseFloat(globalThis.getComputedStyle(button.closest('header')).paddingRight),
      )
      assert.ok(Math.abs(width - right.x - right.width - inset) <= 1)
    }
    const pressed = await pressMouseOn(page, toggle)
    try {
      await changeBackground('pause')
      await page.getByText('后台工作已暂停', { exact: true }).waitFor()
      assert.equal((await toggle.boundingBox()).x, pressed.x)
      // Widen the window while the mouse is held so the anchored toggle moves away from the press.
      await page.setViewportSize({ width: 1480, height: 900 })
      await page.waitForFunction(({ clientX, clientY }) => {
        const document = globalThis.document
        const button = document.querySelector('[data-environment-panel-toggle]')
        const underPointer = document.elementFromPoint(clientX, clientY)
        return !!button && !!underPointer && !button.contains(underPointer)
      }, pressed)
    } finally {
      await page.mouse.up()
    }
    const panel = page.getByRole('complementary', { name: '工具侧栏' })
    await panel.waitFor()
    await page.setViewportSize({ width: 1366, height: 900 })
    await changeBackground('resume')
    await page
      .getByRole('button', { name: '恢复后台工作', exact: true })
      .waitFor({ state: 'hidden' })
    await pressMouseOn(page, toggle)
    await page.mouse.move(1, 1)
    await page.mouse.up()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    await toggle.press('Enter')
    await panel.waitFor({ state: 'hidden' })
    await toggle.press('Space')
    await panel.waitFor()
    await panel.getByRole('button', { name: '工作区文件', exact: true }).click()
    async function open(name) {
      await panel.getByRole('tab', { name: '文件', exact: true }).click()
      await panel.getByRole('button', { name, exact: true }).click()
    }
    const frame = panel.locator('[data-document-zoom-frame]')
    const image = (name) => panel.getByRole('img', { name: '图片预览：' + name, exact: true })
    const photo = image('landscape.png')
    await open('landscape.png')
    await photo.waitFor()
    assert.deepEqual(
      await photo.evaluate((img) => [img.naturalWidth, img.naturalHeight]),
      [960, 560],
    )
    assert.equal(await frame.getAttribute('data-document-zoom-mode'), 'fit-width')
    async function fits() {
      await page.waitForFunction(() => {
        const frame = globalThis.document.querySelector('[data-document-zoom-scrollport]')
        const image = frame?.querySelector('img')
        if (!image?.naturalWidth) return false
        const b = image.getBoundingClientRect(),
          w = frame.clientWidth
        return (
          Math.abs(b.width - Math.min(960, w - 24)) < 2 &&
          Math.abs(b.width / b.height - 960 / 560) < 0.02
        )
      })
    }
    await fits()
    if (process.env.TELOA_UI_EVIDENCE) {
      const directory = process.env.TELOA_UI_EVIDENCE
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, 'sample.png'), png)
      for (const [view, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await fits()
        await page.mouse.move(0, 0)
        const picker = frame.getByRole('button', { name: '选择缩放比例' })
        await picker.focus()
        await page.keyboard.press('Tab')
        await page.keyboard.press('Shift+Tab')
        assert.ok(await picker.evaluate((element) => element.matches(':focus-visible')))
        await frame.screenshot({ path: join(directory, 'current-file-image-' + view + '.png') })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
      await fits()
    }
    const choice = frame.getByRole('button', { name: '选择缩放比例' })
    await choice.focus()
    await choice.click()
    await page.getByRole('menuitem', { name: '150%', exact: true }).click()
    await page.waitForFunction(
      () =>
        Math.abs(
          globalThis.document.querySelector('[data-image-preview] img').getBoundingClientRect()
            .width - 1440,
        ) < 2,
    )
    const scrollport = frame.locator('[data-document-zoom-scrollport]')
    await scrollport.evaluate((element) => {
      element.scrollTop = 64
    })
    await page.waitForFunction(
      () => globalThis.document.querySelector('[data-document-zoom-scrollport]').scrollTop === 64,
    )
    await open('tile.svg')
    const tile = image('tile.svg')
    await tile.waitFor()
    assert.equal(Math.round((await tile.boundingBox()).width), 160)
    assert.equal(await frame.getAttribute('data-document-zoom-mode'), 'fit-width')
    await panel.locator('[data-document-viewer-menu]').click()
    await page.getByRole('menuitem', { name: '纯文本', exact: true }).click()
    assert.equal(await panel.locator('[data-file-plain]').textContent(), svg)
    assert.equal(await tile.count(), 0)
    await panel.getByRole('tab', { name: 'landscape.png', exact: true }).click()
    await photo.waitFor()
    assert.equal(await frame.getAttribute('data-document-zoom-mode'), 'fixed')
    assert.equal(await choice.textContent(), '150%')
    await page.waitForFunction(
      () => globalThis.document.querySelector('[data-document-zoom-scrollport]').scrollTop === 64,
    )
    await open('broken.png')
    await panel.getByRole('alert').filter({ hasText: '无法显示这张图片' }).waitFor()
    await writeFile(join(personal.directory, 'broken.png'), png)
    await panel.getByRole('button', { name: '重新读取', exact: true }).click()
    await image('broken.png').waitFor()
    const before = await page.evaluate(() => globalThis.workingImageUrls.created.length)
    await open('large.png')
    await panel.getByText('图片预览需要完整文件内容', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => globalThis.workingImageUrls.created.length), before)
    await panel.getByRole('tab', { name: 'landscape.png', exact: true }).click()
    await photo.waitFor()
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    await panel
      .getByRole('tabpanel', { name: 'landscape.png', exact: true })
      .getByRole('status')
      .filter({ hasText: /^已解除配对$/ })
      .waitFor()
    assert.equal(await photo.count(), 0)
    await page.waitForFunction(() =>
      globalThis.workingImageUrls.created.every((url) =>
        globalThis.workingImageUrls.revoked.includes(url),
      ),
    )
    assert.deepEqual(errors, [])
    assert.deepEqual(external, [])
    assert.equal(turns.length, 0)
  },
)
