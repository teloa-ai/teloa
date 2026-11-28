import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

test('a single tab replaces its own stream after a gap and receives the next confirmed change', async (t) => {
  const bundle = await buildBrowserFixture(
    'packages/teloa/workbench/src/client/feeds/shared-events.ts',
    'WorkbenchFeed',
  )
  let registrations = 0
  const streams = new Map()
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (req.method === 'POST' && url.pathname === '/workbench/subscriptions') {
      const subscriptionId = 'subscription-' + ++registrations
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          subscriptionId,
          cursor: subscriptionId + '.0',
          conversations: [],
          attention: { pending: 0 },
        }),
      )
    } else if (url.pathname === '/workbench/events') {
      const id = url.searchParams.get('subscription')
      streams.set(id, res)
      res.once('close', () => streams.delete(id))
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(': open\n\n')
    } else {
      res.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>')
    }
  }).listen(0, '127.0.0.1')
  t.after(() => {
    server.closeAllConnections()
    return new Promise((resolve) => server.close(resolve))
  })
  await once(server, 'listening')
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:' + server.address().port)
  await page.addScriptTag({ content: bundle.code })
  await page.evaluate(() => {
    const events = { snapshots: [], changes: [] }
    globalThis.gapReview = events
    new globalThis.WorkbenchFeed.SharedWorkbenchEvents(
      { workspace: { id: 'workspace' }, sessionId: 'owner' },
      {
        snapshot: (value) => events.snapshots.push(value.subscriptionId),
        notice: (value) => events.changes.push(value.cursor),
        refresh() {},
        clear() {},
      },
    )
  })
  function change(id, before, after) {
    const notice = {
      type: 'change',
      change: { kind: 'attentionChanged' },
      previousCursor: id + '.' + before,
      cursor: id + '.' + after,
    }
    streams
      .get(id)
      .write('id: ' + notice.cursor + '\nevent: change\ndata: ' + JSON.stringify(notice) + '\n\n')
  }
  await page.waitForFunction(() => globalThis.gapReview.snapshots.length === 1)
  change('subscription-1', 1, 2)
  await page.waitForFunction(() => globalThis.gapReview.snapshots.length === 2, null, {
    timeout: 5000,
  })
  change('subscription-2', 0, 1)
  await page.waitForFunction(() => globalThis.gapReview.changes.length > 0)
  assert.deepEqual(await page.evaluate(() => globalThis.gapReview), {
    snapshots: ['subscription-1', 'subscription-2'],
    changes: ['subscription-2.1'],
  })
})

