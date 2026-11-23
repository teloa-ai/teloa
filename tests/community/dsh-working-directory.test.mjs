import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'

test(
  'the pinned DSH filesystem tool reads the identically named file in the selected working directory',
  { timeout: 60000 },
  async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'teloa-selected-folder-')))
    const errors = [],
      replies = []
    const server = createServer(async (req, res) => {
      try {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const request = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const reply = request.messages.findLast((m) => m.role === 'tool')
        if (reply) replies.push(JSON.stringify(reply.content))
        else assert.ok(request.tools.some((item) => item.function.name === 'read'))
        const delta = reply
          ? { role: 'assistant', content: 'Read completed.' }
          : {
              role: 'assistant',
              tool_calls: [
                {
                  id: randomUUID(),
                  type: 'function',
                  index: 0,
                  function: {
                    name: 'read',
                    arguments: JSON.stringify({ file_path: 'marker.txt' }),
                  },
                },
              ],
            }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const send = (choices, usage) =>
          res.write(
            'data: ' +
              JSON.stringify({
                id: 'fixture',
                object: 'chat.completion.chunk',
                created: 1,
                model: 'offline-model',
                choices,
                usage,
              }) +
              '\n\n',
          )
        send([{ index: 0, delta, finish_reason: null }])
        send([{ index: 0, delta: {}, finish_reason: reply ? 'stop' : 'tool_calls' }])
        send([], { prompt_tokens: 6, completion_tokens: 2, total_tokens: 8 })
        res.end('data: [DONE]\n\n')
      } catch (error) {
        errors.push(error)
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
      home: join(root, 'dsh'),
      workspace: root,
      allowedTools: ['read'],
      modelKey: async () => '',
    })
    for (const mark of ['alpha', 'beta']) {
      const workspace = join(root, mark)
      await mkdir(workspace)
      await writeFile(join(workspace, 'marker.txt'), 'synthetic-marker-' + mark)
      const output = await driver({
        workspace,
        model: {
          provider: 'openai-compatible',
          name: 'offline-model',
          url: 'http://127.0.0.1:' + server.address().port + '/v1',
          secret: { mode: 'none' },
        },
        conversationId: randomUUID(),
        executionId: randomUUID(),
        text: 'Read the synthetic marker.txt.',
        signal: AbortSignal.timeout(18000),
        onText() {},
        onSession() {},
      })
      assert.equal(output, 'Read completed.')
    }
    assert.deepEqual(errors, [])
    assert.equal(replies.length, 2)
    assert.match(replies[0], /synthetic-marker-alpha/)
    assert.match(replies[1], /synthetic-marker-beta/)
    assert.doesNotMatch(replies[1], /synthetic-marker-alpha/)
  },
)
