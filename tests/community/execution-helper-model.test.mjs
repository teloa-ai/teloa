import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { answer } from './model-response.mjs'

async function fixture(t, next) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'teloa-native-helper-')))
  const requests = []
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const input = JSON.parse(Buffer.concat(parts))
    requests.push(input)
    const response = await next(requests.length, input, res)
    if (!res.destroyed)
      answer(res, input.model, response, {
        prompt_tokens: 5,
        completion_tokens: 2,
        total_tokens: 7,
      })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
    await rm(dir, { recursive: true, force: true })
  })
  const views = [],
    attempts = [],
    totals = []
  const driver = createDshDriver({
    home: join(dir, 'native'),
    workspace: dir,
    modelKey: async () => '',
  })
  const turn = {
    conversationId: randomUUID(),
    executionId: randomUUID(),
    text: 'PARENT_ONLY_SYNTHETIC_NOTE',
    signal: AbortSignal.timeout(40000),
    environmentTools: ['read-files'],
    model: {
      provider: 'openai-compatible',
      name: 'same-model',
      url: 'http://127.0.0.1:' + server.address().port + '/v1',
      secret: { mode: 'none' },
    },
    onText() {},
    onSession() {},
    onExecutionTeam(view) {
      views.push(view)
    },
    onModelAttempt(value) {
      attempts.push(value)
    },
    onUsage(value) {
      totals.push(value)
    },
  }
  return { dir, requests, views, attempts, totals, driver, turn }
}

test(
  'a real DSH execution helper receives the current read grant and model, and returns its result to the parent under one output reservation',
  { timeout: 50000 },
  async (t) => {
    const f = await fixture(
      t,
      (n) =>
        [
          {
            tool: 'team_task_create',
            args: { subject: '样本核对', description: '核对公开编号。' },
          },
          {
            tool: 'spawn_teammate',
            args: {
              name: '校稿员',
              prompt: 'CHILD_SYNTHETIC_TASK: read sample.txt',
              task_id: 'task-1',
            },
          },
          { tool: 'read', args: { file_path: 'sample.txt' } },
          '样本编号 SAMPLE-07。',
          {
            tool: 'team_task_update',
            args: { task_id: 'task-1', expected_revision: 2, action: 'complete' },
          },
          '已汇总本次核对。',
        ][n - 1] ?? 'unexpected',
    )
    await writeFile(join(f.dir, 'sample.txt'), 'SAMPLE-07')
    assert.equal(await f.driver({ ...f.turn, maxOutputTokens: 16 }), '已汇总本次核对。')
    assert.equal(f.requests.length, 6)
    const toolNames = (request) => request.tools.map((t) => t.function.name)
    const returned = (index) =>
      f.requests[index].messages.findLast((m) => m.role === 'tool')?.content
    assert.ok(toolNames(f.requests[1]).includes('spawn_teammate'))
    assert.ok(toolNames(f.requests[2]).includes('read'))
    for (const denied of ['spawn_teammate', 'team_task_create', 'write', 'bash', 'pwsh'])
      assert.equal(toolNames(f.requests[2]).includes(denied), false)
    assert.match(JSON.stringify(f.requests[2].messages), /CHILD_SYNTHETIC_TASK/)
    assert.doesNotMatch(JSON.stringify(f.requests[2].messages), /PARENT_ONLY_SYNTHETIC_NOTE/)
    assert.match(returned(3), /SAMPLE-07/)
    assert.equal(JSON.parse(returned(4)).answer, '样本编号 SAMPLE-07。')
    assert.ok(f.requests.every((r) => r.model === 'same-model'))
    assert.deepEqual(
      f.requests.map((r) => r.max_tokens ?? r.max_completion_tokens),
      [16, 14, 12, 10, 8, 6],
    )
    assert.equal(f.attempts.filter((a) => a.phase === 'finished').length, 6)
    assert.deepEqual(f.totals, [{ input: 30, output: 12 }])
    const final = f.views.at(-1)
    assert.deepEqual(
      final.members.find((m) => m.id === 'member-1'),
      { id: 'member-1', name: '校稿员', status: 'inactive' },
    )
    assert.equal(final.tasks[0].ownerName, '校稿员')
    assert.equal(final.tasks[0].status, 'completed')
    assert.doesNotMatch(
      JSON.stringify(f.views),
      /CHILD_SYNTHETIC_TASK|PARENT_ONLY_SYNTHETIC_NOTE|SAMPLE-07/,
    )
  },
)

test(
  'a spent output reservation prevents another request before the model endpoint or accounting sees it',
  { timeout: 50000 },
  async (t) => {
    const f = await fixture(t, () => ({ tool: 'team_task_list', args: {} }))
    await assert.rejects(f.driver({ ...f.turn, maxOutputTokens: 2 }), /model_output_limit/)
    assert.equal(f.requests.length, 1)
    assert.equal(f.attempts.filter((a) => a.phase === 'started').length, 1)
    assert.deepEqual(f.totals, [{ input: 5, output: 2 }])
  },
)

test(
  'stopping the original execution closes its active helper request and sends no further model request',
  { timeout: 30000 },
  async (t) => {
    const started = Promise.withResolvers(),
      closed = Promise.withResolvers(),
      finish = Promise.withResolvers()
    const stop = new AbortController()
    const f = await fixture(t, (n, _input, response) => {
      if (n === 1)
        return { tool: 'spawn_teammate', args: { name: '校对员', prompt: '核对一份公开样本。' } }
      response.once('close', closed.resolve)
      started.resolve()
      return finish.promise
    })
    try {
      const result = f.driver({ ...f.turn, signal: stop.signal })
      const stopped = assert.rejects(result, { name: 'AbortError' })
      await started.promise
      stop.abort()
      await Promise.all([stopped, closed.promise])
      assert.equal(f.requests.length, 2)
      assert.equal(f.attempts.filter((attempt) => attempt.phase === 'started').length, 2)
    } finally {
      stop.abort()
      finish.resolve('已结束。')
    }
  },
)
