import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { until } from './compose-project.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'Firefox keeps the selected file in its original draft and restores one accepted message after its receipt is lost',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    let runs = 0
    const employee = await f.staff('处理附件的员工', {
      driver: async (turn) => {
        runs++
        assert.equal(await readFile(turn.sharedFiles[0].path, 'utf8'), 'Synthetic local note.')
        return '已核对该附件。'
      },
    })
    const chat = (await f.open(employee)).id,
      other = (await f.json('POST', '/conversations')).id
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const open = async (id) => {
      await page.goto(f.base + '/#conversation=' + id)
      await page.locator('[data-conversation-session="' + id + '"]').waitFor()
    }
    const inputs = []
    page.on('request', (req) => {
      if (req.url().includes('/attachment-uploads')) inputs.push(req.url())
    })
    await open(chat)
    const remove = page.getByRole('button', { name: '移除文件 说明.txt' })
    const editor = page.locator('[data-composer-input][contenteditable=true]')
    const file = {
      name: '说明.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Synthetic local note.'),
    }
    await editor.fill('查看我选的文件。')
    await page
      .locator('input[data-conversation-file-picker]')
      .setInputFiles(file, { timeout: 5000 })
    await remove.waitFor()
    await open(other)
    assert.equal(await remove.count(), 0)
    await open(chat)
    await remove.waitFor()
    await page.reload()
    await remove.waitFor()
    assert.equal(await editor.innerText(), '查看我选的文件。')
    assert.equal(inputs.length, 0)
    assert.deepEqual((await f.json('GET', '/conversations/' + chat + '/messages')).messages, [])
    const url = '**/conversations/' + chat + '/messages'
    const committed = Promise.withResolvers()
    await page.route(url, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const result = await route.fetch()
      committed.resolve(result.status())
      await route.abort('failed')
    })
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    assert.equal(await committed.promise, 200)
    await page.unroute(url)
    await page.reload()
    await page.getByText('已核对该附件。', { exact: true }).waitFor()
    await page.locator('[data-message-id] a[download="说明.txt"]').waitFor()
    await remove.waitFor({ state: 'detached' })
    assert.equal((await editor.innerText()).trim(), '')
    assert.equal(await page.locator('[data-message-id]').count(), 2)
    assert.equal(runs, 1)
    await employee.stop()
    await page.reload()
    const stored = page.locator('[data-message-id] a[download="说明.txt"]')
    await stored.waitFor()
    const download = await page.request.get(new URL(await stored.getAttribute('href'), f.base).href)
    assert.equal((await download.body()).toString(), 'Synthetic local note.')
    await open(other)
    assert.equal(await stored.count(), 0)
    const png = Buffer.from(
      await page.evaluate(() => {
        const canvas = globalThis.document.createElement('canvas')
        canvas.width = 960
        canvas.height = 120
        return canvas.toDataURL('image/png').split(',')[1]
      }),
      'base64',
    )
    const image = { name: '样图.png', mimeType: 'image/png', buffer: png }
    await page.locator('input[data-conversation-file-picker]').setInputFiles(image)
    await page.getByRole('button', { name: '移除图片 样图.png' }).waitFor()
    const thumbnail = page.getByRole('button', { name: '样图.png', exact: true })
    const down = await pressMouseOn(page, thumbnail)
    await page.setViewportSize({ width: 1366, height: 844 })
    await until(
      () => thumbnail.boundingBox(),
      (bounds) => bounds && Math.abs(bounds.x - down.left) > 10,
      'thumbnail moved while its original mouse press was held',
    )
    await page.mouse.up()
    await page.getByRole('dialog', { name: '原图预览' }).waitFor()
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    const delivered = page.locator('[data-message-attachments]')
    const sentImage = delivered.getByRole('img', { name: '样图.png', exact: true })
    await sentImage.waitFor()
    const geometry = () =>
      sentImage.evaluate(async (img) => {
        await img.decode()
        const rect = img.closest('button').getBoundingClientRect()
        return [
          img.naturalWidth,
          img.naturalHeight,
          rect.width,
          rect.height,
          globalThis.getComputedStyle(img).objectPosition,
        ]
      })
    const expectedGeometry = [960, 120, 240, 60, '0% 50%']
    assert.deepEqual(await geometry(), expectedGeometry)
    await page.reload()
    await sentImage.waitFor()
    assert.deepEqual(await geometry(), expectedGeometry)
    assert.equal(
      (await f.json('GET', '/conversations/' + other + '/messages')).messages[0].body,
      '',
    )
    assert.equal(
      (
        await page.request.get(
          new URL(
            await delivered.getByRole('link', { name: '样图.png' }).getAttribute('href'),
            f.base,
          ).href,
        )
      ).status(),
      200,
    )
    await delivered.getByRole('img', { name: '样图.png', exact: true }).click()
    await page.getByRole('dialog', { name: '原图预览' }).waitFor()
    await page.keyboard.press('Escape')

    await page.getByText('private assistant response', { exact: true }).waitFor()
    const messages = '/conversations/' + other + '/messages'
    const originalCount = (await f.json('GET', messages)).messages.length
    const send = page.getByRole('button', { name: '发送消息', exact: true })
    const interrupted = Promise.withResolvers()
    let attempts = 0
    await page.route('**' + messages, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      if (++attempts === 1) {
        await route.abort('failed')
        interrupted.resolve()
      } else await route.continue()
    })
    await editor.fill('上次带文件的草稿')
    await page.locator('input[data-conversation-file-picker]').setInputFiles(file)
    await remove.waitFor()
    await send.click()
    await interrupted.promise
    await editor.waitFor()
    await remove.click()
    await remove.waitFor({ state: 'detached' })
    await editor.fill('保留修改的草稿')
    await send.click()
    const review = page.locator('[data-attachment-review]')
    await review.getByText('说明.txt', { exact: true }).waitFor()
    await review.getByRole('button', { name: '保留当前草稿' }).click()
    await review.waitFor({ state: 'detached' })
    assert.equal(await editor.innerText(), '保留修改的草稿')
    assert.equal(attempts, 1)
    assert.equal((await f.json('GET', messages)).messages.length, originalCount)
    await send.click()
    await page.locator('[data-message-id]').getByText('保留修改的草稿', { exact: true }).waitFor()
    const final = (await f.json('GET', messages)).messages
    assert.equal(attempts, 2)
    assert.equal(final.filter((m) => m.body === '保留修改的草稿').length, 1)
    assert.equal(final.find((m) => m.body === '保留修改的草稿').attachments, undefined)
    assert.equal(
      final.some((m) => m.body === '上次带文件的草稿'),
      false,
    )
  },
)
