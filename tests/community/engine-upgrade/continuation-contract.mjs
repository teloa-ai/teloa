import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { answer } from '../model-response.mjs'

export async function checkNativeContinuation(
  t,
  openOriginal,
  openContinuation,
  checkReadDeadline = false,
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'teloa-native-checkpoint-')))
  const workspace = join(root, 'inventory')
  await mkdir(workspace)
  let requests = 0
  let recovered = false
  let resumedHistory
  const server = createServer(async (req, res) => {
    requests++
    if (recovered) {
      let text = ''
      for await (const part of req) text += part
      const body = JSON.parse(text)
      resumedHistory = body.messages
      return answer(res, body.model, 'The example inventory has three entries.')
    }
    req.resume()
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        error: { type: 'invalid_request_error', message: 'Synthetic unavailable model' },
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
    await rm(root, { recursive: true, force: true })
  })
  const options = {
    home: join(root, 'dsh'),
    workspace,
    allowedTools: [],
    modelKey: async () => '',
  }
  const original = openOriginal(options)
  let anchor, sessionId
  const conversationId = randomUUID()
  await assert.rejects(
    original({
      conversationId,
      executionId: randomUUID(),
      workspace,
      text: 'Summarize the sample inventory.',
      model: {
        provider: 'openai-compatible',
        name: 'sample',
        url: 'http://127.0.0.1:' + server.address().port + '/v1',
        secret: { mode: 'none' },
      },
      onSession: (id) => {
        sessionId = id
      },
      onText() {},
      onInputCheckpoint: (receipt) => {
        anchor = receipt
      },
      signal: AbortSignal.timeout(15000),
    }),
  )
  assert.ok(sessionId)
  assert.equal(anchor?.sessionId, sessionId)
  assert.deepEqual(Object.keys(anchor).sort(), ['messageSeq', 'prefixSha256', 'sessionId'])
  const attempts = requests
  assert.ok(attempts > 0)
  const ready = await original.inspectContinuation({
    anchor,
    workspace,
    signal: AbortSignal.timeout(10000),
  })
  const resumed = openContinuation(options)
  const inspect = (input, directory = workspace) =>
    resumed.inspectContinuation({
      anchor: input,
      workspace: directory,
      signal: AbortSignal.timeout(10000),
    })
  assert.match(ready, /^[a-f0-9]{64}$/)
  assert.equal(await inspect(anchor), ready)
  assert.equal(await inspect({ ...anchor, prefixSha256: '0'.repeat(64) }), null)
  assert.equal(await inspect(anchor, root), null)
  if (checkReadDeadline) {
    const marker = join(root, 'inspector-lifecycle')
    const plugin = join(root, 'slow-inspector-plugin.mjs')
    const patch = join(options.home, 'cordis.patch.yml')
    await writeFile(
      plugin,
      `
import { writeFile } from 'node:fs/promises'
export const name = 'slow-inspector-plugin'
export async function apply(ctx) {
  const marker = ${JSON.stringify(marker)}
  ctx.effect(() => async () => {
    await writeFile(marker, 'disposing')
    await new Promise((resolve) => setTimeout(resolve, 13000))
  })
  await writeFile(marker, 'starting')
  await new Promise((resolve) => setTimeout(resolve, 13000))
}
`,
    )
    await writeFile(patch, JSON.stringify([{ insert: [{ id: 'slow-inspector', name: plugin }] }]), {
      flag: 'wx',
    })
    try {
      const started = performance.now()
      assert.equal(
        await resumed.inspectContinuation({
          anchor,
          workspace,
          signal: new AbortController().signal,
        }),
        null,
      )
      assert.equal(await readFile(marker, 'utf8'), 'starting')
      assert.ok(performance.now() - started < 12500, 'read-only inspection exceeded its budget')
    } finally {
      await rm(patch)
    }
    assert.equal(await inspect(anchor), ready)
  }
  assert.equal(requests, attempts)
  recovered = true
  const resume = (prefixSha256) =>
    resumed({
      conversationId,
      executionId: randomUUID(),
      workspace,
      model: {
        provider: 'openai-compatible',
        name: 'sample',
        url: 'http://127.0.0.1:' + server.address().port + '/v1',
        secret: { mode: 'none' },
      },
      nativeSessionId: sessionId,
      continuation: { anchor, prefixSha256 },
      text: 'Continue from the verified inventory.',
      onSession(id) {
        assert.equal(id, sessionId)
      },
      onText() {},
      signal: AbortSignal.timeout(15000),
    })
  await assert.rejects(resume('0'.repeat(64)), /continuation_source_changed/)
  assert.equal(requests, attempts)
  const concurrent = await Promise.allSettled([resume(ready), resume(ready)])
  assert.deepEqual(
    concurrent.filter((result) => result.status === 'fulfilled').map((result) => result.value),
    ['The example inventory has three entries.'],
  )
  assert.equal(requests, attempts + 1)
  const history = JSON.stringify(resumedHistory)
  assert.equal(history.split('Summarize the sample inventory.').length - 1, 1)
  assert.equal(history.split('Continue from the verified inventory.').length - 1, 1)
  await assert.rejects(resume(ready), /continuation_source_changed/)
  assert.equal(requests, attempts + 1)
}
