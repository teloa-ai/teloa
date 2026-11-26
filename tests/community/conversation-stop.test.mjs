import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

const messages = (id) => '/conversations/' + id + '/messages'
const stop = (conversation, execution) =>
  '/conversations/' + conversation + '/executions/' + execution + '/stop'
const executionState = (f, id) => f.json('GET', '/executions/' + id)
const submit = (f, id, text) => f.json('POST', messages(id), { requestId: randomUUID(), text })

// The sidebar sometimes opens an attention-only stream before the conversation has loaded.
function conversationStream(page, origin, conversationId) {
  const subscription = page
    .waitForResponse((response) => {
      const request = response.request()
      return (
        response.url() === origin + '/workbench/subscriptions' &&
        response.ok() &&
        request.method() === 'POST' &&
        request.postDataJSON().conversations.includes(conversationId)
      )
    })
    .then((response) => response.json())
  return page.waitForResponse(async (response) => {
    const url = new URL(response.url())
    return (
      url.origin === origin &&
      url.pathname === '/workbench/events' &&
      response.ok() &&
      url.searchParams.get('subscription') === (await subscription).subscriptionId
    )
  })
}

test(
  'a recorded but undispatched reply is cancelled locally and a Node without the original journal leaves a delivered reply for review',
  { timeout: 70000 },
  async (t) => {
    const f = await protocolFixture(t)
    const peer = await openPeer(f.endpoint, f.pairing, f.journal.key)
    const release = Promise.withResolvers()
    const original = f.ctx.nodes.dispatch.bind(f.ctx.nodes)
    f.closePeers(async () => {
      release.resolve()
      await peer.stop()
    })
    const conversation = (await f.json('POST', '/conversations/assistant')).id
    const stored = Promise.withResolvers()
    let first = true
    f.ctx.nodes.dispatch = async (node, id) => {
      if (first) {
        first = false
        stored.resolve(id)
        await release.promise
      }
      return original(node, id)
    }
    const send = submit(f, conversation, '尚未送出的巡检')
    const id = await stored.promise
    const stopped = await f.json('POST', stop(conversation, id), {})
    assert.equal(stopped.state, 'cancelled')
    release.resolve()
    assert.equal((await send).executionId, id)
    const second = await submit(f, conversation, '已送到节点的巡检')
    const command = await peer.receive('command')
    assert.equal(command.executionId, second.executionId)
    const received = await f.json('POST', stop(conversation, second.executionId), {})
    assert.equal((await peer.receive('reconcile')).executionId, second.executionId)
    peer.send({ type: 'snapshot', executionId: second.executionId, state: 'unknown', lastSeq: 0 })
    const unresolved = await until(
      () => executionState(f, second.executionId),
      (v) => v.state === 'needs-review',
      'original journal missing',
    )
    assert.equal(unresolved.reviewReason, 'node_history_unavailable')
    const repeat = await f.json('POST', stop(conversation, second.executionId), {})
    assert.equal(repeat.commandId, received.commandId)
    assert.equal(repeat.state, 'needs-review')
    assert.equal((await peer.receive('reconcile')).executionId, second.executionId)
    assert.deepEqual(
      (await f.json('GET', messages(conversation))).messages.map((m) => m.role),
      ['user', 'user'],
    )

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({ locale: 'fr' })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    const progress = f.base + '/conversations/' + conversation + '/work'
    await page.route(progress, (route) =>
      route.fulfill({ status: 503, json: { error: 'progress_temporarily_unavailable' } }),
    )
    await page.goto(f.base + '/#conversation=' + conversation, { waitUntil: 'domcontentloaded' })
    const notice = page.getByRole('status')
    await notice
      .getByText('Impossible de confirmer le résultat de la requête. Consultez la conversation.', {
        exact: true,
      })
      .waitFor()
    const review = notice.getByText('Le résultat de cette exécution reste à vérifier.', {
      exact: true,
    })
    await review.waitFor()
    await page.unroute(progress)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await review.waitFor()
    await page
      .locator('[data-turn-outcome="' + id + '"]')
      .getByText('L’exécution a été annulée.', { exact: true })
      .waitFor()
    const saved = await f.json('GET', messages(conversation))
    assert.equal(saved.latestExecution.id, second.executionId)
    assert.equal(saved.latestExecution.state, 'needs-review')
    assert.equal(saved.messages.length, 2)
    const outcomes = await f.json(
      'GET',
      '/conversations/' +
        conversation +
        '/turn-outcomes?from=' +
        saved.messages[0].cursor +
        '&through=' +
        saved.cursor,
    )
    assert.deepEqual(
      outcomes.items.map((item) => [item.messageId, item.executionId, item.state, item.reason]),
      [
        [saved.messages[0].id, id, 'cancelled', null],
        [saved.messages[1].id, second.executionId, 'needs-review', null],
      ],
    )
  },
)

