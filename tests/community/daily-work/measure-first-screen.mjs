import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, firefox } from 'playwright'
import { launchLoopbackFirefox } from '../loopback-browser.mjs'
import { dailyWorkFixture } from './fixture.mjs'

const browsers = {
  firefox: () => firefox.launch(),
  'firefox-direct': launchLoopbackFirefox,
  chromium: () => chromium.launch(),
  chrome: () => chromium.launch({ channel: 'chrome' }),
}

// Measure the production home page through the same authenticated platform as the daily workflows.
test('measure the first accepted keystroke on the signed-in home page', async (t) => {
  const name = process.env.TELOA_MEASURE_BROWSER ?? 'firefox'
  assert.ok(Object.hasOwn(browsers, name), 'Choose ' + Object.keys(browsers).join(', '))
  const f = await dailyWorkFixture(t)
  await f.json('POST', '/conversations/assistant', {})
  const teams = await f.json('GET', '/api/work/team-directory')
  const data = {
    teams: teams.total,
    employees: teams.items.reduce((sum, team) => sum + team.employeeCount, 0),
    conversations: (await f.json('GET', '/conversations')).conversations.length,
    tasks: (await f.json('GET', '/api/work/tasks')).items.length,
    attention: (await f.json('GET', '/workbench/attention')).items.length,
  }
  const browser = await browsers[name]()
  t.after(() => browser.close())
  const samples = []
  for (let pair = 1; pair <= 3; pair++) {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 880 },
    })
    try {
      assert.ok(
        (
          await context.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      await context.addInitScript(() => {
        globalThis.document.addEventListener(
          'keydown',
          (event) => {
            const editor = event.target.closest('[data-composer-input]')
            if (!event.isTrusted || !editor || event.key.length !== 1) return
            const before = editor.textContent
            const record = () => {
              if (editor.textContent !== before && editor.textContent.includes(event.key)) {
                performance.mark('home-key')
              } else {
                globalThis.requestAnimationFrame(record)
              }
            }
            globalThis.requestAnimationFrame(record)
          },
          true,
        )
      })
      for (const cache of ['cold', 'warm']) {
        const page = await context.newPage()
        await page.goto(f.base, { waitUntil: 'commit' })
        const editor = page.locator(
          '[data-authenticated-conversation] [data-composer-input][contenteditable="true"]',
        )
        const key = cache === 'cold' ? 'x' : 'y'
        await editor.press(key)
        assert.ok((await editor.innerText()).includes(key))
        await page.waitForFunction(() => performance.getEntriesByName('home-key').length > 0)
        const result = await page.evaluate(() => {
          const at = performance.getEntriesByName('home-key')[0].startTime
          const entries = [
            ...performance.getEntriesByType('navigation'),
            ...performance.getEntriesByType('resource'),
          ].filter(
            (item) =>
              item.responseEnd > 0 &&
              item.responseEnd <= at &&
              new URL(item.name).origin === globalThis.location.origin,
          )
          const assets = entries.filter(
            (item) =>
              item.entryType === 'navigation' || new URL(item.name).pathname.startsWith('/assets/'),
          )
          return {
            usableMs: Math.round(at),
            assets: assets.length,
            assetBodyBytes: assets.reduce((sum, item) => sum + item.encodedBodySize, 0),
            assetTransferBytes: assets.reduce((sum, item) => sum + item.transferSize, 0),
            totalTransferBytes: entries.reduce((sum, item) => sum + item.transferSize, 0),
          }
        })
        assert.ok(result.assets > 1 && result.assetBodyBytes > 0)
        samples.push({ pair, cache, ...result })
        await page.close()
      }
    } finally {
      await context.close()
    }
  }
  console.log(JSON.stringify({ name, version: browser.version(), data, samples }, null, 2))
})
