import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'returning to a conversation restores its editable draft immediately and undo cannot restore a different conversation',
  { timeout: 85000 },
  async (t) => {
    const f = await protocolFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const first = await f.json('POST', '/conversations/assistant', {})
    const second = await f.json('POST', '/conversations', {})
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const input = page.locator('[data-composer-input][contenteditable="true"]')
    async function open(id) {
      await page.goto(f.base + '/#conversation=' + id)
      await page.locator('[data-conversation-session="' + id + '"]').waitFor()
      await input.waitFor()
    }
    await open(first.id)
    await input.fill('First draft')
    await input.press('End')
    await input.press('Space')
    await input.pressSequentially('revised')
    await open(second.id)
    assert.equal(await input.innerText(), '')
    await input.press('ControlOrMeta+z')
    assert.equal(
      await input.innerText(),
      '',
      'undo in a new conversation must have an empty history',
    )
    await input.fill('Separate conversation draft')
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '关闭设置', exact: true }).click()
    await open(second.id)
    assert.equal(await input.innerText(), 'Separate conversation draft')
    await open(first.id)
    assert.equal(await input.innerText(), 'First draft revised')
    await input.fill('Revised, still private')
    await page.reload()
    await page.locator('[data-conversation-session="' + first.id + '"]').waitFor()
    assert.equal(await input.innerText(), 'Revised, still private')
    const history = Promise.withResolvers(),
      requested = Promise.withResolvers()
    await page.route('**/conversations/' + second.id + '/messages*', async (route) => {
      requested.resolve()
      await history.promise
      await route.continue().catch(() => {})
    })
    try {
      await page.goto(f.base + '/#conversation=' + second.id)
      await requested.promise
      await page.locator('[data-conversation-session="' + second.id + '"]').waitFor()
      const draft = page.locator('[data-composer-input]')
      assert.ok(
        await draft.isVisible(),
        'the previously written draft is visible while the conversation history is loading',
      )
      assert.equal(await draft.innerText(), 'Separate conversation draft')
    } finally {
      history.resolve()
    }
    // A voice note or a quick chat can append plain text to a stored draft while the editor is closed.
    const multiline = 'First line\nSecond line\n\nFourth line'
    const key = await page.evaluate(
      ({ id, text }) => {
        const name = Object.keys(sessionStorage).find(
          (k) => k.startsWith('teloa:draft:') && k.endsWith(':full:' + id),
        )
        if (!name) throw Error('missing stored draft')
        sessionStorage.setItem(name, text)
        return name
      },
      { id: second.id, text: multiline },
    )
    await page.reload()
    await page.locator('[data-conversation-session="' + second.id + '"]').waitFor()
    await input.waitFor()
    assert.equal(await input.innerText(), multiline)
    assert.equal(await page.evaluate((k) => sessionStorage.getItem(k), key), multiline)
    assert.deepEqual((await f.json('GET', '/conversations/' + first.id + '/messages')).messages, [])
    assert.deepEqual(
      (await f.json('GET', '/conversations/' + second.id + '/messages')).messages,
      [],
    )
  },
)

test('a missing text receipt keeps the retryable draft and a later receipt preserves a different unsent edit', async (t) => {
  const f = await protocolFixture(t)
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const id = (await f.json('POST', '/conversations/assistant')).id
  const path = '/conversations/' + id
  const browser = await firefox.launch()
  let local, connected
  f.closePeers(async () => {
    await browser.close()
    await local?.stop()
    await connected
  })
  const page = await browser.newPage({ locale: 'zh-CN' })
  assert.ok(
    (
      await page.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  const sent = []
  page.on('request', (request) => {
    if (request.url() === f.base + path + '/messages' && request.method() === 'POST')
      sent.push(request.postDataJSON().requestId)
  })
  await page.goto(f.base + '/#conversation=' + id)
  const editor = page.locator('[data-composer-input][contenteditable=true]')
  const send = page.getByRole('button', { name: '发送消息', exact: true })
  await editor.fill('等设备上线后发送')
  const offline = page.waitForResponse(
    (response) =>
      response.url() === f.base + path + '/messages' && response.request().method() === 'POST',
  )
  await send.click()
  const refused = await offline
  assert.equal(refused.status(), 503)
  assert.equal((await refused.json()).error, 'node_offline')
  await page.getByRole('alert').getByText('执行环境离线。', { exact: true }).waitFor()
  assert.equal(sent.length, 1)
  const receiptUrl = f.base + path + '/message-requests/' + sent[0]
  const absent = page.waitForResponse(receiptUrl)
  await page.reload({ waitUntil: 'domcontentloaded' })
  assert.equal((await absent).status(), 404)
  assert.equal(await editor.innerText(), '等设备上线后发送')
  assert.deepEqual((await f.json('GET', path + '/messages')).messages, [])
  const turns = []
  local = new TeloaNode(f.journal, f.pairing, async (turn) => {
    turns.push(turn.text)
    return '该消息已处理'
  })
  connected = local.connect(f.endpoint)
  await until(
    () => Promise.resolve(f.ctx.nodes.online(f.pairing.binding.nodeId)),
    Boolean,
    'assistant online',
  )
  const lost = f.dropNextResponse('POST', path + '/messages')
  await send.click()
  assert.equal(await lost, 200)
  await page.locator('[data-message-id]').getByText('该消息已处理', { exact: true }).waitFor()
  await editor.fill('这一条尚未发送')
  const accepted = page.waitForResponse(receiptUrl)
  await page.reload()
  assert.equal((await accepted).status(), 200)
  await page.waitForFunction(
    (id) =>
      !Object.keys(sessionStorage).some(
        (k) => k.startsWith('teloa:pending:') && k.endsWith(':' + id),
      ),
    id,
  )
  assert.equal(await editor.innerText(), '这一条尚未发送')
  assert.deepEqual(sent, [sent[0], sent[0]])
  assert.deepEqual(turns, ['等设备上线后发送'])
  assert.deepEqual(
    (await f.json('GET', path + '/messages')).messages.map((m) => m.body),
    ['等设备上线后发送', '该消息已处理'],
  )
})
