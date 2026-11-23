import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'

test(
  'fixed DSH repeats only the limited provider request after a successful tool and reports the individual attempts',
  { timeout: 60000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'teloa-model-retry-'))
    const times = [],
      tools = []
    let mode = 'tool'
    const server = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      assert.equal(body.model, 'fixture')
      assert.equal(body.stream, true)
      times.push(performance.now())
      if (mode === 'lost') {
        res.destroy()
        return
      }
      if (
        mode === 'unauthorized' ||
        mode === 'limited' ||
        (mode === 'tool' && times.length === 2)
      ) {
        const code = mode === 'unauthorized' ? 401 : 429
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            error: {
              message: code === 401 ? 'Invalid key' : 'Rate limit exceeded',
              type: 'synthetic',
            },
          }),
        )
        return
      }
      const needTool = times.length === 1 && mode === 'tool'
      const delta = needTool
        ? {
            role: 'assistant',
            tool_calls: [
              {
                id: 'synthetic-ref',
                index: 0,
                type: 'function',
                function: { name: 'teloa_material_references', arguments: '{}' },
              },
            ],
          }
        : { role: 'assistant', content: 'Synthetic answer.' }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (extra) =>
        res.write(
          'data: ' +
            JSON.stringify({
              id: 'synthetic',
              created: 1,
              object: 'chat.completion.chunk',
              model: 'served-fixture',
              ...extra,
            }) +
            '\n\n',
        )
      send({ choices: [{ index: 0, delta, finish_reason: null }] })
      send({ choices: [{ index: 0, delta: {}, finish_reason: needTool ? 'tool_calls' : 'stop' }] })
      if (mode !== 'missing')
        send({
          choices: [],
          usage: {
            prompt_tokens: 12,
            completion_tokens: 3,
            total_tokens: 15,
            prompt_tokens_details: { cached_tokens: 2 },
          },
        })
      res.end('data: [DONE]\n\n')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      await rm(home, { recursive: true, force: true })
    })
    const driver = createDshDriver({
      home,
      workspace: home,
      modelKey: () => {
        throw Error('unexpected bootstrap model')
      },
    })
    async function run(maxRetries, facts) {
      return driver({
        executionId: randomUUID(),
        conversationId: randomUUID(),
        text: 'Read the synthetic reference when requested.',
        model: {
          name: 'fixture',
          provider: 'openai-compatible',
          url: 'http://127.0.0.1:' + server.address().port + '/v1',
          secret: { mode: 'none' },
        },
        materials: {
          canEdit: false,
          async call(cmd) {
            tools.push(cmd.kind)
            return { kind: 'references', references: [] }
          },
        },
        backoff: { maxRetries, initialDelayMs: 150, maxDelayMs: 200 },
        signal: AbortSignal.timeout(20000),
        onSession: () => {},
        onText: () => {},
        onModelAttempt: (fact) => facts.push(fact),
      })
    }
    const facts = []
    assert.equal(await run(1, facts), 'Synthetic answer.')
    assert.deepEqual(tools, ['references'])
    assert.deepEqual(
      facts.filter((f) => f.phase === 'started').map((f) => f.ordinal),
      [1, 2, 3],
    )
    const settled = facts.filter((f) => f.phase === 'finished')
    assert.deepEqual(
      settled.map((f) => f.status),
      ['completed', 'rate-limited', 'completed'],
    )
    assert.equal(settled[1].usage, null)
    assert.deepEqual(settled[2].usage, { input: 12, output: 3, cacheRead: 2 })
    assert.equal(settled[2].actualModel, 'served-fixture')
    const retry = facts.find((f) => f.phase === 'retry-scheduled')
    assert.equal(retry.attemptId, settled[1].attemptId)
    assert.equal(retry.delayMs, 150)
    assert.ok(times[2] - times[1] >= 140)
    for (const [scenario, retries, want, status] of [
      ['limited', 0, 1, 'rate-limited'],
      ['unauthorized', 2, 1, 'configuration-error'],
      ['lost', 2, 1, 'uncertain'],
      ['limited', 2, 3, 'rate-limited'],
    ]) {
      mode = scenario
      times.length = 0
      const seen = []
      await assert.rejects(run(retries, seen))
      assert.equal(times.length, want, scenario)
      assert.deepEqual(
        seen.filter((f) => f.phase === 'finished').map((f) => f.status),
        Array(want).fill(status),
      )
      if (want === 3)
        assert.deepEqual(
          seen.filter((f) => f.phase === 'retry-scheduled').map((f) => f.delayMs),
          [150, 200],
        )
    }
    mode = 'missing'
    times.length = 0
    const missing = []
    assert.equal(await run(0, missing), 'Synthetic answer.')
    assert.equal(missing.find((f) => f.phase === 'finished').usage, null)
  },
)
