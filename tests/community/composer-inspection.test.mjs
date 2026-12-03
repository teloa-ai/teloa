import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { answer } from './model-response.mjs'
import { checkConversationInsights } from './conversation-insights-check.mjs'
import { until } from './compose-project.mjs'

test('the independent workbench serves the original licensed dsh-context release', async () => {
  const source = resolve('packages/teloa/node-dsh-adapter/node_modules/dsh-context')
  const assets = resolve('packages/teloa/workbench/dist')
  const release = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))
  assert.equal(release.version, '0.90.1')
  const [original, served] = await Promise.all([
    readFile(join(source, 'lib/client.js')),
    readFile(join(assets, 'assets/dsh-context-0.90.1-6529fbb6.js')),
  ])
  assert.deepEqual(served, original)
  assert.equal(
    createHash('sha256').update(original).digest('hex'),
    '6529fbb6d20b67b0b438ebf55692780fcdea77bcaae4726cba240ebb5615b927',
  )
  assert.deepEqual(
    await readFile(join(assets, 'licenses/dsh-context-0.90.1.txt')),
    await readFile(join(source, 'LICENSE')),
  )
})
test('the served statistics plugin matches the pinned npm browser asset', async () => {
  const bytes = await readFile(
    'packages/teloa/workbench/dist/assets/dsh-stats-0.2.3-alpha.3-f3b4019b.js',
  )
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    'f3b4019b48c13a842beb2c849b98540b4b7695dcaf3559ccb63bb44c20a4d44f',
  )
})
test('a v23 Node keeps its original summary and refuses the newer event view', async (t) => {
  const f = await protocolFixture(t)
  const peer = await openPeer(f.endpoint, f.pairing, f.journal.key, { versions: [23] })
  try {
    const source = {
      conversationId: randomUUID(),
      executionId: randomUUID(),
      sessionId: 'private-session',
      directory: '/workspace',
      view: 'metrics',
    }
    const result = f.ctx.nodes.readComposerContext(f.pairing.binding.nodeId, source)
    const query = await peer.receive('contextReadQuery')
    assert.equal(query.source.view, 'summary')
    const summary = {
      turns: 2,
      steps: 3,
      speed: null,
      tokens: null,
      cacheHit: null,
      used: null,
      capacity: null,
    }
    peer.send({
      type: 'contextReadReply',
      id: query.id,
      result: {
        ticket: query.ticket,
        offset: 0,
        bytes: Buffer.from(JSON.stringify(summary)).toString('base64'),
        next: null,
      },
    })
    assert.deepEqual(await result, summary)
    await assert.rejects(
      f.ctx.nodes.readComposerContext(f.pairing.binding.nodeId, {
        ...source,
        view: 'plugin',
        query: { kind: 'delta', seq: null, baseSeq: null },
      }),
      /context_unsupported/,
    )
    await assert.rejects(
      f.ctx.nodes.readComposerContext(f.pairing.binding.nodeId, { ...source, view: 'activity' }),
      /context_unsupported/,
    )
  } finally {
    await peer.stop()
  }
})
test(
  'the private composer selects the next model and opens the pinned plugin on the original DSH history',
  { timeout: 180000 },
  async (t) => {
    const f = await protocolFixture(t)
    const workspace = await realpath(f.dir)
    const marker = 'synthetic context tool result'
    await writeFile(join(workspace, 'inspection.txt'), marker)
    const calls = [],
      efforts = [],
      teamTools = []
    const provider = createServer(async (req, res) => {
      const body = []
      for await (const chunk of req) body.push(chunk)
      const request = JSON.parse(Buffer.concat(body))
      if (request.tools?.some((tool) => tool.function.name === 'read')) {
        calls.push(request.model)
        efforts.push(request.reasoning_effort)
        teamTools.push(request.tools.map((v) => v.function.name))
      }
      const sample = request.messages.findLastIndex(
        (m) => m.role === 'user' && JSON.stringify(m.content).includes('命令分页样例'),
      )
      const commandIndex = request.messages
        .slice(sample + 1)
        .filter((m) => m.role === 'tool').length
      const example = ['printf sample-A', 'printf sample-B'][commandIndex]
      const next =
        sample !== -1 && example
          ? { tool: 'bash', args: { command: example } }
          : request.messages.some((m) => m.role === 'tool')
            ? '读取完成'
            : { tool: 'read', args: { file_path: 'inspection.txt' } }
      const longAnswer = JSON.stringify(request.messages).includes('给出分页样例')
        ? Array.from(
            { length: 70 },
            (_, n) => '第 ' + (n + 1) + ' 行是用于核对轮次跳转的样例。',
          ).join('\n\n')
        : next
      answer(res, request.model, longAnswer, {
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
        settings: {
          provider: 'openai-compatible',
          model: name,
          ...(name === 'fixture-detailed' && {
            detail: { name: 'Detailed model', reasoningEfforts: { low: 'low', high: 'high' } },
          }),
          url,
          secret: { mode: 'none' },
        },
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
      panelReads = [],
      metricsReads = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (r.url().includes('context-inspection?view=panel')) panelReads.push(r.url())
      if (r.url().includes('context-inspection?view=metrics')) metricsReads.push(r.url())
    })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const license = await page.request.get(f.base + '/licenses/dsh-context-0.90.1.txt')
    assert.equal(license.status(), 200)
    assert.deepEqual(
      await license.body(),
      await readFile('packages/teloa/node-dsh-adapter/node_modules/dsh-context/LICENSE'),
    )
    await page.goto(f.base + '/#conversation=' + chat.id)
    const composer = page.locator('[data-composer-card]')
    await composer.getByRole('button', { name: '选择模型' }).click()
    const menu = page.getByRole('menu', { name: '选择模型' })
    await menu.getByRole('menuitem', { name: /模型/ }).click()
    await menu.getByRole('menuitemradio', { name: 'Detailed model' }).click()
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
    await composer.getByRole('button', { name: '选择模型' }).click()
    await menu.getByRole('menuitem', { name: /推理等级/ }).click()
    await menu.getByRole('menuitemradio', { name: 'High' }).click()
    await until(
      () => f.json('GET', path + '/model'),
      (v) => v.reasoningEffort === 'high',
      'reasoning effort',
    )
    await composer.getByRole('button', { name: '选择模型' }).click()
    if (process.env.TELOA_UI_EVIDENCE)
      await menu.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'conversation-model-menu.png'),
        animations: 'disabled',
      })
    await menu.getByRole('switch', { name: '启用智能体团队协作' }).click()
    await until(
      () => f.json('GET', path + '/model'),
      (v) => !v.teamEnabled,
      'team preference',
    )
    await page.keyboard.press('Escape')
    assert.equal(
      (
        await f.api('PUT', path + '/model', {
          accountId: alternate.id,
          expectedRevision: 3,
          reasoningEffort: 'max',
        })
      ).status,
      422,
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
    assert.deepEqual(efforts, ['high', 'high'])
    assert.ok(
      teamTools.every(
        (tools) => !tools.includes('spawn_teammate') && !tools.includes('team_task_create'),
      ),
    )
    const summary = await f.json('GET', context + 'summary')
    assert.equal(summary.data.turns, 1)
    assert.equal(summary.data.steps, 2)
    assert.equal(summary.data.tokens, 54)
    assert.ok(!JSON.stringify(summary).includes('inspection.txt'))
    const { data: metrics } = await f.json('GET', context + 'metrics')
    assert.deepEqual(metrics.usage, {
      uncachedInputTokens: 32,
      cacheReadTokens: 16,
      outputTokens: 6,
      cacheWriteTokens: 0,
    })
    assert.ok(metrics.timing.modelMs >= 0)
    assert.ok(metrics.breakdown.toolsTokens > 0)
    assert.ok(!JSON.stringify(metrics).includes('inspection.txt'))
    const customPlugin = join(workspace, 'inspection-profile.mjs')
    const loaded = join(workspace, 'inspection-profile-loaded')
    const patch = join(workspace, 'dsh-home', 'cordis.patch.yml')
    await writeFile(
      customPlugin,
      `import { writeFile } from 'node:fs/promises'
export async function apply() { await writeFile(${JSON.stringify(loaded)}, 'loaded') }`,
    )
    await writeFile(
      patch,
      JSON.stringify([{ insert: [{ id: 'test-inspection-profile', name: customPlugin }] }]),
      { flag: 'wx' },
    )
    try {
      assert.deepEqual((await f.json('GET', context + 'metrics')).data, metrics)
      assert.equal(await readFile(loaded, 'utf8'), 'loaded')
    } finally {
      await rm(patch)
    }
    for (const view of ['metrics', 'activity']) {
      assert.equal((await f.api('GET', context + view, undefined, '')).status, 401)
      assert.equal((await f.api('GET', context + view + '&asEmployee=' + randomUUID())).status, 403)
    }
    const response = await f.api('GET', context + 'panel')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const { data: panel } = await response.json()
    const timeline = panel.projections.contextTimeline
    assert.equal(timeline.requests.length, 2)
    assert.ok(timeline.fileOps.length > 0)
    assert.ok(timeline.spans.length > 0)
    const deltaRequest = {
      sessionId: chat.id,
      seq: timeline.requests[1].seq,
      baseSeq: timeline.requests[0].seq,
    }
    const delta = await f.json('POST', '/api/dsh-context/delta', deltaRequest)
    assert.equal(delta.ok, true)
    assert.ok(delta.value.viewNodes.length > 0)
    const pageOfCommands = await f.json('POST', '/api/dsh-context/commands', {
      sessionId: chat.id,
      limit: 5,
    })
    assert.deepEqual(pageOfCommands, { ok: true, value: { commands: [], atStart: true, total: 0 } })
    assert.equal((await f.api('POST', '/api/dsh-context/delta', deltaRequest, '')).status, 401)
    assert.equal(
      (await f.api('POST', '/api/dsh-context/delta?asEmployee=' + randomUUID(), deltaRequest))
        .status,
      403,
    )
    assert.equal(
      (await f.api('POST', '/api/dsh-context/delta', { ...deltaRequest, sessionId: randomUUID() }))
        .status,
      404,
    )
    assert.equal(
      (await f.api('POST', '/api/dsh-context/delta', { ...deltaRequest, directory: workspace }))
        .status,
      400,
    )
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
      .getByRole('button', { name: '会话统计', exact: true })
      .getByText(/1 轮 · 2 步/u)
      .waitFor()
    await page.getByRole('button', { name: '查看完整上下文', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '上下文浏览器' })
    await dialog.locator('.lc-br-cat-row').first().waitFor({ timeout: 20000 })
    assert.doesNotMatch(await dialog.innerText(), /dsh-context/iu)
    assert.equal(await dialog.locator('.lc-error').count(), 0)
    assert.equal(await page.locator('body').getAttribute('data-ds-dark-theme'), '')
    const statsWidth = await dialog
      .locator('.lc-head:has(.lc-recom)')
      .evaluate((el) => el.firstElementChild.clientWidth / el.clientWidth)
    assert.ok(statsWidth > 0.95)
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
    await dialog.getByRole('button', { name: '上下文显示设置', exact: true }).click()
    const settings = page.getByRole('dialog', { name: '上下文显示设置' })
    const granularity = settings
      .locator('.lc-settings-row')
      .filter({ hasText: '上下文时间线 · 粒度' })
    await granularity.getByRole('button').click()
    await page.getByRole('menuitem', { name: '轮次', exact: true }).click()
    await granularity.getByRole('button', { name: '轮次', exact: true }).waitFor()
    assert.equal(
      await page.evaluate(
        (id) => JSON.parse(localStorage.getItem('teloa:context-options:' + id)).defaultGranularity,
        chat.id,
      ),
      'turn',
    )
    assert.doesNotMatch(await settings.innerText(), /dsh-context/iu)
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
    const pluginButton = page.getByRole('button', { name: '查看完整上下文', exact: true })
    assert.equal((await pluginButton.innerText()).trim(), '')
    assert.equal(await pluginButton.getAttribute('title'), '查看完整上下文')
    await input.fill('/context')
    const contextCommand = page.getByRole('option', { name: /context/i }).first()
    await contextCommand.waitFor()
    assert.doesNotMatch(await contextCommand.innerText(), /dsh-context/iu)
    await contextCommand.click()
    await dialog.locator('.lc-br-cat-row').first().waitFor()
    const emptyMetrics = '**/conversations/' + other.id + '/context-inspection?view=metrics'
    const releaseMetrics = Promise.withResolvers()
    const delivered = Promise.withResolvers()
    await page.route(
      emptyMetrics,
      async (route) => {
        const response = await route.fetch()
        await releaseMetrics.promise
        try {
          await route.fulfill({ response })
        } finally {
          delivered.resolve()
        }
      },
      { times: 1 },
    )
    const switchTo = (id) =>
      page.evaluate((id) => {
        globalThis.location.hash = 'conversation=' + id
      }, id)
    try {
      const pendingMetrics = page.waitForRequest(emptyMetrics)
      await switchTo(other.id)
      await pendingMetrics
      await dialog.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: '查看完整上下文', exact: true }).click()
      await page.getByText('第一轮对话完成后，这里会显示上下文。').waitFor()
      assert.equal(await page.getByRole('dialog').getByText(marker, { exact: false }).count(), 0)
      await page.keyboard.press('Escape')
      const before = metricsReads.length
      await switchTo(chat.id)
      const counts = page
        .getByRole('button', { name: '会话统计', exact: true })
        .filter({ hasText: '1 轮' })
      await counts.waitFor()
      releaseMetrics.resolve()
      await delivered.promise
      assert.equal(await counts.count(), 1)
      assert.deepEqual(metricsReads.slice(before), [f.base + context + 'metrics'])
    } finally {
      releaseMetrics.resolve()
      await page.unroute(emptyMetrics)
    }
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
    await checkConversationInsights({ f, page, path, chat, other, prompt, evidence })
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
      const footer = page.getByRole('button', { name: '查看完整上下文', exact: true })
      await footer.waitFor()
      if (evidence)
        await page.screenshot({ path: join(evidence, 'mobile-conversation-' + width + '.png') })
      if (width === 390) {
        await page.route(
          '**/context-inspection?view=panel',
          (route) => route.fulfill({ status: 429, json: { error: 'context_busy' } }),
          { times: 1 },
        )
      }
      await footer.click()
      await dialog.locator('.lc-col-browser').scrollIntoViewIfNeeded()
      await dialog.locator('.lc-br-cat-row').first().waitFor()
      assert.ok(
        await dialog.locator('.lc-root').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
      if (evidence)
        await page.screenshot({ path: join(evidence, 'mobile-context-' + width + '.png') })
      assert.ok(
        await dialog.evaluate((el) => {
          const box = el.getBoundingClientRect()
          return box.x >= 0 && box.right <= globalThis.innerWidth + 1
        }),
      )
      await page.keyboard.press('Escape')
      for (const name of ['会话统计', 'Token 用量', '上下文']) {
        await page.getByRole('button', { name, exact: true }).click()
        const details = page.getByRole('dialog', { name, exact: true })
        await details.locator('dd').first().waitFor()
        assert.ok(
          await details.evaluate((el) => {
            const rect = el.getBoundingClientRect()
            return rect.left >= 0 && rect.right <= globalThis.innerWidth + 1
          }),
        )
        await page.keyboard.press('Escape')
      }
    }
    const sent = await f.json('POST', '/conversations/' + other.id + '/messages', {
      requestId: randomUUID(),
      text: '命令分页样例',
    })
    const completed = await until(
      () => f.json('GET', '/executions/' + sent.executionId),
      (v) => ['completed', 'failed', 'needs-review'].includes(v.state),
      'command sample',
    )
    assert.equal(completed.state, 'completed', completed.reviewReason)
    const commands = (beforeSeq) =>
      f.json('POST', '/api/dsh-context/commands', { sessionId: other.id, limit: 1, beforeSeq })
    const newest = (await commands()).value
    assert.equal(newest.total, 2, JSON.stringify(newest))
    assert.equal(newest.atStart, false)
    assert.equal(newest.commands[0].cmd, 'printf sample-B')
    const first = (await commands(newest.commands[0].seq)).value
    assert.equal(first.atStart, true)
    assert.equal(first.commands[0].cmd, 'printf sample-A')
    assert.deepEqual(errors, [])
  },
)
