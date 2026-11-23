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
  'pinned DSH uses only the employee model route and reports measured usage',
  { timeout: 45000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'teloa-team-model-')),
      token = randomUUID(),
      calls = [],
      outputLimits = [],
      materialTools = []
    const server = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const input = JSON.parse(Buffer.concat(chunks).toString())
      const authorized =
        input.model === 'keyless-local'
          ? !Object.hasOwn(req.headers, 'authorization')
          : req.headers.authorization === 'Bearer ' + token
      materialTools.push(
        (input.tools ?? [])
          .map((tool) => tool.function.name)
          .filter((name) => name.startsWith('teloa_material_'))
          .sort(),
      )
      outputLimits.push(input.max_completion_tokens ?? input.max_tokens ?? null)
      calls.push({ url: req.url, authorized, model: input.model })
      if (req.url !== '/v1/chat/completions' || !authorized) {
        res.writeHead(400)
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
      const base = {
        id: 'synthetic-reply',
        object: 'chat.completion.chunk',
        created: 1,
        model: input.model,
      }
      for (const [delta, finish] of [
        [{ role: 'assistant', content: 'Synthetic reply.' }, null],
        [{}, 'stop'],
      ])
        res.write(
          'data: ' +
            JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] }) +
            '\n\n',
        )
      if (input.model === 'missing-measurements') {
        res.end('data: [DONE]\n\n')
        return
      }
      res.end(
        'data: ' +
          JSON.stringify({
            ...base,
            choices: [],
            usage: {
              prompt_tokens: 13,
              completion_tokens: 3,
              total_tokens: 16,
              ...(input.model === 'keyless-local'
                ? { prompt_tokens_details: { cached_tokens: 7 } }
                : {}),
            },
          }) +
          '\n\ndata: [DONE]\n\n',
      )
    })
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      await rm(home, { recursive: true, force: true })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const model = {
      provider: 'openai-compatible',
      name: 'fixture-employee',
      url: 'http://127.0.0.1:' + server.address().port + '/v1',
      secret: { mode: 'value', value: token },
    }
    const driver = createDshDriver({
      home,
      workspace: home,
      modelKey: () => {
        throw new Error('Team model used assistant credential')
      },
    })
    const fragments = [],
      usage = [],
      sessions = []
    const result = await driver({
      executionId: randomUUID(),
      conversationId: randomUUID(),
      text: 'Return one synthetic observation.',
      signal: AbortSignal.timeout(30000),
      model,
      onSession: (id) => sessions.push(id),
      onText: (text) => fragments.push(text),
      onUsage: (value) => usage.push(value),
    })
    assert.equal(result.trim(), 'Synthetic reply.')
    assert.equal(sessions.length, 1)
    assert.match(fragments.join(''), /Synthetic reply/)
    assert.deepEqual(usage, [{ input: 13, output: 3 }])
    assert.deepEqual(calls, [
      { url: '/v1/chat/completions', authorized: true, model: 'fixture-employee' },
    ])
    const keylessUsage = []
    const keyless = { ...model, name: 'keyless-local', secret: { mode: 'none' } }
    const reply = await driver({
      executionId: randomUUID(),
      conversationId: randomUUID(),
      text: 'Check local access.',
      signal: AbortSignal.timeout(12000),
      model: keyless,
      materials: {
        canEdit: false,
        call: async () => {
          throw Error('No material requested')
        },
      },
      maxOutputTokens: 73,
      onUsage: (value) => keylessUsage.push(value),
      onSession: () => {},
      onText: () => {},
    }).catch((error) => {
      assert.deepEqual(calls.slice(1), [
        { url: '/v1/chat/completions', authorized: true, model: 'keyless-local' },
      ])
      throw error
    })
    assert.equal(reply.trim(), 'Synthetic reply.')
    assert.deepEqual(keylessUsage, [{ input: 13, output: 3, cacheRead: 7 }])
    assert.equal(outputLimits[1], 73)
    assert.deepEqual(materialTools[0], [])
    assert.deepEqual(
      materialTools[1],
      ['list', 'read', 'references', 'search'].map((k) => 'teloa_material_' + k),
    )
    assert.deepEqual(calls.slice(1), [
      { url: '/v1/chat/completions', authorized: true, model: 'keyless-local' },
    ])
    const unknown = []
    await driver({
      executionId: randomUUID(),
      conversationId: randomUUID(),
      text: 'One synthetic reply.',
      model: { ...model, name: 'missing-measurements' },
      signal: AbortSignal.timeout(12000),
      onText: () => {},
      onSession: () => {},
      onUsage: (value) => unknown.push(value),
    })
    assert.deepEqual(unknown, [])
  },
)
