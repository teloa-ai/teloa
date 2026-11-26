import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startFixtureDatabase } from './database-fixture.mjs'
import { until } from './compose-project.mjs'
import { firefox } from 'playwright'
import { createPlatform } from '../../packages/teloa/platform/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { publicIdentity, controlPath } from '../../packages/teloa/protocol/lib/node/index.js'

function findSharedStream(tabs, active, previous) {
  return until(
    async () => {
      const open = await Promise.all(
        tabs.map((tab) => tab.evaluate(() => globalThis.workbenchStreams())),
      )
      const ids = open.flat()
      const [id] = ids
      if (
        ids.length !== 1 ||
        id === previous ||
        active.size !== 1 ||
        active.values().next().value !== id
      )
        return null
      return { id, tab: tabs[open.findIndex((ids) => ids.includes(id))] }
    },
    Boolean,
    'one browser and server stream for the current subscription',
    15_000,
  )
}

test(
  'six Firefox workbench tabs share SSE, show real provisional events and keep confirmed history after Node disconnects',
  { timeout: 150_000 },
  async (t) => {
    const db = await startFixtureDatabase()
    let ctx, server, browser, journal, node, connected
    const gate = Promise.withResolvers()
    const abort = new AbortController()
    t.after(async () => {
      gate.resolve()
      abort.abort()
      await node?.stop()
      await connected?.catch(() => {})
      await browser?.close()
      ctx?.nodes.closeConnections()
      if (server) {
        const done = once(server, 'close')
        server.close()
        server.closeAllConnections()
        await done
      }
      await ctx?.stop()
      journal?.close()
      await db.stop()
    })
    ctx = await createPlatform({
      connectionString: db.getConnectionUri(),
      nodeSigningKey: generateKeyPairSync('ed25519').privateKey,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const active = new Map(),
      streams = []
    server = createServer((req, res) => {
      if (req.url?.startsWith('/workbench/events?')) {
        active.set(res, new URL(req.url, 'http://localhost').searchParams.get('subscription'))
        streams.push(req.url)
        res.on('close', () => active.delete(res))
      }
      void ctx.http.handle(req, res)
    })
    ctx.http.attachUpgrades(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    browser = await firefox.launch()
    const context = await browser.newContext({ locale: 'zh-CN' })
    // The shared channel must also work on plain intranet HTTP, without secure-context Web Locks.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
      const sources = new Set()
      const NativeSource = globalThis.EventSource
      globalThis.EventSource = class extends NativeSource {
        constructor(...args) {
          super(...args)
          sources.add(this)
        }
        close() {
          sources.delete(this)
          super.close()
        }
      }
      globalThis.workbenchStreams = () =>
        [...sources]
          .filter((source) => source.readyState === NativeSource.OPEN)
          .map((source) => new URL(source.url).searchParams.get('subscription'))
      globalThis.workbenchPresence = 0
      const post = globalThis.BroadcastChannel.prototype.postMessage
      globalThis.BroadcastChannel.prototype.postMessage = function (message) {
        if (this.name.startsWith('teloa-workbench:')) {
          if (message.kind === 'hello' || message.kind === 'presence')
            globalThis.workbenchPresence++
          if (message.kind === 'leaving' && globalThis.dropWorkbenchDeparture) return
        }
        return post.call(this, message)
      }
    })
    const errors = []
    context.on('page', (page) => page.on('pageerror', (err) => errors.push(err.message)))
    const page = await context.newPage()
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page
      .getByLabel('部署初始化码', { exact: false })
      .fill(await ctx.identity.createSetupCode())
    await page.getByLabel('密码', { exact: true }).fill('synthetic browser account')
    await page.getByRole('button', { name: '设置登录密码' }).click()
    const input = page.locator('[data-composer-input]')
    await input.waitFor()
    const first = await findSharedStream([page], active)
    const announcedWhileAway = await page.evaluate(() => {
      globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide', { persisted: true }))
      const prior = globalThis.workbenchPresence
      globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange'))
      return globalThis.workbenchPresence - prior
    })
    assert.equal(announcedWhileAway, 0, 'a suspended page must not announce itself for election')
    await until(
      () => active.size,
      (count) => count === 0,
      'release of the suspended page stream',
    )
    await page.evaluate(() =>
      globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pageshow', { persisted: true })),
    )
    await findSharedStream([page], active, first.id)
    journal = new NodeJournal(':memory:')
    const result = await context.request.post(base + '/api/nodes', {
      data: { nodeKey: publicIdentity(journal.key) },
    })
    assert.equal(result.status(), 200)
    const pairing = await result.json()
    const ready = Promise.withResolvers()
    let calls = 0
    node = new TeloaNode(journal, pairing, async (turn) => {
      calls++
      turn.onText('合成的流式片段')
      await gate.promise
      return '**已确认的合成回复**'
    })
    connected = node.connect(
      base.replace('http:', 'ws:') + controlPath,
      ready.resolve,
      abort.signal,
    )
    void connected.catch(() => {})
    await Promise.race([
      ready.promise,
      connected.then(() => {
        throw new Error('Node disconnected before admission')
      }),
    ])
    const otherConversation = await (
      await context.request.post(base + '/conversations', { data: {} })
    ).json()
    const primary = await (
      await context.request.post(base + '/conversations/assistant', { data: {} })
    ).json()
    const peers = await Promise.all(
      Array.from({ length: 5 }, async (_, index) => {
        const tab = await context.newPage()
        await tab.goto(base + '#conversation=' + (index < 3 ? primary.id : otherConversation.id))
        await tab.locator('[data-conversation-session]').first().waitFor()
        return tab
      }),
    )
    // All peers are present before sampling the resulting single HTTP/1.1 event connection.
    let stable = 0
    for (let i = 0; i < 45 && stable < 6; i++) {
      await delay(200)
      stable = active.size === 1 ? stable + 1 : 0
    }
    assert.equal(stable, 6, 'expected a stable, shared event stream')
    const prompt = '浏览器合成测试 ' + randomUUID().slice(0, 8)
    await input.fill(prompt)
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.locator('[data-streaming]').getByText('合成的流式片段').waitFor({ timeout: 15_000 })
    await peers[0]
      .locator('[data-streaming]')
      .getByText('合成的流式片段')
      .waitFor({ timeout: 12_000 })
    assert.equal(await page.locator('[data-streaming] [data-clock]').count(), 0)
    gate.resolve()
    await Promise.all(
      [page, ...peers.slice(0, 3)].map((tab) =>
        tab.locator('[role=log] strong').getByText('已确认的合成回复').waitFor(),
      ),
    )
    for (const other of peers.slice(3))
      assert.equal(await other.locator('[data-message-id]').count(), 0)
    assert.equal(calls, 1)
    assert.deepEqual(
      await page.locator('[data-message-id] [data-message-body]').allTextContents(),
      [prompt, '已确认的合成回复'],
    )
    if (process.env.TELOA_UI_EVIDENCE)
      await page.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-confirmed-chat.png'),
      })
    const conversation = await page
      .locator('[data-conversation-session]')
      .getAttribute('data-conversation-session')
    const history = await (
      await context.request.get(base + '/conversations/' + conversation + '/messages')
    ).json()
    assert.equal(history.messages.length, 2)
    assert.ok(history.messages[0].executionId)
    assert.equal(history.messages[1].executionId, history.messages[0].executionId)
    // Keep the clipboard inside the test browser; both buttons must copy the confirmed source.
    await page.evaluate(() => {
      globalThis.copyAttempts = []
      globalThis.rejectCopy = true
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (value) => {
            globalThis.copyAttempts.push(value)
            if (globalThis.rejectCopy) throw new Error('Clipboard unavailable')
          },
        },
      })
    })
    const confirmedCopy = (message) =>
      page
        .locator('[data-message-id="' + message.id + '"] [data-clock]')
        .getByRole('button', { name: /^(复制|已复制)$/u })
    const [user, reply] = history.messages
    await confirmedCopy(user).click()
    assert.equal(await confirmedCopy(user).getAttribute('aria-label'), '复制')
    await page.evaluate(() => {
      globalThis.rejectCopy = false
    })
    await confirmedCopy(user).focus()
    await confirmedCopy(user).press('Enter')
    await page
      .locator('[data-message-id="' + user.id + '"]')
      .getByRole('button', { name: '已复制' })
      .waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await confirmedCopy(reply).click()
    await page
      .locator('[data-message-id="' + reply.id + '"]')
      .getByRole('button', { name: '已复制' })
      .waitFor()
    assert.deepEqual(await page.evaluate(() => globalThis.copyAttempts), [
      prompt,
      prompt,
      reply.body,
    ])
    assert.equal(reply.body, '**已确认的合成回复**')
    const row = page.locator('[data-message-id="' + reply.id + '"] [data-clock="end"]')
    assert.match(await row.innerText(), /\d{2}:\d{2}/)
    if (process.env.TELOA_UI_EVIDENCE) {
      await page.mouse.move(0, 0)
      await row.getByRole('button', { name: '复制' }).waitFor()
      await row.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-message-actions-narrow.png'),
      })
      await page.setViewportSize({ width: 1366, height: 900 })
      await row.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-message-actions-desktop.png'),
      })
    }

    abort.abort()
    await connected
    await node.stop()
    await page.reload()
    await page.locator('[role=log] strong').getByText('已确认的合成回复').waitFor()
    const tabs = [page, ...peers]
    const { tab: holder, id: departing } = await findSharedStream(tabs, active)
    // A browser process can disappear before delivering its last channel message.
    await holder.evaluate(() => {
      globalThis.dropWorkbenchDeparture = true
    })
    await holder.close()
    await findSharedStream(
      tabs.filter((tab) => tab !== holder),
      active,
      departing,
    )
    const survivor = [page, ...peers.slice(0, 3)].find((tab) => tab !== holder)
    const former = await context.cookies()
    const response = await context.request.post(base + '/api/session/logout')
    assert.equal(response.status(), 200)
    // Already open tabs must remove private text after the server revokes the shared login.
    await survivor
      .locator('header')
      .getByRole('button', { name: '登录', exact: true })
      .waitFor({ timeout: 12_000 })
    assert.equal(await survivor.getByText('已确认的合成回复').count(), 0)
    assert.ok(former.some((cookie) => cookie.httpOnly))
    assert.deepEqual(errors, [])
    assert.ok(streams.length >= 1)
  },
)
