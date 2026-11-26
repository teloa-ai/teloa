import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { chatCapability, questionCapability } from '../../packages/teloa/protocol/lib/node/index.js'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'

const diagnostic = 'Synthetic diagnostic for the local Node log only'

test('a failed Node receipt has the same public reason on direct reads, duplicate submissions and private side questions', async (t) => {
  const f = await protocolFixture(t)
  const peer = await openPeer(f.endpoint, f.pairing, f.journal.key, {
    capabilities: [chatCapability, questionCapability],
  })
  f.closePeers(() => peer.stop())
  const root = '/conversations/' + (await f.json('POST', '/conversations')).id
  async function fail(endpoint, text, reason) {
    const input = { requestId: randomUUID(), text }
    const run = await f.json('POST', endpoint, input)
    const command = await peer.receive('command')
    assert.equal(command.executionId, run.executionId)
    assert.equal(f.journal.admit(f.pairing.binding, command), 'accepted')
    for (const data of [{ kind: 'started' }, { kind: 'failed', reason }]) {
      const frame = f.journal.append(f.pairing.binding, run.executionId, data)
      peer.send(frame)
      assert.equal((await peer.receive('received')).through, frame.seq)
    }
    return { run, retry: () => f.json('POST', endpoint, input) }
  }
  const main = await fail(root + '/messages', '选定的合成片段', diagnostic)
  const list = root + '/side-chats'
  const side = await f.json('POST', list, {
    requestId: randomUUID(),
    source: { kind: 'message', messageId: main.run.inputMessageId },
    quote: '合成片段',
  })
  const thread = list + '/' + side.id
  for (const reason of ['model_rate_limited', diagnostic]) {
    const ask = await fail(thread + '/questions', '同一片段的私人问题', reason)
    const history = await f.json('GET', thread)
    const retry = await ask.retry()
    const visibleReason = reason === diagnostic ? null : reason
    assert.deepEqual(history.latest, {
      id: ask.run.executionId,
      state: 'failed',
      reason: visibleReason,
    })
    assert.equal(retry.executionId, ask.run.executionId)
    assert.equal(retry.reviewReason, visibleReason)
    assert.equal(JSON.stringify([history, retry]).includes(diagnostic), false)
  }
  const direct = await f.json('GET', '/executions/' + main.run.executionId)
  assert.equal(direct.state, 'failed')
  assert.equal(direct.reviewReason, null)
  const retry = await main.retry()
  assert.equal(retry.executionId, main.run.executionId)
  assert.equal(retry.reviewReason, null)
  assert.equal((await f.json('GET', root + '/messages')).messages.length, 1)
})

test(
  'the task drawer and its work budget expose public failure codes for existing issued turns',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const staff = await f.staff('资料检查组', {
      driver: async (turn) => {
        if (turn.text.includes('\nWork context: ')) throw Error('Synthetic incomplete job')
        return '选此消息交办'
      },
    })
    const chat = await f.open(staff)
    const source = (await f.send(chat.id, '核对合成编号')).reply
    const { taskId } = await f.json(
      'POST',
      '/conversations/' + chat.id + '/messages/' + source.id + '/tasks',
      {
        requestId: randomUUID(),
        title: '核对合成编号',
        goal: '核对原记录',
        criteria: '给出核对结果',
      },
    )
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    t.after(() => worker.close())
    const path = '/api/work/tasks/' + taskId + '/executions'
    const controls = '/api/teams/' + staff.team.id + '/assignments/' + taskId + '/runs'
    const failed = await until(
      () => f.json('GET', path).then((v) => v.items[0]),
      (r) => r?.state === 'failed',
      'issued employee turn failed',
    )
    assert.equal(failed.reason, 'assigned_work_incomplete')
    assert.equal((await f.json('GET', controls)).turns[0].reason, failed.reason)
    // Older Nodes could submit arbitrary diagnostic text. Both stored projections exist in deployed data.
    await f.ctx.database.transaction(async (c) => {
      await c.query('UPDATE executions SET review_reason=$2 WHERE id=$1', [failed.id, diagnostic])
      await c.query('UPDATE work_turns SET reason=$2 WHERE execution_id=$1', [
        failed.id,
        diagnostic,
      ])
    })
    const rows = await f.json('GET', path),
      turns = await f.json('GET', controls)
    assert.equal(rows.items[0].reason, null)
    assert.equal(turns.turns[0].reason, null)
    assert.equal(JSON.stringify([rows, turns]).includes(diagnostic), false)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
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
    await page.goto(f.base + '/#tasks?item=' + taskId + '&section=executions', {
      waitUntil: 'domcontentloaded',
    })
    await page.locator('[data-execution-id="' + failed.id + '"]').click()
    const detail = page.locator('[data-execution-detail="' + failed.id + '"]')
    await detail.getByText('失败', { exact: true }).first().waitFor()
    assert.equal((await detail.innerText()).includes(diagnostic), false)
    assert.equal((await f.json('GET', path)).items.length, 1)
  },
)
