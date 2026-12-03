import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { TeloaNode } from '../../../packages/teloa/node/lib/index.js'
import { createDshDriver as releaseDriver } from '../../../packages/teloa/node-dsh-adapter/lib/index.js'
import { BackgroundRuntime } from '../../../packages/teloa/platform/lib/domains/orchestration/index.js'
import { workbenchPlugin } from '../../../packages/teloa/platform/lib/domains/workbench/index.js'
import { listenForWork } from '../background/listening-worker.mjs'
import { until } from '../compose-project.mjs'
import { answer } from '../model-response.mjs'
import { protocolFixture } from '../protocol-fixture.mjs'
import { checkNativeContinuation } from './continuation-contract.mjs'

async function workbenchSignature(f) {
  const index = await f.api('GET', '/')
  assert.equal(index.status, 200)
  const html = await index.text()
  const path = /<script type="module"[^>]* src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1]
  assert.ok(path, 'The installed workbench serves a module entry')
  const entry = await f.api('GET', path)
  assert.equal(entry.status, 200)
  return createHash('sha256')
    .update(html)
    .update(Buffer.from(await entry.arrayBuffer()))
    .digest('hex')
}

async function observeWorkbench(f, conversation) {
  const { subscriptionId, cursor } = await f.json('POST', '/workbench/subscriptions', {
    conversations: [conversation],
  })
  const response = await f.api(
    'GET',
    '/workbench/events?' + new URLSearchParams({ subscription: subscriptionId, cursor }),
  )
  assert.equal(response.status, 200)
  const stream = Readable.fromWeb(response.body)
  const lines = createInterface({ input: stream })
  const notices = []
  const done = (async () => {
    for await (const line of lines)
      if (line.startsWith('data: ')) notices.push(JSON.parse(line.slice(6)))
  })()
  void done.catch(() => {})
  return {
    notices,
    close: async () => {
      lines.close()
      stream.destroy()
      await done
    },
  }
}

async function verifyApproval(f, root, grant, runtime, writes, label) {
  for (const decision of ['revoked', 'approved']) {
    const item = await f.json('POST', root + '/work', {
      requestId: randomUUID(),
      grantId: grant.id,
      title: label + ' ' + decision,
      parameters: { text: 'Synthetic equipment receipt' },
    })
    const runId = randomUUID()
    const decide = (value) =>
      f.json('POST', '/api/approvals/' + item.approvalId + '/decisions', {
        decision: value,
        digest: item.digest,
      })
    assert.equal((await runtime.advance(item.executionId, runId)).state, 'waiting')
    assert.equal(writes.has(item.operationId), false)
    await decide('approved')
    if (decision === 'revoked') await decide('revoked')
    await runtime.advance(item.executionId, runId)
    const state = await settled(f, item.executionId)
    assert.equal(state.state, decision === 'approved' ? 'completed' : 'cancelled')
    assert.equal(writes.get(item.operationId) ?? 0, decision === 'approved' ? 1 : 0)
  }
}
const settled = (f, id) =>
  until(
    () => f.json('GET', '/executions/' + id),
    (run) => ['completed', 'failed', 'cancelled', 'needs-review'].includes(run.state),
    'confirmed public execution state',
  )

