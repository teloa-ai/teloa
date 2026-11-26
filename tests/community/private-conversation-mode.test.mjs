import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { realpath, mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { answer } from './model-response.mjs'

test(
  'Firefox selects a private assistant mode before the first message and reopens its locked native conversation after reconnecting the Node',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const root = await realpath(f.dir),
      directory = join(root, 'project')
    await mkdir(directory)
    const calls = []
    const model = createServer(async (req, res) => {
      const chunks = []
      for await (const part of req) chunks.push(part)
      const data = JSON.parse(Buffer.concat(chunks).toString())
      if (data.tools?.some((tool) => tool.function.name === 'cordis_inspect_list')) {
        calls.push(data)
        answer(
          res,
          data.model,
          calls.length === 1 ? 'First creator reply.' : 'Second creator reply.',
        )
      } else answer(res, data.model, 'Synthetic auxiliary title')
    })
    model.listen(0, '127.0.0.1')
    await once(model, 'listening')
    t.after(async () => {
      model.closeAllConnections()
      await new Promise((done) => model.close(done))
    })
    const account = await f.json('POST', '/api/accounts', {
      teamId: null,
      name: '预设联验',
      kind: 'model',
      settings: {
        provider: 'openai-compatible',
        model: 'offline-creator',
        url: 'http://127.0.0.1:' + model.address().port + '/v1',
        secret: { mode: 'none' },
      },
    })
    const preferences = await f.json('GET', '/api/settings/models')
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: preferences.revision,
      preferences: { ...preferences.preferences, primaryId: account.id, suggestions: false },
    })
    const driver = createDshDriver({
      home: join(root, 'engine'),
      workspace: directory,
      modelKey: async () => '',
    })
    const newPeer = () =>
      new TeloaNode(f.journal, f.pairing, driver, undefined, {
        directory,
        name: '预设测试环境',
        kind: 'computer',
        platformHost: false,
      })
    let peer = newPeer(),
      connection
    async function connect() {
      const ready = Promise.withResolvers()
      connection = peer.connect(f.endpoint, ready.resolve)
      await ready.promise
    }
    f.closePeers(async () => {
      await peer.stop()
      await connection?.catch(() => {})
    })
    await connect()
    const requestId = randomUUID()
    const { id } = await f.json('POST', '/conversations', { requestId })
    const path = '/conversations/' + id,
      mode = path + '/assistant-mode'
    assert.deepEqual(await f.json('GET', mode), { mode: 'standard', revision: 0, locked: false })
    await until(
      () => f.json('GET', path + '/context'),
      (x) => x.environments.some((e) => e.supportsCreator && e.profile),
      'matched the private Node capability',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1480, height: 950 },
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(16000)
    assert.ok((await page.goto(f.base + '/#conversation=' + id)).ok())
    await page.getByRole('button', { name: '标准模式', exact: true }).click()
    await page.getByRole('menuitem', { name: /^创造模式/ }).click()
    await page.getByRole('button', { name: '创造模式', exact: true }).waitFor()
    const environmentPicker = page.locator('[data-conversation-place="' + id + '"]')
    assert.equal(await environmentPicker.count(), 1)
    assert.deepEqual(await f.json('GET', mode), { mode: 'creator', revision: 1, locked: false })
    assert.equal(
      (await f.api('POST', '/conversations', { requestId, assistantMode: 'creator' })).status,
      409,
    )
    assert.equal((await f.json('POST', '/conversations', { requestId })).id, id)
    assert.equal(
      (
        await f.api('POST', path + '/messages', {
          requestId: randomUUID(),
          text: 'Stale standard selection.',
          expectedAssistantMode: 'standard',
        })
      ).status,
      409,
    )
    assert.equal(calls.length, 0)
    const editor = page.locator('[data-composer-input][contenteditable=true]')
    async function send(text, reply) {
      const accepted = page.waitForResponse(
        (r) => r.url() === f.base + path + '/messages' && r.request().method() === 'POST',
      )
      await editor.fill(text)
      await editor.press('Enter')
      const response = await accepted
      const receipt = await response.json()
      assert.equal(response.status(), 200, JSON.stringify(receipt))
      const history = await until(
        () => f.json('GET', path + '/messages'),
        (v) =>
          v.messages.some((m) => m.role === 'assistant' && m.executionId === receipt.executionId) ||
          ['failed', 'cancelled', 'needs-review'].includes(v.latestExecution?.state),
        'settled private turn',
      )
      assert.equal(
        history.messages.find(
          (m) => m.role === 'assistant' && m.executionId === receipt.executionId,
        )?.body,
        reply,
        JSON.stringify(history.latestExecution),
      )
      await page.getByRole('log').getByText(reply, { exact: true }).waitFor()
      return response.request().postDataJSON()
    }
    const first = await send('Prepare a first draft.', 'First creator reply.')
    assert.equal(await environmentPicker.count(), 1)
    assert.equal(
      (await f.api('POST', path + '/messages', { ...first, expectedAssistantMode: 'standard' }))
        .status,
      409,
    )
    assert.equal((await f.api('POST', path + '/messages', first)).status, 200)
    assert.ok(calls[0].tools.some((t) => t.function.name === 'cordis_inspect_list'))
    assert.deepEqual(await f.json('GET', mode), { mode: 'creator', revision: 1, locked: true })
    assert.equal((await f.api('PUT', mode, { mode: 'standard', expectedRevision: 1 })).status, 409)
    await peer.stop()
    await connection
    await page.reload()
    await page.getByText('First creator reply.', { exact: true }).first().waitFor()
    await page.getByText('创造模式', { exact: true }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: '创造模式', exact: true }).count(), 0)
    peer = newPeer()
    await connect()
    await until(
      () => f.json('GET', path + '/context'),
      (x) => x.environments.some((e) => e.supportsCreator && e.online),
      'reconnected with the same private binding',
    )
    const large = await send(
      'Continue the draft. ' + '合成资料。'.repeat(5500),
      'Second creator reply.',
    )
    const stored = await f.ctx.database.pool.query(
      `SELECT cmd.payload->'action' AS action FROM execution_commands cmd JOIN executions e ON e.id=cmd.execution_id WHERE e.conversation_id=$1 AND e.request_id=$2`,
      [id, large.requestId],
    )
    assert.equal(stored.rows[0].action.kind, 'startWithFile')
    assert.equal(stored.rows[0].action.assistantMode, 'creator')
    assert.equal(calls.length, 2)
    assert.ok(
      calls[1].messages.some(
        (m) => m.role === 'assistant' && String(m.content).includes('First creator reply.'),
      ),
    )
    assert.ok(calls[1].tools.some((t) => t.function.name === 'cordis_inspect_query'))
  },
)

