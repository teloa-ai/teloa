import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { answer } from './model-response.mjs'

test(
  'a private Creator turn mounts the shipped preset, uses its inspection tool and resumes only its own native composition and folder',
  { timeout: 90000 },
  async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'teloa-creator-test-')))
    const home = join(root, 'engine')
    const workspace = join(root, 'project')
    const other = join(root, 'other')
    await Promise.all([mkdir(workspace), mkdir(other)])
    const requests = []
    const server = createServer(async (req, res) => {
      const body = []
      for await (const chunk of req) body.push(chunk)
      const input = JSON.parse(Buffer.concat(body).toString())
      requests.push(input)
      const reply =
        requests.length === 1
          ? { tool: 'cordis_inspect_list', args: {} }
          : requests.length === 2
            ? 'First draft received.'
            : 'Second draft received.'
      answer(res, 'offline-creator', reply, {
        prompt_tokens: 11,
        completion_tokens: 3,
        total_tokens: 14,
      })
    })
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      await rm(root, { recursive: true, force: true })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const driver = () => createDshDriver({ home, workspace, modelKey: async () => '' })
    const sessions = [],
      fragments = [],
      measurements = [],
      attempts = []
    const turn = {
      assistantMode: 'creator',
      conversationId: randomUUID(),
      executionId: randomUUID(),
      text: 'Use the inspection directory and acknowledge the first draft.',
      workspace,
      model: {
        provider: 'openai-compatible',
        name: 'offline-creator',
        url: 'http://127.0.0.1:' + server.address().port + '/v1',
        secret: { mode: 'none' },
      },
      onSession: (id) => sessions.push(id),
      onText: (text) => fragments.push(text),
      onUsage: (usage) => measurements.push(usage),
      onModelAttempt: (value) => attempts.push(value),
      signal: AbortSignal.timeout(80000),
    }
    assert.equal(driver().creatorMode, true)
    assert.equal(await driver()(turn), 'First draft received.')
    assert.equal(sessions.length, 1)
    assert.equal(requests.length, 2)
    const result = requests[1].messages.findLast((m) => m.role === 'tool')
    assert.ok(result)
    assert.ok(
      JSON.parse(result.content).providers.some(
        (provider) => provider.platform === 'host' && provider.id === 'Service',
      ),
    )
    assert.deepEqual(requests[0].tools.map((t) => t.function.name).sort(), [
      'cordis_inspect_list',
      'cordis_inspect_query',
      'skill',
    ])
    assert.match(fragments.join(''), /First draft received/)
    assert.equal(
      await driver()({
        ...turn,
        text: 'Continue the previous draft.',
        executionId: randomUUID(),
        nativeSessionId: sessions[0],
      }),
      'Second draft received.',
    )
    assert.equal(sessions[1], sessions[0])
    assert.ok(
      requests[2].messages.some(
        (m) =>
          m.role === 'assistant' && JSON.stringify(m.content).includes('First draft received.'),
      ),
    )
    assert.deepEqual(measurements, [
      { input: 22, output: 6 },
      { input: 11, output: 3 },
    ])
    assert.equal(attempts.filter((a) => a.phase === 'finished').length, 3)
    const resumed = { ...turn, nativeSessionId: sessions[0] }
    await assert.rejects(driver()({ ...resumed, workspace: other }))
    const { assistantMode, ...ordinary } = resumed
    await assert.rejects(driver()(ordinary))
    await assert.rejects(
      driver().answerQuestion({ ...ordinary, assistantMode }),
      /invalid_question_context/,
    )
    assert.equal(requests.length, 3)
    assert.equal(sessions.length, 2)
  },
)
