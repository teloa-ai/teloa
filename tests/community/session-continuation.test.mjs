import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setImmediate as next } from 'node:timers/promises'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { createSessionContinuation } from '../../packages/teloa/workbench/src/client/conversation/continuation/session-continuation.ts'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

function scope() {
  const facts = {
    identity: {},
    current: true,
    ready: true,
    running: false,
    pending: false,
    blocked: false,
  }
  const status = { sessionId: 'original', available: true, prefixSha256: 'a'.repeat(64) }
  const calls = []
  let changed
  const source = {
    inspect: async () => ({ ...status }),
    resume: async () => ({ sessionId: 'original', accepted: true }),
  }
  const port = createSessionContinuation({
    sessionId: 'original',
    facts: () => facts,
    inspect: () => source.inspect(),
    resume: (digest) => {
      calls.push(digest)
      return source.resume()
    },
    subscribe: (listener) => {
      changed = listener
      return () => {
        changed = undefined
      }
    },
  })
  return { port, facts, status, source, calls, notify: () => changed?.() }
}

test('only a verified prefix from the still-selected conversation can be continued', async () => {
  const f = scope()
  const oldRead = Promise.withResolvers()
  f.source.inspect = () => oldRead.promise
  const off = f.port.subscribe(() => {})
  try {
    await next()
    f.facts.identity = {}
    f.facts.current = false
    f.notify()
    oldRead.resolve({ ...f.status })
    await next()
    assert.equal(f.port.getSnapshot().available, false)
    f.source.inspect = async () => ({ ...f.status })
    f.facts.current = true
    for (const flag of ['running', 'pending', 'blocked']) {
      f.facts[flag] = true
      f.notify()
      await next()
      await assert.rejects(f.port.continue())
      f.facts[flag] = false
    }
    f.status.prefixSha256 = 'invalid'
    f.notify()
    await next()
    assert.equal(f.port.getSnapshot().available, false)
    f.status.prefixSha256 = 'b'.repeat(64)
    f.notify()
    await next()
    assert.equal(f.port.getSnapshot().available, true)
    // Switching owner before the queued notification must invalidate the previous ticket.
    f.facts.identity = {}
    await assert.rejects(f.port.continue())
    assert.deepEqual(f.calls, [])
  } finally {
    off()
  }
})

test('an unknown continuation reply keeps the original prefix for an explicit retry', async () => {
  const f = scope()
  const off = f.port.subscribe(() => {})
  try {
    await next()
    const first = Promise.withResolvers()
    f.source.resume = () => first.promise
    const original = f.status.prefixSha256
    const requested = f.port.continue()
    await assert.rejects(f.port.continue())
    f.status.prefixSha256 = 'b'.repeat(64)
    first.resolve({ sessionId: 'another', accepted: true })
    await assert.rejects(requested)
    await next()
    assert.equal(f.port.getSnapshot().error, true)
    assert.deepEqual(f.calls, [original])
    f.source.resume = async () => {
      f.status.available = false
      return { sessionId: 'original', accepted: true }
    }
    await f.port.continue()
    await next()
    assert.deepEqual(f.calls, [original, original])
    assert.equal(f.port.getSnapshot().available, false)
    await assert.rejects(f.port.continue())
  } finally {
    off()
  }
})

test('a late reply from a previous session binding cannot clear the newly checked prefix', async () => {
  const f = scope()
  const off = f.port.subscribe(() => {})
  try {
    await next()
    const old = Promise.withResolvers()
    f.source.resume = () => old.promise
    const requested = f.port.continue()
    f.facts.identity = {}
    f.status.prefixSha256 = 'c'.repeat(64)
    f.notify()
    await next()
    old.resolve({ sessionId: f.status.sessionId, accepted: true })
    await requested
    assert.deepEqual(f.port.getSnapshot(), { available: true, busy: false, error: false })
    f.source.resume = async () => ({ sessionId: f.status.sessionId, accepted: true })
    await f.port.continue()
    assert.deepEqual(f.calls, ['a'.repeat(64), 'c'.repeat(64)])
  } finally {
    off()
  }
})

test('the migrated continuation control preserves the draft through reconnect, review and retry', async (t) => {
  const fixture = await buildBrowserFixture(
    'tests/community/optional-settings/continuation-fixture.tsx',
    'ContinuationFixture',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  for (const width of [1366, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'zh-CN' })
    const network = []
    page.on('request', (r) => network.push(r.url()))
    page.on('websocket', (ws) => network.push(ws.url()))
    await page.setContent('<html lang="zh-CN"><body><div id="root"></div></body></html>')
    await page.addStyleTag({
      content:
        fixture.css +
        '\n#sample{box-sizing:border-box;width:320px;padding:68px 8px 8px;text-align:right}',
    })
    await page.addScriptTag({ content: fixture.code })
    const button = page.getByRole('button', { name: '继续未完成的工作', exact: true })
    await button.waitFor()
    assert.equal((await button.boundingBox()).width, 28)
    await page.evaluate(() => globalThis.continuationReview.online(false))
    await button.waitFor({ state: 'hidden' })
    await page.evaluate(() => globalThis.continuationReview.online(true))
    await button.waitFor()
    assert.deepEqual(await page.evaluate(() => globalThis.continuationReview.calls), [])
    await button.press('Enter')
    assert.ok(await button.isDisabled())
    await page.evaluate(() => globalThis.continuationReview.reply(false))
    await page.getByRole('alert').getByText('恢复尚未确认，请核对原会话后重试').waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await button.evaluate((el) => el.blur())
      await page.mouse.move(0, 0)
      await page.locator('#sample').screenshot({
        path: resolve(
          process.env.TELOA_UI_EVIDENCE,
          'current-manual-continuation-' + width + '.png',
        ),
      })
    }
    await button.click()
    await page.evaluate(() => globalThis.continuationReview.reply(true))
    await button.waitFor({ state: 'hidden' })
    assert.equal(
      await page.getByRole('textbox', { name: '对话草稿' }).inputValue(),
      '尚未发送的提纲',
    )
    assert.deepEqual(
      await page.evaluate(() => globalThis.continuationReview.calls),
      Array(2).fill('a'.repeat(64)),
    )
    assert.deepEqual(network, [])
    await page.close()
  }
})
