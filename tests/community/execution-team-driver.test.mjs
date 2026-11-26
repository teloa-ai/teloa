import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { answer } from './model-response.mjs'

test(
  'the fixed DSH board records and updates this turn and excludes earlier work on native session resume',
  { timeout: 80000 },
  async (t) => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'teloa-checklist-')))
    const requests = []
    const script = [
      {
        tool: 'team_task_create',
        args: { subject: '核对样例', description: '核对这一轮选中的资料' },
      },
      {
        tool: 'team_task_update',
        args: { task_id: 'task-1', expected_revision: 1, action: 'claim' },
      },
      {
        tool: 'team_task_update',
        args: { task_id: 'task-1', expected_revision: 2, action: 'complete' },
      },
      '已完成本次核对。',
      { tool: 'team_task_list', args: {} },
      {
        tool: 'team_task_update',
        args: { task_id: 'task-1', expected_revision: 3, action: 'claim' },
      },
      '这是另一轮。',
      '合成侧聊回答。',
    ]
    const server = createServer(async (req, res) => {
      const body = []
      for await (const chunk of req) body.push(chunk)
      requests.push(JSON.parse(Buffer.concat(body)))
      answer(res, 'offline-team', script[requests.length - 1] ?? 'unexpected')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      await rm(directory, { recursive: true, force: true })
    })
    const driver = createDshDriver({
      home: join(directory, 'dsh'),
      workspace: directory,
      modelKey: async () => '',
    })
    const base = {
      model: {
        provider: 'openai-compatible',
        name: 'offline-team',
        url: 'http://127.0.0.1:' + server.address().port + '/v1',
        secret: { mode: 'none' },
      },
      conversationId: randomUUID(),
      executionId: randomUUID(),
      text: '请记录并完成这次核对。',
      signal: AbortSignal.timeout(65000),
      onText() {},
      onSession() {},
    }
    let native
    const first = [],
      second = []
    assert.equal(driver.reportsExecutionTeam, true)
    assert.equal(
      await driver({
        ...base,
        onSession: (id) => {
          native = id
        },
        onExecutionTeam: (view) => first.push(view),
      }),
      '已完成本次核对。',
    )
    const result = (index) => requests[index].messages.findLast((m) => m.role === 'tool')?.content
    assert.ok(requests[0].tools.some((item) => item.function.name === 'team_task_create'))
    assert.equal(JSON.parse(result(1)).id, 'task-1')
    assert.equal(JSON.parse(result(2)).status, 'in_progress')
    assert.equal(JSON.parse(result(3)).status, 'completed')
    assert.deepEqual(
      first.at(-1)?.tasks.map((item) => [item.subject, item.ownerName, item.status]),
      [['核对样例', 'lead', 'completed']],
    )
    assert.equal(first.at(-1).members[0].id, 'lead')
    assert.equal(JSON.stringify(first).includes(native), false)
    assert.equal(
      await driver({
        ...base,
        text: '列出这一轮的分工。',
        nativeSessionId: native,
        executionId: randomUUID(),
        onExecutionTeam: (view) => second.push(view),
      }),
      '这是另一轮。',
    )
    assert.deepEqual(JSON.parse(result(5)), [])
    assert.match(result(6), /execution_task_unavailable/)
    assert.ok(second.length && second.every((view) => view.tasks.length === 0))
    assert.equal(
      await driver.answerQuestion({ ...base, executionId: randomUUID() }),
      '合成侧聊回答。',
    )
    assert.deepEqual(requests[7].tools ?? [], [])
    await assert.rejects(
      driver.answerQuestion({ ...base, onExecutionTeam() {} }),
      /invalid_question_context/,
    )
  },
)
