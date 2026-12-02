import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { until } from './compose-project.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'

test(
  'a private mention sends nothing to the employee until the owner confirms the exact passage and attachment',
  { timeout: 100000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const runs = []
    const staff = await f.staff('选段复核组', {
      driver: async (turn) => {
        runs.push({
          text: turn.text,
          files: await Promise.all(
            turn.sharedFiles.map(async (file) => ({
              title: file.title,
              body: await readFile(file.path, 'utf8'),
            })),
          ),
        })
        return '只核对了本人选中的内容。'
      },
    })
    const { id: privateChat } = await f.json('POST', '/conversations/assistant', {})
    const root = '/conversations/' + privateChat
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
    await page.goto(f.base + '/#conversation=' + privateChat)
    const editor = page.locator('[data-composer-input][contenteditable=true]')
    const passage = '可交付的合成选段'
    await editor.fill('本人的私人补充。' + passage + ' @')
    const employeeOption = page.getByRole('option', {
      name: staff.employee.name + ' · 选段复核组',
      exact: true,
    })
    await employeeOption.click()
    assert.match(await editor.innerText(), /@/)
    await page.locator('input[data-conversation-file-picker]').setInputFiles([
      {
        name: '选中.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Selected synthetic bytes.'),
      },
      { name: '不发送.txt', mimeType: 'text/plain', buffer: Buffer.from('Other private bytes.') },
    ])
    await page.getByRole('button', { name: '移除文件 选中.txt' }).waitFor()
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    const original = await until(
      () => f.json('GET', root + '/messages'),
      (r) => r.messages.length === 2 && r.messages[0].attachments?.length === 2,
      'private assistant has its own files',
    )
    const [source] = original.messages
    assert.ok(source.body.includes('@' + staff.employee.name))
    assert.equal(runs.length, 0)
    const path = root + '/employee-forwards'
    const start = source.body.indexOf(passage)
    const base = {
      requestId: randomUUID(),
      teamId: staff.team.id,
      employeeId: staff.employee.id,
      parts: [
        {
          messageId: source.id,
          digest: sha256(source.body),
          start,
          end: start + passage.length,
          files: [randomUUID()],
        },
      ],
    }
    assert.equal((await f.api('POST', path, base)).status, 409)
    assert.equal((await f.api('POST', path + '?asEmployee=' + staff.employee.id, base)).status, 403)
    const row = page.locator('[data-message-id="' + source.id + '"]')
    await row.hover()
    await row.getByRole('button', { name: '交给员工', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '交给员工', exact: true })
    await dialog.getByLabel('接收员工').selectOption(staff.employee.id)
    await dialog.getByRole('textbox').evaluate(
      (editor, span) => {
        editor.focus()
        editor.setSelectionRange(span[0], span[1])
        editor.dispatchEvent(new Event('select', { bubbles: true }))
      },
      [start, start + passage.length],
    )
    await dialog.getByRole('button', { name: '使用全文', exact: true }).waitFor()
    await dialog.getByRole('checkbox', { name: '选中.txt', exact: true }).check()
    assert.equal(runs.length, 0)
    let posts = 0,
      matched,
      sent
    await page.route('**' + path, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      posts++
      sent = route.request().postDataJSON()
      const result = await route.fetch()
      assert.ok(result.ok(), await result.text())
      matched = await result.json()
      return route.fulfill({ status: 503, json: { error: 'lost_response' } })
    })
    await dialog.getByRole('button', { name: '确认发送给员工' }).click()
    await dialog.getByRole('alert').waitFor()
    await dialog.getByRole('button', { name: '核对未完成请求', exact: true }).click()
    await dialog.getByRole('link', { name: '查看收到内容的员工对话' }).click()
    await page.waitForURL((url) => url.hash.includes(matched.conversationId))
    assert.equal(posts, 1)
    assert.deepEqual(await f.json('POST', path, sent), matched)
    const received = await until(
      () => f.json('GET', '/conversations/' + matched.conversationId + '/messages'),
      (r) => r.messages.length === 2,
      'the scoped employee response',
    )
    assert.equal(received.messages[0].body, passage)
    assert.equal(received.messages[0].attachments.length, 1)
    assert.notEqual(
      received.messages[0].attachments[0].id,
      source.attachments.find((file) => file.name === '选中.txt').id,
    )
    assert.equal(runs.length, 1)
    assert.deepEqual(runs[0].files, [{ title: '选中.txt', body: 'Selected synthetic bytes.' }])
    assert.doesNotMatch(runs[0].text, /本人的私人补充|不发送|private assistant response/)
    assert.equal((await f.json('GET', root + '/messages')).messages[0].attachments.length, 2)
  },
)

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
