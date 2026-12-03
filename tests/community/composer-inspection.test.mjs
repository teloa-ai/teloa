import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { answer } from './model-response.mjs'
import { until } from './compose-project.mjs'

test('the independent workbench serves the original licensed dsh-context release', async () => {
  const source = resolve('packages/teloa/node-dsh-adapter/node_modules/dsh-context')
  const assets = resolve('packages/teloa/workbench/dist')
  const release = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))
  assert.equal(release.version, '0.65.0')
  const [original, served] = await Promise.all([
    readFile(join(source, 'lib/client.js')),
    readFile(join(assets, 'assets/dsh-context-0.65.0-070e82d3.js')),
  ])
  assert.deepEqual(served, original)
  assert.equal(
    createHash('sha256').update(original).digest('hex'),
    '070e82d3e5933471a058ee15e082683e44be6c9ce36a2e680cdc08eb1aca3a71',
  )
  assert.deepEqual(
    await readFile(join(assets, 'licenses/dsh-context-0.65.0.txt')),
    await readFile(join(source, 'LICENSE')),
  )
})
test(
  'the private composer selects the next model and opens the pinned plugin on the original DSH history',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t)
    const workspace = await realpath(f.dir)
    const marker = 'synthetic context tool result'
    await writeFile(join(workspace, 'inspection.txt'), marker)
    const calls = []
    const provider = createServer(async (req, res) => {
      const body = []
      for await (const chunk of req) body.push(chunk)
      const request = JSON.parse(Buffer.concat(body))
      if (request.tools?.some((tool) => tool.function.name === 'read')) calls.push(request.model)
      const next = request.messages.some((m) => m.role === 'tool')
        ? '读取完成'
        : { tool: 'read', args: { file_path: 'inspection.txt' } }
      answer(res, request.model, next, {
        prompt_tokens: 24,
        completion_tokens: 3,
        total_tokens: 27,
        prompt_tokens_details: { cached_tokens: 8 },
      })
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const url = 'http://127.0.0.1:' + provider.address().port + '/v1'
    const model = async (name) =>
      f.json('POST', '/api/accounts', {
        name,
        kind: 'model',
        teamId: null,
        settings: { provider: 'openai-compatible', model: name, url, secret: { mode: 'none' } },
      })
    const standard = await model('fixture-standard'),
      alternate = await model('fixture-detailed')
    const prefs = await f.json('GET', '/api/settings/models')
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: prefs.revision,
      preferences: { ...prefs.preferences, primaryId: standard.id, suggestions: false },
    })
    const driver = createDshDriver({
      home: join(workspace, 'dsh-home'),
      workspace,
      modelKey: () => {
        throw Error('Unexpected bootstrap model')
      },
    })
    const node = new TeloaNode(f.journal, f.pairing, driver, undefined, {
      directory: workspace,
      kind: 'container',
      name: '887da737eef8',
    })
    const abort = new AbortController(),
      ready = Promise.withResolvers()
    const connected = node.connect(f.endpoint, ready.resolve, abort.signal)
    void connected.catch(() => {})
    let browser
    f.closePeers(async () => {
      await browser?.close()
      abort.abort()
      await connected.catch(() => {})
      await node.stop()
      provider.closeAllConnections()
      await new Promise((done) => provider.close(done))
    })
    await ready.promise
    const chat = await f.json('POST', '/conversations/assistant')
    const other = await f.json('POST', '/conversations', { requestId: randomUUID() })
    const path = '/conversations/' + chat.id
    const context = path + '/context-inspection?view='
    assert.deepEqual(await f.json('GET', context + 'summary'), { data: null })
    assert.equal((await f.api('GET', context + 'panel', undefined, '')).status, 401)
    assert.equal((await f.api('GET', context + 'panel&asEmployee=' + randomUUID())).status, 403)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    browser = await launchLoopbackFirefox()
    const page = await browser.newPage({
      viewport: { width: 1540, height: 970 },
      locale: 'zh-CN',
      colorScheme: 'dark',
    })
    const errors = [],
      panelReads = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (r.url().includes('context-inspection?view=panel')) panelReads.push(r.url())
    })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    await page.goto(f.base + '/#conversation=' + chat.id)
    const composer = page.locator('[data-composer-card]')
    await composer.getByRole('button', { name: '选择模型' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'fixture-detailed' }).click()
    const state = await until(
      () => f.json('GET', path + '/model'),
      (v) => v.accountId === alternate.id,
      'conversation choice',
    )
    assert.equal(state.defaultId, standard.id)
    assert.equal((await f.json('GET', '/conversations/' + other.id + '/model')).accountId, null)
    assert.equal(
      (await f.json('PUT', path + '/model', { accountId: alternate.id, expectedRevision: 0 }))
        .revision,
      1,
    )
    assert.equal(
      (await f.api('PUT', path + '/model', { accountId: null, expectedRevision: 0 })).status,
      409,
    )
    const prompt = '读取 inspection.txt，核对本轮内容。'
    const run = await f.json('POST', path + '/messages', { requestId: randomUUID(), text: prompt })
    await until(
      () => f.json('GET', '/executions/' + run.executionId),
      (v) => ['completed', 'failed', 'needs-review'].includes(v.state),
      'native tool turn',
    ).then((v) => assert.equal(v.state, 'completed', v.reviewReason))
    assert.equal(run.modelAccountId, alternate.id)
    assert.deepEqual(calls, ['fixture-detailed', 'fixture-detailed'])
    const summary = await f.json('GET', context + 'summary')
    assert.equal(summary.data.turns, 1)
    assert.equal(summary.data.steps, 2)
    assert.equal(summary.data.tokens, 54)
    assert.ok(!JSON.stringify(summary).includes('inspection.txt'))
    const response = await f.api('GET', context + 'panel')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const { data: panel } = await response.json()
    assert.ok(panel.projections.contextTimeline)
    for (const kind of [
      'system/message',
      'request/header',
      'user/message',
      'assistant/message',
      'tool/call',
      'tool/result',
    ])
      assert.ok(
        panel.records.some((v) => v.type === kind),
        kind,
      )
    assert.ok(JSON.stringify(panel.records).includes(marker))
    assert.equal(panelReads.length, 0)
    await page
      .getByRole('button', { name: '上下文 · dsh-context' })
      .getByText(/1 轮 · 2 步/u)
      .waitFor()
    await page.getByRole('button', { name: '上下文 · dsh-context' }).click()
    const dialog = page.getByRole('dialog', { name: '上下文 · dsh-context' })
    await dialog.getByText('上下文浏览器', { exact: true }).first().waitFor({ timeout: 20000 })
    assert.equal(await dialog.locator('.lc-error').count(), 0)
    const category = (label) => dialog.locator('.lc-br-cat-row').filter({ hasText: label })
    const activeBody = dialog.locator('.lc-br-body')
    await category('系统提示词').click()
    await activeBody.locator('.lc-br-elem-row').first().click()
    const system = panel.records
      .find((v) => v.type === 'system/message')
      .data.message.content.find((b) => b.type === 'text').text
    await activeBody.getByText(system.slice(0, 35), { exact: false }).first().waitFor()
    await category('工具定义').click()
    await activeBody.getByText('read', { exact: true }).first().click()
    await activeBody.getByText('file_path', { exact: false }).first().waitFor()
    await category('用户消息').click()
    await activeBody.locator('.lc-br-elem-row').first().click()
    await activeBody.getByText(prompt, { exact: false }).first().waitFor()
    await category('工具结果').click()
    if (!(await activeBody.locator('.lc-br-elem-on').count()))
      await activeBody.locator('.lc-br-elem-row').first().click()
    await activeBody.getByText('file_path', { exact: true }).waitFor()
    await activeBody.getByText(marker, { exact: false }).first().waitFor()
    await category('工具结果').click()
    await dialog.getByRole('button', { name: /打开插件设置/ }).click()
    const settings = page.getByRole('dialog', { name: '上下文显示设置' })
    await settings.getByRole('button', { name: /步/ }).first().click()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    const evidence = process.env.TELOA_UI_EVIDENCE
    if (evidence) {
      await mkdir(evidence, { recursive: true })
      await page.screenshot({ path: join(evidence, 'desktop-context.png') })
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    if (evidence) await page.screenshot({ path: join(evidence, 'desktop-conversation.png') })
    const input = composer.locator('[data-composer-input]')
    await input.fill('/context')
    await page
      .getByRole('option', { name: /context/i })
      .first()
      .click()
    await dialog.getByText('上下文浏览器', { exact: true }).first().waitFor()
    await page.evaluate((id) => {
      globalThis.location.hash = 'conversation=' + id
    }, other.id)
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '上下文 · dsh-context' }).click()
    await page.getByText('第一轮对话完成后，这里会显示上下文。').waitFor()
    assert.equal(await page.getByRole('dialog').getByText(marker, { exact: false }).count(), 0)
    await page.keyboard.press('Escape')
    await page.goto(f.base + '/#conversation=' + chat.id)
    const userMessage = page
      .locator('[data-message-id]')
      .filter({ has: page.getByText(prompt, { exact: true }) })
      .first()
    await userMessage.hover()
    const actions = userMessage.locator('[data-message-tools]')
    for (const name of ['存成资料', '交给员工', '问一下']) {
      const action = actions.getByRole('button', { name, exact: true })
      await action.click()
      const opened = page.getByRole('dialog').last()
      await opened.waitFor()
      await page.keyboard.press('Escape')
      await opened.waitFor({ state: 'hidden' })
      await userMessage.hover()
    }
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      const microphone = composer.getByRole('button', { name: '语音输入', exact: true })
      const send = composer.getByRole('button', { name: '发送消息', exact: true })
      const voiceBox = await microphone.boundingBox(),
        sendBox = await send.boundingBox()
      assert.ok(
        voiceBox &&
          sendBox &&
          voiceBox.x + voiceBox.width <= sendBox.x + 1 &&
          Math.abs(voiceBox.y - sendBox.y) < 8,
      )
      assert.ok(await composer.evaluate((el) => el.scrollWidth <= el.clientWidth))
      const footer = page.getByRole('button', { name: '上下文 · dsh-context' })
      await footer.getByText(/1 轮 · 2 步/u).waitFor()
      if (evidence)
        await page.screenshot({ path: join(evidence, 'mobile-conversation-' + width + '.png') })
      await footer.click()
      await dialog.getByText('上下文浏览器', { exact: true }).first().waitFor()
      assert.ok(
        await dialog.evaluate((el) => {
          const box = el.getBoundingClientRect()
          return box.x >= 0 && box.right <= globalThis.innerWidth + 1
        }),
      )
      await page.keyboard.press('Escape')
    }
    assert.deepEqual(errors, [])
  },
)
