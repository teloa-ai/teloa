import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'

test(
  'past failures stay with their original messages after another reply and an offline reload',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const conversation = (await f.json('POST', '/conversations')).id
    const path = '/conversations/' + conversation
    const peer = await openPeer(f.endpoint, f.pairing, f.journal.key)
    let stopped = false
    f.closePeers(async () => {
      if (!stopped) await peer.stop()
    })
    async function start(text) {
      const run = await f.json('POST', path + '/messages', { requestId: randomUUID(), text })
      const command = await peer.receive('command')
      assert.equal(command.executionId, run.executionId)
      assert.equal(f.journal.admit(f.pairing.binding, command), 'accepted')
      return run
    }
    async function record(run, data) {
      const frame = f.journal.append(f.pairing.binding, run.executionId, data)
      peer.send(frame)
      assert.equal((await peer.receive('received')).through, frame.seq)
    }
    const first = await start('第一条合成问题')
    await record(first, { kind: 'started' })
    await record(first, { kind: 'failed', reason: 'model_rate_limited' })
    const second = await start('第二条合成问题')
    await record(second, { kind: 'started' })
    const privateDetail = 'SYNTHETIC NODE DETAIL FOR THE LOCAL LOG'
    await record(second, { kind: 'failed', reason: privateDetail })
    assert.equal((await f.json('GET', path + '/messages')).latestExecution.reason, null)
    const snapshot = await f.json('POST', '/workbench/subscriptions', {
      conversations: [conversation],
    })
    assert.equal(snapshot.conversations[0].latestExecution.reason, null)

    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#conversation=' + conversation)
    await page.getByText('第二条合成问题', { exact: true }).waitFor()
    const firstRow = page.locator('[data-turn-outcome="' + first.executionId + '"]')
    const secondRow = page.locator('[data-turn-outcome="' + second.executionId + '"]')
    await firstRow.getByText('已限流', { exact: true }).waitFor({ timeout: 10000 })
    const denied = await start('更换模型后的合成问题')
    await record(denied, { kind: 'started' })
    await record(denied, { kind: 'failed', reason: 'model_auth_rejected' })
    const authNotice = '模型提供商拒绝了鉴权。请在「设置 → 模型」核对该提供商的凭据和访问权限。'
    await page.getByText(authNotice, { exact: true }).waitFor()
    const unsettled = await start('此前需要核对的合成问题')
    await record(unsettled, { kind: 'started' })
    peer.send({
      type: 'snapshot',
      executionId: unsettled.executionId,
      state: 'unknown',
      lastSeq: 0,
    })
    await page.getByText('执行结果待核对。', { exact: true }).waitFor()
    const final = await start('最后一条合成问题')
    await record(final, { kind: 'started' })
    await record(final, {
      kind: 'messageCommitted',
      messageId: final.replyMessageId,
      text: '这次已答复。',
    })
    await record(final, { kind: 'completed' })
    await page.getByText('这次已答复。', { exact: true }).waitFor()
    await secondRow.getByText('本次执行失败。', { exact: true }).waitFor()
    const oldReview = page.locator('[data-turn-outcome="' + unsettled.executionId + '"]')
    await oldReview.getByText('执行结果待核对。', { exact: true }).waitFor()
    const settledRead = page.waitForResponse(async (response) => {
      if (!response.ok() || !new URL(response.url()).pathname.endsWith('/turn-outcomes'))
        return false
      const { items } = await response.json().catch(() => ({ items: null }))
      return (
        items?.some((item) => item.executionId === first.executionId) &&
        !items.some((item) => item.executionId === unsettled.executionId)
      )
    })
    await record(unsettled, {
      kind: 'messageCommitted',
      messageId: unsettled.replyMessageId,
      text: '先前那轮的确认结果。',
    })
    await record(unsettled, { kind: 'completed' })
    await settledRead
    await oldReview.waitFor({ state: 'detached' })
    await page.getByText('先前那轮的确认结果。', { exact: true }).waitFor()
    await peer.stop()
    stopped = true
    const outcomesUrl = '**/conversations/' + conversation + '/turn-outcomes?*'
    const other = await f.json('POST', '/conversations')
    let source = 'unavailable'
    const clicked = Promise.withResolvers()
    const refreshing = Promise.withResolvers()
    const denyRead = Promise.withResolvers()
    t.after(denyRead.resolve)
    await page.route(outcomesUrl, async (route) => {
      if (source === 'unavailable') return route.fulfill({ status: 503, json: {} })
      if (source === 'check-again') {
        refreshing.resolve()
        await denyRead.promise
        return route.fulfill({ status: 403, json: {} })
      }
      if (source === 'other') {
        const query = new URL(route.request().url()).search
        const foreign = await f.json('GET', '/conversations/' + other.id + '/turn-outcomes' + query)
        return route.fulfill({ json: foreign })
      }
      await clicked.promise
      return route.continue()
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    const unavailable = page.locator('[data-turn-outcomes-error]')
    await unavailable.waitFor()
    await page.getByText('这次已答复。', { exact: true }).waitFor()
    source = 'other'
    const [foreign] = await Promise.all([
      page.waitForResponse((r) => r.ok() && new URL(r.url()).pathname === path + '/turn-outcomes'),
      page.reload({ waitUntil: 'domcontentloaded' }),
    ])
    assert.equal((await foreign.json()).conversationId, other.id)
    await unavailable.waitFor()
    assert.equal(await page.locator('[data-turn-outcome]').count(), 0)
    const writes = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === path + '/messages')
        writes.push(request.url())
    })
    source = 'original'
    const [recovered] = await Promise.all([
      page.waitForResponse(async (response) => {
        if (!response.ok() || new URL(response.url()).pathname !== path + '/turn-outcomes')
          return false
        const result = await response.json().catch(() => null)
        return result?.conversationId === conversation && result.items?.length === 3
      }),
      unavailable.getByRole('button', { name: '重试' }).click().finally(clicked.resolve),
    ])
    assert.deepEqual(
      (await recovered.json()).items.map((item) => [item.messageId, item.executionId]),
      [first, second, denied].map((run) => [run.inputMessageId, run.executionId]),
    )
    await firstRow.getByText('已限流', { exact: true }).waitFor()
    await secondRow.getByText('本次执行失败。', { exact: true }).waitFor()
    await page
      .locator('[data-turn-outcome="' + denied.executionId + '"]')
      .getByText(authNotice)
      .waitFor()
    source = 'check-again'
    await page.evaluate(() => globalThis.document.dispatchEvent(new Event('visibilitychange')))
    await refreshing.promise
    try {
      assert.equal(await page.getByText(privateDetail, { exact: true }).count(), 0)
      assert.equal(await page.locator('[data-turn-outcome]').count(), 3)
      assert.equal(await firstRow.getByRole('button').count(), 0)
    } finally {
      denyRead.resolve()
    }
    await unavailable.waitFor()
    assert.equal(await page.locator('[data-turn-outcome]').count(), 0)
    assert.deepEqual(writes, [])

    const history = await f.json('GET', path + '/messages')
    assert.equal(history.latestExecution.id, final.executionId)
    assert.equal(history.latestExecution.state, 'completed')
    const range = '?from=' + history.messages[0].cursor + '&through=' + history.cursor
    const suffix = '/turn-outcomes' + range
    const result = await f.json('GET', path + suffix)
    assert.deepEqual(
      result.items.map((v) => [v.messageId, v.executionId, v.state, v.reason]),
      [
        [history.messages[0].id, first.executionId, 'failed', 'model_rate_limited'],
        [history.messages[1].id, second.executionId, 'failed', null],
        [denied.inputMessageId, denied.executionId, 'failed', 'model_auth_rejected'],
      ],
    )
    assert.equal(result.next, null)
    assert.ok(!JSON.stringify(result).includes(privateDetail))
    assert.equal((await f.api('GET', path + suffix, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + suffix + '&asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', path + suffix + '&after=invalid')).status, 400)
    assert.deepEqual((await f.json('GET', '/conversations/' + other.id + suffix)).items, [])
    assert.deepEqual(
      (await f.json('GET', path + '/messages')).messages.map((m) => m.id),
      history.messages.map((m) => m.id),
    )
  },
)

