import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'

test(
  'a group quotation goes only to the selected private assistant and only an explicitly returned slice reaches members',
  { timeout: 100000 },
  async (t) => {
    const asked = []
    const f = await pairedEnvironments(t, undefined, async (turn, name) => {
      asked.push({ name, input: JSON.parse(turn.text) })
      assert.equal(turn.materials, undefined)
      assert.equal(turn.workspace, undefined)
      assert.equal(turn.nativeSessionId, undefined)
      return 'Share this conclusion. This sentence stays private.'
    })
    const { ctx, api, json, base } = f
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const first = await recordTeam(json, '群内第一团队'),
      second = await recordTeam(json, '群内第二团队')
    const mkGroup = () =>
      json('POST', '/api/groups', {
        requestId: randomUUID(),
        name: '协作群',
        employeeIds: [first.employees[0].id, second.employees[0].id],
      })
    const group = await mkGroup(),
      other = await mkGroup(),
      root = '/api/groups/' + group.id,
      path = root + '/side-chats'
    const post = (body) =>
      json('POST', root + '/messages', { requestId: randomUUID(), body, attachments: [] })
    const selected = await post('selected excerpt beside unshared text')
    await post('separate unrelated group message')
    await json('POST', f.root + '/context', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'environment', environmentId: f.container.id },
    })
    const source = { kind: 'message', messageId: selected.id }
    assert.equal(
      (
        await api('POST', '/api/groups/' + other.id + '/side-chats', {
          requestId: randomUUID(),
          source,
          quote: 'selected excerpt',
        })
      ).status,
      409,
    )
    assert.equal(
      (
        await api('POST', path, {
          requestId: randomUUID(),
          source: {
            kind: 'file',
            environmentId: f.personal.id,
            path: '/notes',
            offset: 0,
            version: '1'.repeat(64),
          },
          quote: 'x',
        })
      ).status,
      422,
    )
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } })
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await openWorkbenchPage(page, base + '/#groups?group=' + group.id, 'signed-in')
    const side = page.locator('[data-private-side-chat]')
    const button = (loc, name) => loc.getByRole('button', { name, exact: true })
    async function select(text) {
      await side.getByLabel('选中要使用的原文').evaluate((field, value) => {
        const start = field.value.indexOf(value)
        if (start < 0) throw Error('excerpt not present')
        field.focus()
        field.setSelectionRange(start, start + value.length)
        field.dispatchEvent(new Event('select', { bubbles: true }))
      }, text)
    }
    await button(page.locator('[data-group-message="' + selected.id + '"]'), '问一下').click()
    await select('selected excerpt')
    await button(side, '问一下').click()
    await side.getByRole('blockquote').getByText('selected excerpt', { exact: true }).waitFor()
    await side.getByRole('textbox', { name: '就选中的内容提问' }).fill('Explain that excerpt')
    await side.getByRole('textbox', { name: '就选中的内容提问' }).press('Enter')
    await side
      .getByText('Share this conclusion. This sentence stays private.', { exact: true })
      .waitFor()
    assert.deepEqual(asked, [
      {
        name: 'container',
        input: { excerpt: 'selected excerpt', history: [], question: 'Explain that excerpt' },
      },
    ])
    const [room] = (await json('GET', path)).chats
    assert.equal(room.environmentId, f.container.id)
    assert.equal(
      (await api('GET', path + '/' + room.id + '?asEmployee=' + second.employees[0].id)).status,
      403,
    )
    assert.equal((await api('GET', f.root + '/side-chats/' + room.id)).status, 404)
    assert.equal(
      (await api('GET', '/api/groups/' + other.id + '/side-chats/' + room.id)).status,
      404,
    )
    const history = async () =>
      (await json('GET', root + '/messages?asEmployee=' + second.employees[0].id)).messages.map(
        (m) => m.body,
      )
    assert.equal((await history()).length, 2)
    await side.press('Escape')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await button(page, '侧聊记录').click()
    await side.getByRole('button', { name: 'selected excerpt' }).click()
    await side
      .getByText('Share this conclusion. This sentence stays private.', { exact: true })
      .waitFor()
    const reply = side
      .locator('[data-side-source=return]')
      .filter({ hasText: 'This sentence stays private.' })
    await button(reply, '带回群聊').click()
    await select('Share this conclusion.')
    let attempts = 0
    await page.route('**/side-chats/*/return', async (route) => {
      if (attempts++) return route.continue()
      assert.equal((await route.fetch()).status(), 200)
      await route.abort()
    })
    await button(side, '带回群聊').click()
    await side.getByRole('alert').waitFor()
    await button(side, '带回群聊').click()
    await side.getByText('所选内容已发到原群。').waitFor()
    assert.deepEqual(await history(), [
      'selected excerpt beside unshared text',
      'separate unrelated group message',
      'Share this conclusion.',
    ])
    assert.equal((await json('GET', f.root + '/messages')).messages.length, 0)
  },
)