test(
  'stopping an employee dialogue reaches only its bound team Node and preserves the assistant conversation',
  { timeout: 70000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const started = Promise.withResolvers()
    const team = await f.staff('合成巡检组', {
      driver: async (turn) => {
        started.resolve()
        await new Promise((done) => turn.signal.addEventListener('abort', done, { once: true }))
        turn.signal.throwIfAborted()
      },
    })
    const conversation = (await f.open(team)).id
    const assistant = (await f.json('POST', '/conversations/assistant')).id
    const run = await submit(f, conversation, '检查设备')
    await started.promise
    assert.equal(run.nodeId, team.node)
    assert.equal((await f.api('POST', stop(assistant, run.executionId), {})).status, 404)
    await f.json('POST', stop(conversation, run.executionId), {})
    await until(
      () => executionState(f, run.executionId),
      (r) => r.state === 'cancelled',
      'employee acknowledged stop',
    )
    assert.equal((await f.json('GET', messages(assistant))).messages.length, 0)
    assert.equal(f.privateRuns.length, 0)
  },
)

test(
  'a stop requested while offline is scoped, reuses its command and keeps the original final event when completion wins',
  { timeout: 75000 },
  async (t) => {
    const f = await protocolFixture(t)
    const connect = () => openPeer(f.endpoint, f.pairing, f.journal.key)
    let peer = await connect()
    f.closePeers(async () => {
      await peer?.stop()
    })
    const conversation = (await f.json('POST', '/conversations/assistant')).id
    const other = (await f.json('POST', '/conversations', {})).id
    const run = await submit(f, conversation, '合成设备检查')
    const first = await peer.receive('command')
    assert.equal(f.journal.admit(f.pairing.binding, first), 'accepted')
    const event = (data) => f.journal.append(f.pairing.binding, run.executionId, data)
    peer.send(event({ kind: 'started' }))
    await peer.receive('received')
    await peer.stop()
    peer = undefined
    const path = stop(conversation, run.executionId)
    assert.equal((await f.api('POST', path, {}, '')).status, 401)
    assert.equal((await f.api('POST', path + '?asEmployee=' + randomUUID(), {})).status, 403)
    assert.equal((await f.api('POST', stop(other, run.executionId), {})).status, 404)
    const pending = await Promise.all([f.json('POST', path, {}), f.json('POST', path, {})])
    assert.deepEqual(pending[0], pending[1])
    assert.equal(pending[0].state, 'running')
    assert.ok(pending[0].commandId)
    assert.deepEqual((await f.json('GET', messages(conversation))).stopTarget, {
      executionId: run.executionId,
      requested: true,
    })
    const snapshot = () => f.journal.snapshot(f.pairing.binding, run.executionId)
    async function reconnect() {
      peer = await connect()
      assert.equal((await peer.receive('reconcile')).executionId, run.executionId)
      peer.send(snapshot())
      const cmd = await peer.receive('command')
      assert.equal(cmd.action.kind, 'cancel')
      assert.equal(cmd.commandId, pending[0].commandId)
      return cmd
    }
    const cmd = await reconnect()
    assert.equal(f.journal.admit(f.pairing.binding, cmd), 'accepted')
    await peer.stop()
    peer = undefined
    const replay = await reconnect()
    assert.deepEqual(replay, cmd)
    assert.equal(f.journal.admit(f.pairing.binding, replay), 'duplicate')
    peer.send({
      type: 'ack',
      commandId: replay.commandId,
      executionId: run.executionId,
      status: 'duplicate',
    })
    const acknowledged = await until(
      () => executionState(f, run.executionId),
      (v) => v.stopReceipt === 'duplicate',
      'Node acknowledged the same stop command',
    )
    assert.equal(acknowledged.state, 'running')
    const final = event({
      kind: 'messageCommitted',
      messageId: run.replyMessageId,
      text: '已完成的合成检查',
    })
    const completed = event({ kind: 'completed' })
    for (const frame of [final, completed, completed]) {
      peer.send(frame)
      await peer.receive('received')
    }
    assert.equal((await f.json('POST', path, {})).state, 'completed')
    const after = await f.json('GET', messages(conversation))
    assert.equal(after.stopTarget, undefined)
    assert.deepEqual(
      after.messages.map((m) => m.body),
      ['合成设备检查', '已完成的合成检查'],
    )
  },
)

