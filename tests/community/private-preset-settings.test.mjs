import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'the original preset settings read declarations from the private Node, keep separate defaults for new conversations, and start an unsent Creator draft',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const directory = await realpath(f.dir)
    let keys = 0
    const driver = createDshDriver({
      workspace: directory,
      home: join(directory, 'runtime'),
      modelKey: async () => {
        keys++
        throw Error('settings_do_not_call_a_model')
      },
    })
    const peer = new TeloaNode(f.journal, f.pairing, driver, undefined, {
      directory,
      name: 'Private preset Node',
      kind: 'computer',
    })
    const ready = Promise.withResolvers(),
      connection = peer.connect(f.endpoint, ready.resolve)
    f.closePeers(async () => {
      await peer.stop()
      await connection.catch(() => {})
    })
    await Promise.race([ready.promise, connection])
    const path = '/api/settings/assistant-presets',
      settings = await until(
        () => f.json('GET', path),
        (s) => s.target?.creator && s.target.canRead,
        'Node advertises installed declarations',
      )
    const docs = '/api/environments/' + settings.target.id + '/assistant-presets/'
    const mode = (id) => f.json('GET', '/conversations/' + id + '/assistant-mode')
    assert.equal((await f.api('GET', docs + 'creator', undefined, '')).status, 401)
    assert.equal((await f.api('GET', docs + 'unknown')).status, 404)
    const first = await f.json('POST', '/conversations', {}),
      initial = await f.json('POST', '/conversations/assistant', {})
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage(),
      second = await context.newPage(),
      errors = []
    for (const p of [page, second]) {
      p.setDefaultTimeout(12000)
      p.on('pageerror', (e) => errors.push(e.message))
    }
    const route = f.base + '/#settings?section=agent-presets'
    await second.setViewportSize({ width: 390, height: 844 })
    const card = (p, id) => p.locator('[data-agent-preset-id="' + id + '"]')
    await page.goto(route, { waitUntil: 'domcontentloaded' })
    await card(page, 'teloa-standard').waitFor()
    await second.goto(route, { waitUntil: 'domcontentloaded' })
    await card(second, 'cordis').waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      for (const [screen, p] of [
        ['desktop', page],
        ['narrow', second],
      ]) {
        await card(p, 'teloa-standard').waitFor()
        await p.locator('[data-teloa-settings-page="agent-presets"]').screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-connected-presets-' + screen + '.png'),
          animations: 'disabled',
        })
      }
    }
    await card(page, 'teloa-standard')
      .getByRole('button', { name: /查看配置/ })
      .click()
    const reader = page.getByRole('dialog'),
      document = await f.json('GET', docs + 'standard')
    assert.match(document.content, /headless-runner/)
    assert.equal(document.content, await driver.readPresetDocument('standard'))
    await reader
      .getByText(/headless-runner/)
      .first()
      .waitFor()
    await page.keyboard.press('Escape')
    await card(page, 'cordis')
      .getByRole('button', { name: /查看配置/ })
      .click()
    await reader
      .getByText(/preset-cordis/)
      .first()
      .waitFor()
    await page.keyboard.press('Escape')
    await card(page, 'cordis')
      .getByRole('button', { name: /模式说明/ })
      .click()
    await reader.getByRole('tab', { name: '如何使用' }).click()
    await page.keyboard.press('Escape')
    await card(page, 'cordis')
      .getByRole('button', { name: /设为新任务默认/ })
      .click()
    await card(second, 'cordis')
      .getByRole('button', { name: /新任务默认/, disabled: true })
      .waitFor()
    assert.equal((await mode(first.id)).mode, 'standard')
    assert.equal((await mode(initial.id)).mode, 'standard')
    const requestId = randomUUID(),
      inherited = await f.json('POST', '/conversations', { requestId })
    assert.equal((await mode(inherited.id)).mode, 'creator')
    const wrong = await f.api('PUT', path, {
      expectedRevision: 0,
      mode: 'standard',
      environmentId: settings.target.id,
    })
    assert.equal(wrong.status, 409)
    await card(second, 'teloa-standard')
      .getByRole('button', { name: /设为新任务默认/ })
      .click()
    await card(page, 'teloa-standard')
      .getByRole('button', { name: /新任务默认/, disabled: true })
      .waitFor()
    assert.deepEqual(await f.json('POST', '/conversations', { requestId }), inherited)
    await page.getByRole('button', { name: '让 Agent 帮我创建预设模式' }).click()
    await page.waitForURL(/#conversation=/)
    const draft = new URL(page.url()).hash.slice('#conversation='.length)
    assert.deepEqual(await mode(draft), { mode: 'creator', revision: 0, locked: false })
    assert.deepEqual((await f.json('GET', '/conversations/' + draft + '/messages')).messages, [])
    await page.getByRole('button', { name: '创造模式', exact: true }).waitFor()
    assert.equal(keys, 0)
    await peer.stop()
    await connection
    await until(
      () => f.json('GET', path),
      (s) => s.target?.online === false,
      'saved default survives disconnect',
    )
    await second.reload({ waitUntil: 'domcontentloaded' })
    await card(second, 'teloa-standard')
      .getByRole('button', { name: /新任务默认/, disabled: true })
      .waitFor()
    assert.equal(await second.getByRole('button', { name: '让 Agent 帮我创建预设模式' }).count(), 0)
    assert.equal((await f.api('GET', docs + 'creator')).status, 503)
    assert.deepEqual(errors, [])
  },
)
