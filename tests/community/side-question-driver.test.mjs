import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'

test(
  'the pinned DSH question driver offers no tools or project context and cannot run a model-requested tool',
  { timeout: 55000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'teloa-question-driver-')),
      sentinel = 'private-project-' + randomUUID()
    await writeFile(join(root, 'AGENTS.md'), sentinel)
    const destination = join(root, 'synthetic-result.txt')
    const seen = [],
      errors = []
    let requestTool = false,
      issued = false
    const server = createServer(async (req, res) => {
      try {
        const chunks = []
        for await (const c of req) chunks.push(c)
        const q = JSON.parse(Buffer.concat(chunks))
        seen.push(q)
        assert.equal(q.tools?.length ?? 0, 0)
        assert.ok(!JSON.stringify(q.messages).includes(sentinel))
        const inject = requestTool && !issued
        const delta = inject
          ? {
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  type: 'function',
                  id: randomUUID(),
                  function: {
                    name: 'write',
                    arguments: JSON.stringify({ file_path: destination, content: 'test tool ran' }),
                  },
                },
              ],
            }
          : { role: 'assistant', content: 'Answer from the selected text.' }
        if (inject) issued = true
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        for (const [payload, finish] of [
          [delta, null],
          [{}, inject ? 'tool_calls' : 'stop'],
        ]) {
          res.write(
            'data: ' +
              JSON.stringify({
                id: 'question',
                object: 'chat.completion.chunk',
                model: 'fixture',
                choices: [{ index: 0, delta: payload, finish_reason: finish }],
              }) +
              '\n\n',
          )
        }
        res.end('data: [DONE]\n\n')
      } catch (e) {
        errors.push(e)
        res.writeHead(400)
        res.end()
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      await rm(root, { recursive: true, force: true })
    })
    const driver = createDshDriver({
      home: join(root, 'main-home'),
      workspace: root,
      allowedTools: ['read', 'write'],
      modelKey: async () => '',
    })
    function turn() {
      return {
        conversationId: randomUUID(),
        executionId: randomUUID(),
        text: 'Explain this selected sample.',
        signal: AbortSignal.timeout(22000),
        onSession() {},
        onText() {},
        model: {
          provider: 'openai-compatible',
          name: 'fixture',
          url: 'http://127.0.0.1:' + server.address().port + '/v1',
          secret: { mode: 'none' },
        },
      }
    }
    assert.equal(await driver.answerQuestion(turn()), 'Answer from the selected text.')
    requestTool = true
    await driver.answerQuestion(turn()).catch(() => {})
    assert.equal(issued, true)
    await assert.rejects(readFile(destination), { code: 'ENOENT' })
    assert.deepEqual(errors, [])
    assert.ok(seen.length >= 2)
    assert.ok(!JSON.stringify(seen).includes('private-project-'))
    assert.equal(
      seen[0].messages.filter((m) => m.role === 'user').at(-1).content,
      'Explain this selected sample.',
    )
    const count = seen.length
    await assert.rejects(
      driver.answerQuestion({ ...turn(), nativeSessionId: 'main-session' }),
      /invalid_question_context/,
    )
    await assert.rejects(
      driver.answerQuestion({ ...turn(), environmentTools: ['shell'] }),
      /invalid_question_context/,
    )
    assert.equal(seen.length, count)
  },
)
