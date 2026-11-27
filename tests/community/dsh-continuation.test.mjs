import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { answer } from './model-response.mjs'

test(
  'inspecting an interrupted native reply verifies its original input without contacting the model',
  { timeout: 60000 },
  async (t) => {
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
    const driver = createDshDriver({
      home: join(root, 'dsh'),
      workspace,
      allowedTools: [],
      modelKey: async () => '',
    })
    let anchor, sessionId
    const conversationId = randomUUID()
    await assert.rejects(
      driver({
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
    const inspect = (input, directory = workspace) =>
      driver.inspectContinuation({
        anchor: input,
        workspace: directory,
        signal: AbortSignal.timeout(10000),
      })
    const ready = await inspect(anchor)
    assert.match(ready, /^[a-f0-9]{64}$/)
    assert.equal(await inspect(anchor), ready)
    assert.equal(await inspect({ ...anchor, prefixSha256: '0'.repeat(64) }), null)
    assert.equal(await inspect(anchor, root), null)
    assert.equal(requests, attempts)
    recovered = true
    const resume = (prefixSha256) =>
      driver({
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
  },
)

test(
  'a paired personal Node verifies only the failed input in the selected directory, including after reconnect',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t)
    const root = await realpath(f.dir)
    const directory = join(root, 'personal')
    const project = join(directory, 'demo')
    await mkdir(project, { recursive: true })
    let calls = 0
    let succeed = false
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const part of req) body += part
      calls++
      if (succeed) return answer(res, JSON.parse(body).model, 'The example has three entries.')
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          error: { type: 'invalid_request_error', message: 'Sample response unavailable' },
        }),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    })
    const account = await f.json('POST', '/api/accounts', {
      teamId: null,
      kind: 'model',
      name: '清单示例',
      settings: {
        provider: 'openai-compatible',
        model: 'inventory',
        url: 'http://127.0.0.1:' + server.address().port + '/v1',
        secret: { mode: 'none' },
      },
    })
    const settings = await f.json('GET', '/api/settings/models')
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: settings.revision,
      preferences: { ...settings.preferences, primaryId: account.id, suggestions: false },
    })
    const driver = createDshDriver({
      home: join(root, 'native'),
      workspace: directory,
      allowedTools: [],
      modelKey: async () => '',
    })
    const connect = async () => {
      const node = new TeloaNode(f.journal, f.pairing, driver, undefined, {
        directory,
        kind: 'computer',
        name: '个人示例',
        platformHost: false,
      })
      const online = Promise.withResolvers()
      const connected = node.connect(f.endpoint, online.resolve)
      const close = async () => {
        await node.stop()
        await connected.catch(() => {})
      }
      f.closePeers(close)
      await online.promise
      return close
    }
    const close = await connect()
    const conversation = await f.json('POST', '/conversations/assistant')
    const path = '/conversations/' + conversation.id
    const target = f.pairing.binding.environmentId
    const context = () => f.json('GET', path + '/context')
    const setDirectory = async (value) =>
      f.json('POST', path + '/context', {
        requestId: randomUUID(),
        expectedRevision: (await context()).revision,
        change: { kind: 'directory', environmentId: target, path: value },
      })
    await until(
      context,
      (value) => value.environments.some((e) => e.id === target && e.profile),
      'original workspace',
    )
    await setDirectory(project)
    const hidden = { sessionId: conversation.id, available: false }
    const inspect = () => f.json('GET', path + '/continuation')
    assert.deepEqual(await inspect(), hidden)
    const failed = await f.json('POST', path + '/messages', {
      requestId: randomUUID(),
      text: 'Summarize the sample inventory.',
    })
    await until(
      () => f.json('GET', '/executions/' + failed.executionId),
      (item) => item.state === 'failed',
      'failed native turn',
    )
    const initial = await until(inspect, (item) => item.available, 'verified native prefix')
    assert.deepEqual(Object.keys(initial).sort(), ['available', 'prefixSha256', 'sessionId'])
    assert.equal(initial.sessionId, conversation.id)
    assert.match(initial.prefixSha256, /^[a-f0-9]{64}$/)
    const attempts = calls
    assert.ok(attempts > 0)
    assert.equal((await f.api('GET', path + '/continuation?asEmployee=x')).status, 403)
    assert.equal(
      (await f.api('GET', '/conversations/' + randomUUID() + '/continuation')).status,
      404,
    )
    await setDirectory(directory)
    assert.deepEqual(await inspect(), hidden)
    await setDirectory(project)
    assert.deepEqual(await inspect(), initial)
    await close()
    assert.deepEqual(await inspect(), hidden)
    await connect()
    assert.deepEqual(await inspect(), initial)
    assert.equal(calls, attempts)
    succeed = true
    // Exercise the paired control connection independently of how the workbench presents the action.
    const owner = await f.json('GET', '/api/session')
    const prepare = async (prefixSha256, workingDirectory = project) =>
      f.ctx.database.transaction(async (client) => {
        const run = await f.ctx.executions.start(
          owner,
          conversation.id,
          randomUUID(),
          'Continue the original inventory.',
          target,
          null,
          async () => ({
            target: f.pairing.binding,
            place: { directory: project, team: null },
          }),
          () => true,
        )
        await client.query(
          `UPDATE execution_commands SET payload=jsonb_set(jsonb_set(payload,'{continueFrom}',$2::jsonb),'{place,directory}',to_jsonb($3::text))
        WHERE execution_id=$1 AND first_dispatch IS NULL`,
          [
            run.executionId,
            JSON.stringify({ executionId: failed.executionId, prefixSha256 }),
            workingDirectory,
          ],
        )
        return run
      })
    const wrongDirectory = await prepare(initial.prefixSha256, directory)
    await f.ctx.nodes.dispatch(f.pairing.binding.nodeId, wrongDirectory.executionId)
    const changed = await until(
      () => f.json('GET', '/executions/' + wrongDirectory.executionId),
      (item) => item.state === 'failed',
      'changed workspace rejected before adoption',
    )
    assert.equal(changed.reviewReason, 'continuation_source_changed')
    assert.equal(calls, attempts)
    const originalInput = f.journal.continuationInput(
      f.pairing.binding,
      conversation.id,
      failed.executionId,
    )
    assert.ok(originalInput, 'the original local input survives the rejected directory')
    assert.equal(
      await driver.inspectContinuation({ ...originalInput, signal: AbortSignal.timeout(10000) }),
      initial.prefixSha256,
    )
    const next = await prepare(initial.prefixSha256)
    assert.equal(
      await f.ctx.executions.dispatch(f.pairing.binding, next.executionId, false, {
        continuation: false,
      }),
      undefined,
    )
    assert.equal(calls, attempts)
    await f.ctx.nodes.dispatch(f.pairing.binding.nodeId, next.executionId)
    const continued = await until(
      () => f.json('GET', '/executions/' + next.executionId),
      (item) => ['completed', 'failed', 'cancelled', 'needs-review'].includes(item.state),
      'checked turn settled',
    )
    assert.deepEqual([continued.state, continued.reviewReason], ['completed', null])
    assert.deepEqual(await inspect(), hidden)
    const acceptedCalls = calls
    await f.ctx.nodes.dispatch(f.pairing.binding.nodeId, next.executionId)
    const stale = await prepare(initial.prefixSha256)
    await f.ctx.nodes.dispatch(f.pairing.binding.nodeId, stale.executionId)
    const rejected = await until(
      () => f.json('GET', '/executions/' + stale.executionId),
      (item) => item.state === 'failed',
      'superseded original input rejected',
    )
    assert.equal(rejected.reviewReason, 'continuation_source_changed')
    assert.equal(calls, acceptedCalls)
    assert.equal(
      await f.ctx.nodes.inspectContinuation(
        f.pairing.binding.nodeId,
        conversation.id,
        failed.executionId,
      ),
      null,
    )
  },
)