test('turn outcomes page in message order and exclude hidden conversations', async (t) => {
  const f = await protocolFixture(t)
  const { id } = await f.json('POST', '/conversations')
  const { rows } = await f.ctx.database.pool.query(
    `WITH inputs AS (
       INSERT INTO conversation_messages(id,conversation_id,role,body,execution_id)
       SELECT gen_random_uuid(),$1,'user','Synthetic question '||n,gen_random_uuid() FROM generate_series(1,66) n
       RETURNING id,sequence,execution_id
     ), runs AS (
       INSERT INTO executions(id,conversation_id,input_id,request_id,reply_id,node_id,state,review_reason)
       SELECT execution_id,$1,id,gen_random_uuid(),gen_random_uuid(),$2,
              CASE WHEN sequence=(SELECT max(sequence) FROM inputs) THEN 'completed' ELSE 'failed' END,
              'model_output_limit' FROM inputs
     )
     SELECT id,sequence::text AS cursor FROM inputs ORDER BY sequence`,
    [id, f.pairing.binding.nodeId],
  )
  const path = '/conversations/' + id + '/turn-outcomes'
  const query = '?from=' + rows[0].cursor + '&through=' + rows.at(-1).cursor
  const first = await f.json('GET', path + query)
  const final = await f.json('GET', path + query + '&after=' + first.next)
  assert.equal(first.items.length, 64)
  assert.equal(first.next, rows[63].cursor)
  assert.equal(final.next, null)
  const items = [...first.items, ...final.items]
  assert.deepEqual(
    items.map((item) => item.messageId),
    rows.slice(0, -1).map((m) => m.id),
  )
  assert.ok(items.every((item) => item.reason === 'model_output_limit'))
  const bounded = await f.json(
    'GET',
    path + '?from=' + rows[10].cursor + '&through=' + rows[12].cursor,
  )
  assert.deepEqual(
    bounded.items.map((item) => item.messageId),
    rows.slice(10, 13).map((m) => m.id),
  )
  assert.equal(
    (await f.api('GET', path + '?from=' + rows[5].cursor + '&through=' + rows[3].cursor)).status,
    400,
  )
  const hidden = await f.ctx.database.pool.query(
    'INSERT INTO conversations(id,owner_id,workspace_id,is_side) SELECT gen_random_uuid(),owner_id,workspace_id,true FROM conversations WHERE id=$1 RETURNING id',
    [id],
  )
  assert.equal(
    (await f.api('GET', '/conversations/' + hidden.rows[0].id + '/turn-outcomes' + query)).status,
    404,
  )
})
