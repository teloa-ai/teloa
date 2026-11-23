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
    const { ctx, api, json, base, endpoint, journal, pairing, closePeers } =
      await protocolFixture(t)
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
    await page.goto(base + '/#conversation=' + conversation.id)
    await page.getByRole('button', { name: '模型调用记录' }).click()
    const drawer = page.getByRole('dialog')
    await drawer.getByRole('heading', { name: 'Teloa 助手' }).waitFor()
    await drawer.getByText(/等待重试.*150 ms/).waitFor()
    await drawer.getByRole('button', { name: '查看执行诊断' }).click()
    await drawer.getByText('synthetic-native-session', { exact: true }).waitFor()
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
    assert.deepEqual(errors, [])
  },
)