test(
  'the native history distinguishes a confirmed file read from an earlier file change when the model fails',
  { timeout: 60000 },
  async (t) => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), 'teloa-prefix-tools-')))
    await writeFile(join(workspace, 'inventory.txt'), 'three synthetic items')
    let operation,
      attempts = 0,
      calls = 0
    const server = createServer(async (req, res) => {
      let raw = ''
      for await (const part of req) raw += part
      attempts++
      const body = JSON.parse(raw)
      if (body.messages.some((m) => m.role === 'tool')) {
        res.writeHead(400, { 'content-type': 'application/json' })
        return res.end(
          JSON.stringify({
            error: { type: 'invalid_request_error', message: 'Synthetic interruption after tool' },
          }),
        )
      }
      calls++
      answer(res, body.model, operation)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      await rm(workspace, { recursive: true, force: true })
    })
    const driver = createDshDriver({
      home: join(workspace, 'native'),
      workspace,
      allowedTools: ['read', 'write'],
      modelKey: async () => '',
    })
    for (const tool of ['read', 'write']) {
      let anchor
      operation =
        tool === 'read'
          ? { tool, args: { file_path: 'inventory.txt' } }
          : { tool, args: { file_path: 'draft.txt', content: 'reviewed example' } }
      await assert.rejects(
        driver({
          conversationId: randomUUID(),
          executionId: randomUUID(),
          workspace,
          text: 'Review the synthetic inventory.',
          model: {
            provider: 'openai-compatible',
            url: 'http://127.0.0.1:' + server.address().port + '/v1',
            name: 'fixture',
            secret: { mode: 'none' },
          },
          environmentTools: ['read-files', 'edit-files'],
          onText() {},
          onSession() {},
          onInputCheckpoint(value) {
            anchor = value
          },
          signal: AbortSignal.timeout(15000),
        }),
      )
      assert.ok(anchor)
      const before = attempts
      const inspected = await driver.inspectContinuation({
        workspace,
        anchor,
        signal: AbortSignal.timeout(10000),
      })
      if (tool === 'read') assert.match(inspected, /^[a-f0-9]{64}$/)
      else {
        assert.equal(inspected, null)
        assert.equal(await readFile(join(workspace, 'draft.txt'), 'utf8'), 'reviewed example')
      }
      assert.equal(attempts, before)
    }
    assert.equal(calls, 2)
  },
)