function compareInstalledReleases(direction) {
  return async (t) => {
    const previous = process.env.TELOA_DSH_PREVIOUS_ADAPTER
    const candidatePath = previous
      ? fileURLToPath(
          new URL('../../../packages/teloa/node-dsh-adapter/lib/index.js', import.meta.url),
        )
      : process.env.TELOA_DSH_CANDIDATE_ADAPTER
    const createDshDriver = previous
      ? (await import(pathToFileURL(resolve(previous)).href)).createDshDriver
      : releaseDriver
    assert.ok(
      candidatePath,
      'Pass the prepared candidate adapter entry in TELOA_DSH_CANDIDATE_ADAPTER',
    )
    const candidate = pathToFileURL(resolve(candidatePath))
    const { createDshDriver: candidateDriver } = await import(candidate.href)
    async function version(manifest) {
      return JSON.parse(await readFile(manifest, 'utf8')).dependencies['@deepseek-ai/dsh']
    }
    const baselineVersion = await version(
      previous
        ? new URL('../package.json', pathToFileURL(resolve(previous)))
        : new URL('../../../packages/teloa/node-dsh-adapter/package.json', import.meta.url),
    )
    const candidateVersion = await version(new URL('../package.json', candidate))
    assert.notEqual(candidateVersion, baselineVersion)
    const f = await protocolFixture(t)
    const callbacks = []
    if (direction === 'listen')
      f.server.on('request', (request) => {
        if (request.url.startsWith('/node/')) callbacks.push(request.url)
      })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const signature = await workbenchSignature(f)
    const marker = randomUUID()
    const calls = []
    let held, probe
    const provider = createServer(async (req, res) => {
      const body = []
      for await (const part of req) body.push(part)
      const input = JSON.parse(Buffer.concat(body).toString())
      assert.equal(req.url, '/v1/chat/completions')
      assert.equal(input.model, 'equipment-fixture')
      if (!input.stream) {
        // The platform can request a title directly when its auxiliary account uses the primary model.
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'Equipment receipts' } }],
          }),
        )
        return
      }
      const prompts = input.messages
        .filter((m) => m.role === 'user')
        .map((m) => JSON.stringify(m.content))
      if (held && prompts.some((text) => text.includes(held.prompt))) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.flushHeaders()
        res.once('close', held.closed.resolve)
        held.started.resolve()
        return
      }
      const original = prompts.findIndex((m) => m.includes('Record equipment receipt ' + marker))
      const recall = prompts.findIndex((m) => m.includes('Verify the previous equipment receipt.'))
      const isFirst = original >= 0 && recall === -1
      const previous = original >= 0 && recall > original
      const promptAt = input.messages.findLastIndex(
        (m) => m.role === 'user' && JSON.stringify(m.content).includes(probe.prompt),
      )
      const toolReply = input.messages.slice(promptAt + 1).find((m) => m.role === 'tool')
      if (promptAt < 0 || !input.tools?.some((tool) => tool.function.name === 'read'))
        return answer(res, input.model, 'Current receipt or read tool unavailable.')
      if (!toolReply) {
        probe.requests++
        return answer(res, input.model, { tool: 'read', args: { file_path: probe.file } })
      }
      if (!JSON.stringify(toolReply.content).includes(probe.value))
        return answer(res, input.model, 'Current file receipt unavailable.')
      calls.push({ isFirst, previous })
      answer(
        res,
        input.model,
        isFirst
          ? 'Receipt saved.'
          : previous
            ? 'Previous receipt verified.'
            : 'Original receipt unavailable.',
      )
    })
    let stopNode, stream
    f.closePeers(async () => {
      await stream?.close()
      await stopNode?.()
      provider.closeAllConnections()
      if (provider.listening) await new Promise((done) => provider.close(done))
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const model = await f.json('POST', '/api/accounts', {
      name: 'Equipment test',
      kind: 'model',
      teamId: null,
      settings: {
        provider: 'openai-compatible',
        model: 'equipment-fixture',
        url: 'http://127.0.0.1:' + provider.address().port + '/v1',
        secret: { mode: 'none' },
      },
    })
    const settings = await f.json('GET', '/api/settings/models')
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: settings.revision,
      preferences: { ...settings.preferences, primaryId: model.id, suggestions: false },
    })
    const workspace = join(await realpath(f.dir), 'work')
    await mkdir(workspace)
    const options = {
      home: join(f.dir, 'home'),
      workspace,
      modelKey: async () => {
        throw Error('Unexpected bootstrap model')
      },
    }
    const nodeId = f.pairing.binding.nodeId
    const inventory = async () =>
      (await f.json('GET', '/api/deployment/components')).targets.find((n) => n.nodeId === nodeId)
    const writes = new Map()
    const operations = {
      async write(permit) {
        writes.set(permit.operationId, (writes.get(permit.operationId) ?? 0) + 1)
      },
      async inspect(permit) {
        return writes.has(permit.operationId) ? 'receipt-' + permit.operationId : undefined
      },
    }
    const runtime = new BackgroundRuntime(f.ctx.database)
    const receipts = new Map()
    let conversation, work, grant, nativeId, saved
    const messages = () => '/conversations/' + conversation.id + '/messages'
    for (const [driver, expected] of [
      [createDshDriver, baselineVersion],
      [candidateDriver, candidateVersion],
    ]) {
      const installedDriver = driver(options)
      const node = new TeloaNode(f.journal, f.pairing, installedDriver, operations, {
        directory: workspace,
        kind: 'computer',
        name: 'Equipment test computer',
        platformHost: false,
      })
      if (direction === 'listen') {
        let listener
        stopNode = async () => {
          await node.stop()
          await listener?.close()
        }
        listener = await listenForWork(f.json, node, nodeId)
      } else {
        const connection = node.connect(f.endpoint)
        void connection.catch(() => {})
        stopNode = async () => {
          await node.stop()
          await connection
        }
      }
      const report = await until(
        inventory,
        (n) => n?.online && n.observation?.current,
        'fresh component report',
      )
      assert.equal(report.observation.components.runtime.engine.version, expected)
      assert.equal(report.observation.components.runtime.adapter.name, '@teloa/node-dsh-adapter')
      const { observation } = await f.json(
        'GET',
        '/api/deployment/components/' + nodeId + '/plugins',
      )
      if (installedDriver.readPluginInventory) {
        assert.equal(observation?.current, true)
        assert.ok(
          observation.inventory.rows.some((row) => row.scope === 'global' && row.id === 'timer'),
        )
      } else assert.equal(observation, null)
      if (!conversation) {
        conversation = await f.json('POST', '/conversations/assistant')
        const contextPath = '/conversations/' + conversation.id + '/context'
        const environmentId = f.pairing.binding.environmentId
        const context = await until(
          () => f.json('GET', contextPath),
          (value) => value.environments.some((e) => e.id === environmentId && e.profile),
          'paired test workspace',
        )
        await f.json('POST', contextPath, {
          requestId: randomUUID(),
          expectedRevision: context.revision,
          change: { kind: 'directory', environmentId, path: workspace },
        })
        work = await f.json('POST', '/conversations', {})
        grant = await f.json('POST', '/api/tool-grants', {
          environmentId: f.pairing.binding.environmentId,
          tool: 'synthetic-registry',
          action: 'register',
          target: 'independent-test-registry',
          account: 'synthetic-owner',
        })
        stream = await observeWorkbench(f, conversation.id)
      }
      const input = !saved
        ? 'Record equipment receipt ' + marker
        : 'Verify the previous equipment receipt.'
      const expectedText = saved ? 'Previous receipt verified.' : 'Receipt saved.'
      probe = { prompt: input, file: randomUUID() + '.txt', value: randomUUID(), requests: 0 }
      await writeFile(join(workspace, probe.file), probe.value)
      const accepted = await f.json('POST', messages(), { requestId: randomUUID(), text: input })
      const state = await settled(f, accepted.executionId)
      assert.equal(state.state, 'completed', JSON.stringify(state))
      const history = (await f.json('GET', messages())).messages
      assert.equal(history.at(-1).body, expectedText)
      assert.equal(probe.requests, 1, 'one native read of the fresh file on this release')
      const cursor = history.find((m) => m.id === accepted.inputMessageId).cursor
      const receiptPath =
        '/conversations/' +
        conversation.id +
        '/tool-activity?' +
        new URLSearchParams({ from: cursor, through: cursor })
      const page = {
        conversationId: conversation.id,
        items: [
          {
            messageId: accepted.inputMessageId,
            executionId: accepted.executionId,
            call: { id: 1, group: 1, name: 'read', category: 'read', state: 'succeeded' },
          },
        ],
        next: null,
      }
      assert.deepEqual(await f.json('GET', receiptPath), page)
      receipts.set(receiptPath, page)
      await until(
        () =>
          stream.notices.some(
            (n) =>
              n.type === 'change' &&
              n.change.kind === 'toolActivityChanged' &&
              n.change.conversationId === conversation.id &&
              n.change.executionId === accepted.executionId,
          ),
        Boolean,
        'tool receipt invalidation on the existing workbench subscription',
      )
      await until(
        () =>
          stream.notices
            .filter((n) => n.type === 'text' && n.executionId === accepted.executionId)
            .reduce((text, n) => (n.reset ? '' : text) + n.text, ''),
        (text) => text.includes(expectedText),
        'real DSH output on the shared SSE subscription',
        8000,
      ).catch((error) => {
        throw Error(
          error.message +
            ': ' +
            JSON.stringify(stream.notices.map((n) => (n.type === 'text' ? n.text : n.type))),
        )
      })
      const native = f.journal.nativeSession(f.pairing.binding, conversation.id)
      assert.ok(native)
      if (saved) {
        assert.deepEqual(history.slice(0, saved.length), saved)
        assert.equal(native, nativeId)
      }
      saved = history
      nativeId = native
      await verifyApproval(f, '/conversations/' + work.id, grant, runtime, writes, expected)
      const separate = await f.json('POST', '/conversations', {})
      const separateRoot = '/conversations/' + separate.id
      held = {
        prompt: 'Hold this measurement ' + randomUUID(),
        started: Promise.withResolvers(),
        closed: Promise.withResolvers(),
      }
      const measuring = await f.json('POST', separateRoot + '/messages', {
        requestId: randomUUID(),
        text: held.prompt,
      })
      await held.started.promise
      const stopped = await f.json(
        'POST',
        separateRoot + '/executions/' + measuring.executionId + '/stop',
        {},
      )
      assert.ok(stopped.commandId)
      assert.equal((await settled(f, measuring.executionId)).state, 'cancelled')
      await held.closed.promise
      assert.deepEqual(
        (await f.json('GET', separateRoot + '/messages')).messages.map((m) => m.role),
        ['user'],
      )
      held = undefined
      await stopNode()
      stopNode = undefined
      await until(
        inventory,
        (n) => !n?.online && n?.observation?.current === false,
        'offline report',
      )
      assert.deepEqual((await f.json('GET', messages())).messages, saved)
      for (const [path, expectedPage] of receipts)
        assert.deepEqual(await f.json('GET', path), expectedPage)
      assert.equal(await workbenchSignature(f), signature)
      t.diagnostic(
        [
          direction,
          report.observation.components.runtime.adapter.version,
          expected,
          signature,
        ].join(' / '),
      )
    }
    assert.deepEqual(calls, [
      { isFirst: true, previous: false },
      { isFirst: false, previous: true },
    ])
    if (direction === 'listen') assert.deepEqual(callbacks, [])
    else
      await t.test(
        'the candidate resumes a verified failed input written by the release engine',
        (subtest) => checkNativeContinuation(subtest, createDshDriver, candidateDriver),
      )
  }
}

test(
  'two DSH releases stay on the same platform and native conversation when the Node connects',
  { timeout: 180000 },
  compareInstalledReleases('connect'),
)
test(
  'two DSH releases stay on the same platform and native conversation when the platform connects',
  { timeout: 180000 },
  compareInstalledReleases('listen'),
)
