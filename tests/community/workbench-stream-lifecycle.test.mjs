import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test('a late refusal for an abandoned subscription cannot clear the resumed page', async (t) => {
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
      async refuse(index) {
        requests[index](new globalThis.Response(null, { status: 403 }))
        await new Promise((resolve) => globalThis.setTimeout(resolve, 0))
        return cleared
      },
      close: () => feed.close(),
    }
  })
  await page.waitForFunction(() => globalThis.streamReview.requests.length === 1)
  await page.evaluate(() => {
    globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide', { persisted: true }))
    globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pageshow', { persisted: true }))
  })
  await page.waitForFunction(() => globalThis.streamReview.requests.length === 2)
  assert.equal(await page.evaluate(() => globalThis.streamReview.refuse(0)), 0)
  assert.equal(await page.evaluate(() => globalThis.streamReview.refuse(1)), 1)
  await page.evaluate(() => globalThis.streamReview.close())
})