test('an already expired heartbeat delivered to a visible tab does not displace its live stream', async (t) => {
  const bundle = await buildBrowserFixture(
    'packages/teloa/workbench/src/client/feeds/shared-events.ts',
    'WorkbenchFeed',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('http://workbench.test/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
  )
  await page.goto('http://workbench.test/')
  await page.addScriptTag({ content: bundle.code })
  await page.evaluate(() => {
    const scope = { workspace: { id: 'workspace' }, sessionId: 'owner' }
    const probe = { registrations: 0, closes: 0, deliveries: 0 }
    const NativeChannel = globalThis.BroadcastChannel
    globalThis.BroadcastChannel = class extends NativeChannel {
      constructor(name) {
        super(name)
        this.addEventListener('message', ({ data }) => {
          if (data.kind === 'presence') probe.deliveries++
        })
      }
    }
    globalThis.EventSource = class extends globalThis.EventTarget {
      close() {
        probe.closes++
      }
    }
    globalThis.fetch = async (_path, init) => {
      if (init.method === 'DELETE') return globalThis.Response.json({ released: true })
      probe.registrations++
      return globalThis.Response.json({
        subscriptionId: 'real-tab',
        cursor: 'real-tab.0',
        conversations: [],
        attention: { pending: 0 },
      })
    }
    const feed = new globalThis.WorkbenchFeed.SharedWorkbenchEvents(scope, {
      snapshot() {},
      notice() {},
      refresh() {},
      clear() {},
    })
    const peer = new NativeChannel('teloa-workbench:workspace:owner')
    globalThis.heartbeatReview = {
      probe,
      send(age) {
        peer.postMessage({
          kind: 'presence',
          sender: '00000000-0000-4000-8000-000000000000',
          topics: [],
          foreground: true,
          sentAt: Date.now() - age,
        })
      },
      close() {
        peer.close()
        feed.close()
      },
    }
  })
  await page.waitForFunction(() => globalThis.heartbeatReview.probe.registrations === 1)
  await page.clock.install()
  await page.evaluate(() => globalThis.heartbeatReview.send(15_000))
  await page.waitForFunction(() => globalThis.heartbeatReview.probe.deliveries === 1)
  await page.clock.runFor(350)
  assert.equal(await page.evaluate(() => globalThis.heartbeatReview.probe.closes), 0)
  await page.evaluate(() => globalThis.heartbeatReview.send(0))
  await page.waitForFunction(() => globalThis.heartbeatReview.probe.deliveries === 2)
  await page.clock.runFor(350)
  assert.equal(await page.evaluate(() => globalThis.heartbeatReview.probe.closes), 1)
  await page.evaluate(() => globalThis.heartbeatReview.close())
})

test('only a current unauthenticated subscription notifies the other tabs to clear the session', async (t) => {
  const fixture = await buildBrowserFixture(
    'packages/teloa/workbench/src/client/feeds/shared-events.ts',
    'WorkbenchFeed',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('http://workbench.test/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
  )
  await page.goto('http://workbench.test/')
  await page.addScriptTag({ content: fixture.code })
  await page.evaluate(() => {
    const requests = []
    let cleared = 0
    const peer = new globalThis.BroadcastChannel('teloa-workbench:workspace:owner')
    let signedOut = 0
    peer.onmessage = ({ data }) => {
      if (data.kind === 'signed-out') signedOut++
    }
    globalThis.fetch = (path, options) => {
      if (path !== '/workbench/subscriptions' || options.method !== 'POST')
        throw Error('unexpected request')
      return new Promise((resolve) => requests.push(resolve))
    }
    const feed = new globalThis.WorkbenchFeed.SharedWorkbenchEvents(
      { workspace: { id: 'workspace' }, sessionId: 'owner' },
      {
        snapshot() {},
        notice() {},
        refresh() {},
        clear() {
          cleared++
        },
      },
    )
    globalThis.streamReview = {
      requests,
      signedOut: () => signedOut,
      async refuse(index, status) {
        requests[index](new globalThis.Response(null, { status }))
        await new Promise((resolve) => globalThis.setTimeout(resolve, 0))
        return cleared
      },
      close() {
        peer.close()
        feed.close()
      },
    }
  })
  await page.waitForFunction(() => globalThis.streamReview.requests.length === 1)
  await page.evaluate(() => {
    globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide', { persisted: true }))
    globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pageshow', { persisted: true }))
  })
  await page.waitForFunction(() => globalThis.streamReview.requests.length === 2)
  assert.equal(await page.evaluate(() => globalThis.streamReview.refuse(0, 401)), 0)
  assert.equal(await page.evaluate(() => globalThis.streamReview.refuse(1, 403)), 1)
  await page.waitForFunction(() => globalThis.streamReview.requests.length === 3)
  assert.equal(await page.evaluate(() => globalThis.streamReview.signedOut()), 0)
  assert.equal(await page.evaluate(() => globalThis.streamReview.refuse(2, 401)), 2)
  await page.waitForFunction(() => globalThis.streamReview.signedOut() === 1, null, {
    timeout: 3000,
  })
  await page.evaluate(() => globalThis.streamReview.close())
})

test('superseded and stalled HTTP registrations release their connection and unused subscription', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const [old, selected] = await Promise.all([
    f.json('POST', '/conversations'),
    f.json('POST', '/conversations'),
  ])
  const bundle = await buildBrowserFixture(
    'packages/teloa/workbench/src/client/feeds/shared-events.ts',
    'WorkbenchFeed',
  )
  const browser = await firefox.launch()
  const held = f.holdNextResponse('POST', '/workbench/subscriptions')
  const opening = Promise.withResolvers()
  const allowStream = Promise.withResolvers()
  let stalled
  try {
    const page = await browser.newPage()
    const login = await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.equal(login.status(), 200)
    const owner = await (await page.request.get(f.base + '/api/session')).json()
    await page.route(f.base + '/feed-test', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
    )
    await page.route(
      '**/workbench/events?*',
      async (route) => {
        opening.resolve()
        await allowStream.promise
        await route.continue()
      },
      { times: 1 },
    )
    await page.goto(f.base + '/feed-test')
    await page.clock.install()
    await page.addScriptTag({ content: bundle.code })
    await page.evaluate(
      ({ owner, id }) => {
        globalThis.acceptedTopics = []
        globalThis.streamFeed = new globalThis.WorkbenchFeed.SharedWorkbenchEvents(owner, {
          snapshot(value) {
            globalThis.acceptedTopics.push(
              ...value.conversations.map((item) => item.conversationId),
            )
          },
          notice() {},
          refresh() {},
          clear() {},
        })
        globalThis.streamFeed.watch([id])
      },
      { owner, id: old.id },
    )
    assert.equal(await held.received, 200)
    await page.evaluate((id) => globalThis.streamFeed.watch([id]), selected.id)
    await opening.promise
    assert.deepEqual(await page.evaluate(() => globalThis.acceptedTopics), [])
    allowStream.resolve()
    await page.waitForFunction((id) => globalThis.acceptedTopics.includes(id), selected.id)
    await until(
      () => held.wasCancelled(),
      Boolean,
      'Firefox releases the abandoned HTTP connection before its response arrives',
      2500,
    )
    async function subscriptions() {
      const result = await f.ctx.database.pool.query(
        'SELECT topics FROM workbench_subscriptions WHERE session_id=$1 ORDER BY id',
        [owner.sessionId],
      )
      return result.rows.map((row) => row.topics)
    }
    await until(
      subscriptions,
      (rows) => rows.length === 1 && rows[0][0] === selected.id,
      'only the selected subscription remains',
    )
    assert.deepEqual(await page.evaluate(() => globalThis.acceptedTopics), [selected.id])
    stalled = f.holdNextResponse('POST', '/workbench/subscriptions')
    await page.evaluate((id) => globalThis.streamFeed.watch([id]), old.id)
    assert.equal(await stalled.received, 200)
    // Advance the browser's registration deadline, then observe the new HTTP reply and SSE open.
    const [retried] = await Promise.all([
      page.waitForResponse((response) => {
        const request = response.request()
        return (
          response.url() === f.base + '/workbench/subscriptions' &&
          request.method() === 'POST' &&
          request.postDataJSON().conversations.includes(old.id)
        )
      }),
      page.clock.fastForward(12_000),
    ])
    assert.equal(retried.status(), 200)
    const snapshot = await retried.json()
    assert.deepEqual(
      snapshot.conversations.map((item) => item.conversationId),
      [old.id],
    )
    await page.waitForFunction((id) => globalThis.acceptedTopics.includes(id), old.id)
    assert.equal(stalled.wasCancelled(), true)
    assert.deepEqual(await page.evaluate(() => globalThis.acceptedTopics), [selected.id, old.id])
    await until(
      subscriptions,
      (rows) => rows.length === 1 && rows[0][0] === old.id,
      'only the successfully retried registration remains',
    )
    await page.evaluate(() => globalThis.streamFeed.close())
    await until(
      subscriptions,
      (rows) => rows.length === 0,
      'the last active subscription is released',
    )
  } finally {
    allowStream.resolve()
    stalled?.release()
    held.release()
    await browser.close()
  }
})
