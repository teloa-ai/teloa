import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import {
  chatCapability,
  modelAttemptsCapability,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { until } from './compose-project.mjs'

test(
  'a retried model request remains one receipt across disconnect, replay and a live workbench',
  { timeout: 90000 },
  async (t) => {
    const {
      ctx,
      api,
      json,
      base,
      endpoint,
      journal,
      pairing,
      closePeers,
      holdSuccessfulResponses,
    } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const { preferences } = await json('GET', '/api/settings/models')
    const policy = { maxRetries: 2, initialDelayMs: 150, maxDelayMs: 200 }
    await json('PUT', '/api/settings/models', {
      expectedRevision: 0,
      preferences: { ...preferences, backoff: policy },
    })
    const conversation = await json('POST', '/conversations/assistant'),
      path = '/conversations/' + conversation.id
    const input = { requestId: randomUUID(), text: '合成诊断测试' }
    let peer = await openPeer(endpoint, pairing, journal.key),
      browser
    closePeers(async () => {
      await browser?.close()
      await peer.stop()
    })
    assert.equal((await api('POST', path + '/messages', input)).status, 409)
    await peer.stop()
    const connect = () =>
      openPeer(endpoint, pairing, journal.key, {
        capabilities: [chatCapability, modelAttemptsCapability],
      })
    peer = await connect()
    const run = await json('POST', path + '/messages', input)
    const diagnostic = '/executions/' + run.executionId + '/model-diagnostics'
    const cmd = await peer.receive('command')
    assert.deepEqual(cmd.modelBackoff, policy)
    assert.equal(journal.admit(pairing.binding, cmd), 'accepted')
    const append = (data) => journal.append(pairing.binding, run.executionId, data)
    async function send(frame, expected = frame.seq) {
      peer.send(frame)
      assert.equal((await peer.receive('received')).through, expected)
    }
    const emit = (data) => send(append(data))
    const first = randomUUID(),
      second = randomUUID(),
      at = () => new Date().toISOString()
    const start = (ordinal, attemptId) => ({
      kind: 'modelAttempt',
      attempt: {
        phase: 'started',
        ordinal,
        attemptId,
        provider: 'fixture',
        model: 'chosen-model',
        at: at(),
      },
    })
    const firstReceipt = {
      kind: 'modelAttempt',
      attempt: {
        phase: 'finished',
        status: 'rate-limited',
        attemptId: first,
        at: at(),
        actualModel: null,
        usage: null,
      },
    }
    await emit({ kind: 'started' })
    await emit({ kind: 'engineSession', sessionId: 'synthetic-native-session' })
    await emit(start(1, first))
    await emit(firstReceipt)
    await emit(firstReceipt)
    await emit({
      kind: 'modelAttempt',
      attempt: { phase: 'retry-scheduled', attemptId: first, at: at(), delayMs: 150 },
    })
    const backoff = await json('GET', diagnostic)
    assert.equal(backoff.phase, 'backoff')
    assert.equal(backoff.latest.usage, null)
    assert.equal(backoff.latest.retryDelayMs, 150)
    assert.notEqual(backoff.latest.id, first)
    assert.equal((await json('GET', path + '/model-usage')).attempts.length, 1)
    assert.equal((await api('GET', diagnostic, undefined, '')).status, 401)
    assert.equal(
      (await api('GET', '/executions/' + randomUUID() + '/model-diagnostics')).status,
      404,
    )
    const conflict = { ...firstReceipt, attempt: { ...firstReceipt.attempt, status: 'completed' } }
    await assert.rejects(
      ctx.executions.record(pairing.binding, {
        type: 'event',
        executionId: run.executionId,
        eventId: randomUUID(),
        seq: 7,
        data: conflict,
      }),
      /model_attempt_receipt_conflict/,
    )
    assert.equal((await json('GET', diagnostic)).confirmedThrough, 6)
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN' }),
      errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(12000)
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const displayPath = '/api/settings/display'
    const displayRead = holdSuccessfulResponses('GET', displayPath)
    const drawer = page.getByRole('dialog')
    const nativeSession = drawer.getByText('synthetic-native-session', { exact: true })
    try {
      await page.goto(base + '/#conversation=' + conversation.id, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: '会话选项', exact: true }).click()
      await page.getByRole('menuitem', { name: '模型调用记录', exact: true }).click()
      await drawer.getByRole('heading', { name: 'Teloa 助手' }).waitFor()
      await drawer.getByText(/等待重试.*150 ms/).waitFor()
      await drawer.getByRole('button', { name: '查看执行诊断' }).click()
      await drawer.getByText(new RegExp(pairing.binding.nodeId)).waitFor()
      assert.equal(await displayRead.received, 200)
      assert.equal(await nativeSession.count(), 0)
    } finally {
      displayRead.release()
    }
    await nativeSession.waitFor()
    await peer.stop()
    await until(
      () => json('GET', diagnostic),
      (r) => r.phase === 'offline',
      'offline model diagnostic',
    )
    await drawer.getByText(new RegExp(pairing.binding.nodeId + ' · 节点离线')).waitFor()
    peer = await connect()
    assert.equal((await peer.receive('reconcile')).through, 6)
    peer.send(journal.snapshot(pairing.binding, run.executionId))
    assert.deepEqual(await peer.receive('command'), cmd)
    const next = append(start(2, second))
    const final = append({
      kind: 'modelAttempt',
      attempt: {
        phase: 'finished',
        attemptId: second,
        at: at(),
        status: 'completed',
        actualModel: 'served-model',
        usage: { input: 12, output: 4, cacheRead: 3 },
        billed: { currency: 'USD', micros: 3 },
      },
    })
    await send(final, 6)
    await send(next, 8)
    await send(final)
    await emit({
      kind: 'messageCommitted',
      messageId: cmd.action.replyMessageId,
      text: '已收到合成回复。',
    })
    await emit({ kind: 'completed' })
    const { attempts } = await json('GET', path + '/model-usage')
    assert.deepEqual(
      attempts.map((a) => [a.ordinal, a.status, a.usage?.input ?? null, a.billed?.micros ?? null]),
      [
        [2, 'completed', 12, 3],
        [1, 'rate-limited', null, null],
      ],
    )
    assert.equal(attempts[1].id, backoff.latest.id)
    const done = await json('GET', diagnostic)
    assert.equal(done.latest.id, attempts[0].id)
    assert.equal(done.phase, 'completed')
    assert.equal(done.confirmedThrough, 10)
    assert.equal(done.engineSessionId, 'synthetic-native-session')
    await drawer.getByText(/服务回报的模型.*served-model/).waitFor()
    await drawer.getByText(/缓存读取的输入 token.*3/).waitFor()
    await drawer.getByText(new RegExp(run.executionId + ' · 已完成')).waitFor()
    const device = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.ok(
      (
        await device.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await device.goto(base + '/#settings?section=general', { waitUntil: 'domcontentloaded' })
    const toggle = device.getByRole('switch', { name: '开发者工具', exact: true })
    await toggle.waitFor()
    assert.ok(await toggle.isChecked())
    let wrongRevision = true
    await device.route('**' + displayPath, (route) => {
      if (wrongRevision && route.request().method() === 'PUT') {
        wrongRevision = false
        return route.fulfill({ json: { revision: 2000 } })
      }
      return route.continue()
    })
    await toggle.press('Space')
    await device.locator('fieldset').getByRole('alert').waitFor()
    assert.ok(await toggle.isChecked())
    assert.equal((await json('GET', displayPath)).revision, 0)
    assert.ok(await nativeSession.isVisible())
    const [saved] = await Promise.all([
      device.waitForResponse(
        (res) => res.url() === base + displayPath && res.request().method() === 'PUT',
      ),
      toggle.press('Space'),
    ])
    assert.deepEqual(await saved.json(), { revision: 1 })
    await nativeSession.waitFor({ state: 'hidden' })
    assert.equal(await drawer.getByText('已确认事件序号', { exact: true }).count(), 0)
    assert.ok(await drawer.getByText(new RegExp(run.executionId + ' · 已完成')).isVisible())
    await device.reload({ waitUntil: 'domcontentloaded' })
    await toggle.waitFor()
    assert.equal(await toggle.isChecked(), false)
    await toggle.press('Space')
    await nativeSession.waitFor()
    assert.equal((await json('GET', displayPath)).revision, 2)
    await page.keyboard.press('Escape')
    const usageUrl = base + path + '/model-usage'
    const olderUrl = usageUrl + '?before=' + attempts[0].id
    // Two real attempts suffice to test both sides of the platform cursor.
    await page.route(usageUrl, (route) =>
      route.fulfill({ json: { attempts: [attempts[0]], next: attempts[0].id } }),
    )
    let failOlderPage = true
    await page.route(olderUrl, (route) =>
      failOlderPage
        ? route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
        : route.continue(),
    )
    await page.getByRole('button', { name: '会话选项', exact: true }).click()
    await page.getByRole('menuitem', { name: '模型调用记录', exact: true }).click()
    const more = drawer.getByRole('button', { name: '加载更多' })
    await more.press('Enter')
    await drawer.getByRole('alert').waitFor()
    const back = drawer.getByRole('button', { name: '返回列表', exact: true })
    assert.equal(await back.count(), 1, 'a failed later page still offers the previous page')
    await back.press('Enter')
    await more.press('Enter')
    await drawer.getByRole('alert').waitFor()
    failOlderPage = false
    const [restored] = await Promise.all([
      page.waitForResponse((r) => r.url() === olderUrl && r.ok()),
      drawer.getByRole('button', { name: '重试', exact: true }).press('Enter'),
    ])
    assert.deepEqual(
      (await restored.json()).attempts.map((entry) => entry.id),
      [attempts[1].id],
    )
    await drawer.getByText(/等待重试.*150 ms/).waitFor()
    await back.press('Enter')
    await drawer.getByText(/服务回报的模型.*served-model/).waitFor()
    assert.equal((await json('GET', path + '/model-usage')).attempts.length, attempts.length)
    assert.deepEqual(errors, [])
  },
)

test('execution usage and its cursor follow the accepted attempts when the Node clock moves back', async (t) => {
  const f = await protocolFixture(t)
  const peer = await openPeer(f.endpoint, f.pairing, f.journal.key, {
    capabilities: [chatCapability, modelAttemptsCapability],
  })
  f.closePeers(() => peer.stop())
  const chat = await f.json('POST', '/conversations/assistant')
  const run = await f.json('POST', '/conversations/' + chat.id + '/messages', {
    requestId: randomUUID(),
    text: '核对本次执行的模型调用顺序',
  })
  const command = await peer.receive('command')
  assert.equal(f.journal.admit(f.pairing.binding, command), 'accepted')
  for (const ordinal of [1, 2, 3]) {
    const attemptId = randomUUID()
    const at = new Date(Date.UTC(2026, 0, 1) - ordinal * 1000).toISOString()
    for (const attempt of [
      { phase: 'started', attemptId, ordinal, provider: 'fixture', model: 'test-model', at },
      {
        phase: 'finished',
        attemptId,
        status: 'completed',
        actualModel: 'test-model',
        usage: null,
        at,
      },
    ]) {
      const event = f.journal.append(f.pairing.binding, run.executionId, {
        kind: 'modelAttempt',
        attempt,
      })
      peer.send(event)
      assert.equal((await peer.receive('received')).through, event.seq)
    }
  }
  const root = '/executions/' + run.executionId
  const usage = await f.json('GET', root + '/model-usage')
  assert.deepEqual(
    usage.attempts.map((a) => a.ordinal),
    [3, 2, 1],
  )
  assert.equal((await f.json('GET', root + '/model-diagnostics')).latest.id, usage.attempts[0].id)
  const cursor = root + '/model-usage?before='
  assert.deepEqual(
    (await f.json('GET', cursor + usage.attempts[0].id)).attempts.map((a) => a.ordinal),
    [2, 1],
  )
  assert.deepEqual((await f.json('GET', cursor + usage.attempts[2].id)).attempts, [])
})