test(
  'Firefox stops the identified active reply, recovers a lost receipt and keeps a queued draft for its own turn',
  { timeout: 110000 },
  async (t) => {
    const f = await protocolFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const aborted = Promise.withResolvers(),
      finish = Promise.withResolvers()
    const inputs = []
    const offlineStarted = Promise.withResolvers()
    const local = new TeloaNode(f.journal, f.pairing, async (turn) => {
      inputs.push(turn.text)
      if (inputs.length === 1) {
        turn.onText('测量进行中')
        await new Promise((done) => turn.signal.addEventListener('abort', done, { once: true }))
        aborted.resolve()
        await finish.promise
        turn.signal.throwIfAborted()
      }
      if (inputs.length === 3) {
        turn.onText('等待快捷键核对')
        await new Promise((done) => turn.signal.addEventListener('abort', done, { once: true }))
        turn.signal.throwIfAborted()
      }
      if (inputs.length === 4) {
        turn.onText('仅在连接中投递的预览')
        offlineStarted.resolve()
        await new Promise((done) => turn.signal.addEventListener('abort', done, { once: true }))
        turn.signal.throwIfAborted()
      }
      return '下一次检查已完成'
    })
    const connected = local.connect(f.endpoint)
    let browser
    f.closePeers(async () => {
      finish.resolve()
      await browser?.close()
      await local.stop()
      await connected
    })
    browser = await firefox.launch()
    const context = await browser.newContext({ locale: 'zh-CN' })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const id = (await f.json('POST', '/conversations/assistant')).id
    const firstStream = conversationStream(page, f.base, id)
    await page.goto(f.base + '/#conversation=' + id)
    const editor = page.locator('[data-composer-card] [contenteditable=true]')
    await editor.fill('第一次合成检查')
    await firstStream
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.getByText('测量进行中', { exact: true }).waitFor()
    const current = (await f.json('GET', messages(id))).stopTarget
    assert.ok(current)
    // A newer input exists while the first job is running. The stop button must keep targeting the first.
    const secondReceiptLost = f.dropNextResponse('POST', messages(id))
    await editor.fill('第二次合成检查')
    await page.getByRole('button', { name: '发送消息' }).click()
    assert.equal(await secondReceiptLost, 200)
    await page.locator('[data-message-id]').getByText('第二次合成检查', { exact: true }).waitFor()
    await page.reload()
    await page.waitForFunction(() => {
      const input = globalThis.document.querySelector('[data-composer-card] [contenteditable=true]')
      return input && input.textContent.trim() === ''
    })
    assert.deepEqual((await f.json('GET', messages(id))).stopTarget, current)
    const stopped = f.dropNextResponse('POST', stop(id, current.executionId))
    const button = page.getByRole('button', { name: '停止生成' })
    await button.focus()
    await page.keyboard.press('Enter')
    assert.equal(await stopped, 200)
    await aborted.promise
    await page.getByRole('status').filter({ hasText: '已请求中断' }).waitFor()
    const requested = await executionState(f, current.executionId)
    assert.equal(requested.state, 'running')
    assert.ok(requested.stopCommandId)
    const reconnected = conversationStream(page, f.base, id)
    await page.reload()
    await page.getByText('已请求中断', { exact: true }).waitFor()
    assert.equal(await button.isDisabled(), true)
    finish.resolve()
    await page.getByText('下一次检查已完成', { exact: true }).waitFor()
    await page.getByText('测量进行中', { exact: true }).waitFor({ state: 'hidden' })
    assert.equal((await executionState(f, current.executionId)).state, 'cancelled')
    const final = await f.json('GET', messages(id))
    assert.deepEqual(
      final.messages.map((m) => m.body),
      ['第一次合成检查', '第二次合成检查', '下一次检查已完成'],
    )
    assert.equal(
      (await f.json('POST', stop(id, current.executionId), {})).commandId,
      requested.stopCommandId,
    )
    assert.equal(inputs.length, 2)
    await reconnected
    await editor.fill('第三次合成检查')
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.getByText('等待快捷键核对', { exact: true }).waitFor()
    const third = (await f.json('GET', messages(id))).stopTarget.executionId
    const gestures = []
    page.on('request', (req) => {
      if (req.url().endsWith(stop(id, third))) gestures.push(req.method())
    })
    await editor.focus()
    await page.keyboard.down('Escape')
    await page.keyboard.down('Escape')
    await page.keyboard.up('Escape')
    await button.focus()
    await page.keyboard.press('Escape')
    await editor.focus()
    await page.keyboard.press('Escape')
    assert.equal((await executionState(f, third)).state, 'running')
    assert.equal(gestures.length, 0)
    // A focus change clears the partial sequence. Only two fresh physical presses may stop this turn.
    await button.focus()
    await editor.focus()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await until(
      () => executionState(f, third),
      (run) => run.state === 'cancelled',
      'two independent Esc presses in the same input',
    )
    assert.deepEqual(gestures, ['POST'])
    // Ordinary HTTP can still resolve the running execution when the preview stream is unavailable.
    await page.route('**/workbench/events?*', (route) => route.abort())
    await page.reload()
    await editor.fill('事件流断开时停止')
    await page.getByRole('button', { name: '发送消息' }).click()
    await offlineStarted.promise
    const fourth = (await f.json('GET', messages(id))).stopTarget.executionId
    await button.click()
    await until(
      () => executionState(f, fourth),
      (run) => run.state === 'cancelled',
      'ordinary HTTP stop',
    )
    assert.equal(await page.getByText('仅在连接中投递的预览', { exact: true }).count(), 0)
    assert.equal(inputs.length, 4)
    assert.deepEqual(errors, [])
  },
)