test(
  'an older private Node never downgrades a Creator request, and employee conversations keep their own execution policy',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const { id } = await f.json('POST', '/conversations', { assistantMode: 'creator' })
    const path = '/conversations/' + id
    const unavailable = await f.api('POST', path + '/messages', {
      requestId: randomUUID(),
      text: 'Private draft',
      expectedAssistantMode: 'creator',
    })
    assert.equal(unavailable.status, 409)
    assert.equal((await unavailable.json()).error, 'node_creator_capability_required')
    assert.deepEqual((await f.json('GET', path + '/messages')).messages, [])
    assert.deepEqual(f.privateRuns, [])
    assert.deepEqual(
      await f.json('PUT', path + '/assistant-mode', { mode: 'standard', expectedRevision: 0 }),
      { mode: 'standard', revision: 1, locked: false },
    )
    await f.send(id, 'Ordinary private message')
    assert.equal(f.privateRuns.length, 1)
    assert.equal(f.privateRuns[0].assistantMode, undefined)
    const employee = await f.staff('Mode isolation'),
      dialogue = await f.open(employee)
    const employeePath = '/conversations/' + dialogue.id
    assert.equal((await f.api('GET', employeePath + '/assistant-mode')).status, 404)
    assert.equal(
      (
        await f.api('PUT', employeePath + '/assistant-mode', {
          mode: 'creator',
          expectedRevision: 0,
        })
      ).status,
      404,
    )
    const changed = await f.api('POST', employeePath + '/messages', {
      requestId: randomUUID(),
      text: 'Employee draft',
      expectedAssistantMode: 'creator',
    })
    assert.equal(changed.status, 422)
    assert.equal((await changed.json()).error, 'employee_mode_fixed')
    assert.equal(f.seen.length, 0)
  },
)
