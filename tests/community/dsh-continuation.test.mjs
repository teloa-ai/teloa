import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { answer } from './model-response.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { checkNativeContinuation } from './engine-upgrade/continuation-contract.mjs'

test(
  'inspecting an interrupted native reply verifies its original input without contacting the model',
  { timeout: 60000 },
  (t) => checkNativeContinuation(t, createDshDriver, createDshDriver, true),
)

test(
  'the workbench resumes a verified native turn under its original question after reconnect and a lost receipt',
  { timeout: 100000 },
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
    assert.equal(initial.executionId, failed.executionId)
    assert.equal(initial.messageId, failed.inputMessageId)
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
    const post = (value) => f.api('POST', path + '/continuation', value)
    assert.equal(
      (
        await post({
          requestId: randomUUID(),
          executionId: failed.executionId,
          prefixSha256: 'b'.repeat(64),
        })
      ).status,
      409,
    )
    assert.equal(calls, attempts)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(14000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const callsBeforeClick = calls
    let sent,
      committed,
      recovered = 0
    const endpoint = f.base + path + '/continuation'
    await page.route(endpoint, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      assert.equal(sent, undefined, 'checking an accepted request never posts again')
      sent = route.request().postDataJSON()
      const response = await route.fetch()
      assert.ok(response.ok(), await response.text())
      committed = await response.json()
      await response.dispose()
      await route.abort('connectionreset')
    })
    await page.route(endpoint + '/*', async (route) => {
      recovered++
      await route.continue()
    })
    await page.goto(f.base + '/#conversation=' + conversation.id, { waitUntil: 'domcontentloaded' })
    const composer = page.locator('[data-composer-input]')
    await composer.fill('保留未发送的清单草稿')
    const continuation = page
      .locator('[data-composer-card]')
      .getByRole('button', { name: '继续未完成的工作', exact: true })
    await continuation.waitFor()
    assert.equal(calls, callsBeforeClick)
    succeed = true
    await continuation.click()
    const result = page.getByRole('button', { name: '查看接续回复', exact: true })
    await result.waitFor()
    assert.equal(recovered, 1)
    assert.equal(await composer.textContent(), '保留未发送的清单草稿')
    const more = await f.json('GET', path + '/messages')
    assert.deepEqual(
      more.messages.map(({ role }) => role),
      ['user', 'assistant'],
    )
    assert.equal(more.messages[0].id, failed.inputMessageId)
    assert.equal(more.messages[1].id, committed.replyMessageId)
    assert.equal(more.messages[1].body, 'The example has three entries.')
    assert.equal(more.latestExecution.id, committed.executionId)
    assert.equal(
      await result.evaluate((button) => {
        const record = button.closest('[data-continued-execution]')
        for (let row = record.previousElementSibling; row; row = row.previousElementSibling) {
          const message = row.matches('[data-message-id]')
            ? row
            : row.querySelector('[data-message-id]')
          if (message) return message.getAttribute('data-message-id')
        }
      }),
      failed.inputMessageId,
    )
    await result.click()
    assert.equal(
      await page.evaluate(() => globalThis.document.activeElement?.getAttribute('data-message-id')),
      committed.replyMessageId,
    )
    const repeated = await post(sent)
    assert.equal(repeated.status, 200)
    assert.deepEqual(await repeated.json(), committed)
    const changedRequest = await post({ ...sent, prefixSha256: 'b'.repeat(64) })
    assert.equal(changedRequest.status, 409)
    const additional = await post({ ...sent, requestId: randomUUID() })
    assert.equal(additional.status, 409)
    assert.deepEqual(await inspect(), hidden)
    assert.equal(calls, callsBeforeClick + 1)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await result.waitFor()
    assert.equal(await page.locator('[data-continued-execution]').count(), 1)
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
