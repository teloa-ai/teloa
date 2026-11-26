import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'

test(
  'Firefox selects a message and a file, reopens private history and safely retries a lost return receipt',
  { timeout: 95000 },
  async (t) => {
    const questions = []
    const { ctx, base, json, root, personal, conversation } = await pairedEnvironments(
      t,
      undefined,
      async (turn) => {
        questions.push(JSON.parse(turn.text))
        return 'Only this conclusion. Keep the remaining answer private.'
      },
    )
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const main = await json('POST', root + '/messages', {
      requestId: randomUUID(),
      text: 'Unrelated material. Selected quotation. Another private paragraph.',
    })
    await writeFile(
      join(personal.directory, 'notes.txt'),
      'private line\r\n只选这一段🙂\r\nmore private text',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 850 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(10000)
    const login = await page.request.post(base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.equal(login.status(), 200)
    await page.goto(base + '/#conversation=' + conversation.id)
    const dialog = page.getByRole('dialog', { name: '私人侧聊' }),
      button = (root, name) => root.getByRole('button', { name, exact: true })
    async function pick(region, text) {
      await button(region, '问一下').focus()
      await button(region, '问一下').press('Enter')
      await select(text)
      await button(dialog, '问一下').click()
      await dialog.getByRole('blockquote').getByText(text, { exact: true }).waitFor()
    }
    async function select(text) {
      await dialog.getByLabel('选中要使用的原文').evaluate((field, selected) => {
        const start = field.value.indexOf(selected)
        if (start < 0) throw Error('missing source excerpt')
        field.focus()
        field.setSelectionRange(start, start + selected.length)
        field.dispatchEvent(new Event('select', { bubbles: true }))
      }, text)
    }
    const original = page
      .locator('[data-side-source=message]')
      .filter({ has: page.locator('[data-message-id="' + main.inputMessageId + '"]') })
    await pick(original, 'Selected quotation.')
    await dialog.getByRole('textbox', { name: '就选中的内容提问' }).fill('Explain only this quote.')
    await button(dialog, '发送问题').click()
    await dialog
      .getByText('Only this conclusion. Keep the remaining answer private.', { exact: true })
      .waitFor()
    await button(dialog, '关闭').click()
    await page.reload()
    await button(page, '找回侧聊').first().click()
    await button(dialog, 'Selected quotation.').click()
    const answer = dialog.locator('[data-role=assistant]')
    await answer.getByText(/Only this conclusion/).waitFor()
    const share = async () => {
      await button(answer, '带回主聊').focus()
      await button(answer, '带回主聊').press('Enter')
      await select('Only this conclusion.')
      await button(dialog, '带回主聊').click()
    }
    const submissions = []
    const durable = Promise.withResolvers()
    await page.route('**/side-chats/*/return', async (route) => {
      const request = route.request()
      submissions.push(request.postDataJSON())
      if (submissions.length > 1) return route.continue()
      try {
        // Forward this browser request once on a fresh connection, then lose only the reply.
        const headers = await request.allHeaders()
        const result = await new Promise((resolve, reject) => {
          const forwarded = httpRequest(
            request.url(),
            { method: 'POST', headers, agent: false },
            (response) => {
              response.on('error', reject)
              response.on('end', () => resolve(response.statusCode))
              response.resume()
            },
          )
          forwarded.on('error', reject)
          forwarded.end(request.postDataBuffer())
        })
        await route.abort('failed')
        durable.resolve(result)
      } catch (error) {
        durable.reject(error)
      }
    })
    const [, status] = await Promise.all([share(), durable.promise])
    assert.equal(status, 200)
    await dialog.getByRole('alert').waitFor()
    await button(dialog, '带回主聊').click()
    await dialog.getByText('选段已带回主聊。').waitFor()
    assert.equal(submissions.length, 2)
    assert.deepEqual(submissions[1], submissions[0])
    const messages = (await json('GET', root + '/messages')).messages
    assert.equal(messages.filter((m) => m.body === 'Only this conclusion.').length, 1)
    assert.ok(!messages.some((m) => m.body.includes('remaining answer')))
    await button(dialog, '关闭').click()
    await button(page, '文件浏览器').click()
    const files = page.getByRole('complementary', { name: '文件浏览器' })
    await button(files, 'notes.txt').click()
    await pick(files.locator('[data-side-source=file]'), '只选这一段🙂')
    const sides = await json('GET', root + '/side-chats')
    assert.equal(sides.chats[0].source.offset, Buffer.byteLength('private line\r\n'))
    assert.deepEqual(questions, [
      { excerpt: 'Selected quotation.', history: [], question: 'Explain only this quote.' },
    ])
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    await dialog.getByRole('alert').waitFor()
    assert.equal(await dialog.getByText('只选这一段🙂', { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
  },
)
