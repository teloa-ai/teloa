import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { appendWorkbenchChange } from '../../packages/teloa/platform/lib/domains/events/index.js'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { TurnFileReviews } from '../../packages/teloa/node/lib/turn-file-reviews.js'
import { turnReviewRetentionMs } from '../../packages/teloa/protocol/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { until } from './compose-project.mjs'

import { answer } from './model-response.mjs'

test('empty file reviews do not evict changed turns and expired comparisons disappear', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const reviews = new TurnFileReviews()
  const source = {
    conversationId: randomUUID(),
    messageId: randomUUID(),
    executionId: randomUUID(),
  }
  const file = { path: '/sample.txt', display: 'sample.txt', added: 0, deleted: 0, oversized: true }
  const comparison = { path: file.path, display: file.display, kind: 'oversized' }
  reviews.remember(source, [{ file, comparison }], 1)
  for (let i = 0; i < 20; i++) reviews.remember({ ...source, executionId: randomUUID() }, [], 0)
  assert.deepEqual(reviews.read(source, {}), { kind: 'list', files: [file], total: 1 })
  t.mock.timers.tick(turnReviewRetentionMs)
  assert.equal(reviews.read(source, {}), null)
  reviews.close()
})

test('an older Node can finish a normal chat without turn file review', async (t) => {
  const f = await protocolFixture(t)
  const peer = await openPeer(f.endpoint, f.pairing, f.journal.key)
  f.closePeers(() => peer.stop())
  const { id } = await f.json('POST', '/conversations', { assistantMode: 'standard' })
  const path = '/conversations/' + id + '/messages'
  const input = { requestId: randomUUID(), text: 'Hello' }
  const run = await f.json('POST', path, input)
  const command = await peer.receive('command')
  assert.equal(command.reviewFiles, undefined)
  assert.equal(f.journal.admit(f.pairing.binding, command), 'accepted')
  for (const data of [
    { kind: 'started' },
    { kind: 'messageCommitted', messageId: run.replyMessageId, text: 'Hello back' },
    { kind: 'completed' },
  ]) {
    const event = f.journal.append(f.pairing.binding, run.executionId, data)
    peer.send(event)
    assert.equal((await peer.receive('received')).through, event.seq)
  }
  const history = await f.json('GET', path)
  assert.equal(history.latestExecution.state, 'completed')
  const reply = history.messages.find((message) => message.id === run.replyMessageId)
  assert.equal(reply.body, 'Hello back')
  assert.equal(reply.hasTurnReview, undefined)
})

test(
  'a private conversation edits disposable files in the selected environment; its side question has no tools',
  { timeout: 140000 },
  async (t) => {
    const f = await protocolFixture(t),
      { json } = f
    const root = await realpath(f.dir),
      directory = join(root, 'account'),
      project = join(directory, 'project'),
      scratch = join(directory, 'scratch')
    await mkdir(project, { recursive: true })
    const projectSkill = join(project, '.agents', 'skills', 'sample-inspection')
    await mkdir(projectSkill, { recursive: true })
    await writeFile(
      join(projectSkill, 'SKILL.md'),
      '---\nname: sample-inspection\ndescription: Read the synthetic stock card.\n---\nPrivate fixture instruction body.\n',
    )
    await mkdir(scratch)
    await writeFile(join(project, 'marker.txt'), 'temporary-project-marker')
    const ticket = randomUUID(),
      offered = [],
      observed = [],
      errors = []
    const shell = process.platform === 'win32' ? 'pwsh' : 'bash'
    const script = [
      { tool: 'read', args: { file_path: 'marker.txt' } },
      { tool: 'write', args: { file_path: '../scratch/report.txt', content: 'temporary report' } },
      { tool: 'read', args: { file_path: '../scratch/report.txt' } },
      {
        tool: 'edit',
        args: {
          file_path: '../scratch/report.txt',
          old_string: 'temporary report',
          new_string: 'checked report',
        },
      },
      {
        tool: 'edit',
        args: { file_path: 'missing-file.txt', old_string: 'absent', new_string: 'replacement' },
      },
      {
        tool: shell,
        args: {
          description: 'Check selected directory and child environment',
          command: `node -e "if (process.env.TELOA_TEAM_MODEL_KEY || process.env.DEEPSEEK_API_KEY) process.exit(7); console.log('scoped-shell',process.cwd(),'x'.repeat(5000),'shell-output-end')"`,
        },
      },
      { tool: 'teloa_capabilities', args: {} },
    ]
    let sideCalls = 0
    const provider = createServer(async (req, res) => {
      try {
        assert.ok(
          req.headers.authorization === 'Bearer ' + ticket,
          'expected the synthetic model credential',
        )
        const bytes = []
        for await (const p of req) bytes.push(p)
        const msg = JSON.parse(Buffer.concat(bytes).toString())
        const tools = (msg.tools ?? []).map((item) => item.function.name)
        const side = msg.messages.some(
          (m) =>
            m.role === 'system' &&
            JSON.stringify(m.content).includes('Answer the private question'),
        )
        if (side) {
          assert.ok(JSON.stringify(msg.messages).includes('Explain the selected passage.'))
          assert.deepEqual(tools, [])
          sideCalls++
          return answer(res, msg.model, 'Only explained the selected text.')
        }
        if (!tools.length) return answer(res, msg.model, 'Temporary project check')
        offered.push(tools)
        const done = msg.messages.filter((m) => m.role === 'tool')
        if (done.length) observed.push(JSON.stringify(done.at(-1).content))
        answer(res, msg.model, script[done.length] ?? 'Environment check completed.')
      } catch (e) {
        errors.push(e.message)
        res.writeHead(400)
        res.end()
      }
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    t.after(async () => {
      provider.closeAllConnections()
      await new Promise((resolve) => provider.close(resolve))
    })
    const credential = await json('POST', '/api/credentials', {
      name: '合成工具验收模型',
      value: ticket,
    })
    const model = await json('POST', '/api/accounts', {
      teamId: null,
      name: '工具验收',
      kind: 'model',
      settings: {
        provider: 'openai-compatible',
        model: 'environment-fixture',
        url: 'http://127.0.0.1:' + provider.address().port + '/v1',
        secret: { mode: 'platform', credentialId: credential.id },
      },
    })
    const old = await json('GET', '/api/settings/models')
    await json('PUT', '/api/settings/models', {
      expectedRevision: old.revision,
      preferences: { ...old.preferences, primaryId: model.id, suggestions: false },
    })
    const driverOptions = {
      home: join(root, 'engine'),
      workspace: directory,
      modelKey: async () => '',
    }
    const driver = createDshDriver(driverOptions)
    const peer = new TeloaNode(f.journal, f.pairing, driver, undefined, {
      directory,
      kind: 'computer',
      name: '测试电脑',
      platformHost: false,
    })
    const ready = Promise.withResolvers(),
      connected = peer.connect(f.endpoint, ready.resolve)
    f.closePeers(async () => {
      await peer.stop()
      await connected.catch(() => {})
    })
    await ready.promise
    const conversation = await json('POST', '/conversations/assistant')
    const path = '/conversations/' + conversation.id,
      env = f.pairing.binding.environmentId
    const initial = await until(
      () => json('GET', path + '/context'),
      (ctx) => ctx.environments.some((e) => e.id === env && e.profile),
      'published computer',
    )
    await json('POST', path + '/context', {
      requestId: randomUUID(),
      expectedRevision: initial.revision,
      change: { kind: 'directory', environmentId: env, path: project },
    })
    const input = {
      requestId: randomUUID(),
      text: 'Check the temporary project marker and prepare the test report.',
    }
    const run = await json('POST', path + '/messages', input)
    const completed = await until(
      () => json('GET', path + '/messages'),
      (data) => data.messages.some((m) => m.id === run.replyMessageId),
      'assistant finishes its actual tools',
    )
    const reply = completed.messages.find((m) => m.id === run.replyMessageId)
    assert.equal(reply.body, 'Environment check completed.')
    const source = completed.messages.find((m) => m.id === run.inputMessageId)
    const receipts = await json(
      'GET',
      path +
        '/tool-activity?' +
        new URLSearchParams({ from: source.cursor, through: source.cursor }),
    )
    assert.equal(receipts.conversationId, conversation.id)
    assert.equal(receipts.next, null)
    assert.ok(
      receipts.items.every(
        (row) => row.messageId === source.id && row.executionId === run.executionId,
      ),
    )
    assert.deepEqual(
      receipts.items.map(({ call }) => [call.name, call.state]),
      [
        ['read', 'succeeded'],
        ['write', 'succeeded'],
        ['read', 'succeeded'],
        ['edit', 'succeeded'],
        ['edit', 'failed'],
        [shell, 'succeeded'],
        ['teloa_capabilities', 'succeeded'],
      ],
    )
    const metadata = JSON.stringify(receipts)
    for (const privateValue of [
      ticket,
      project,
      'temporary-project-marker',
      'scoped-shell',
      'report.txt',
      'missing-file.txt',
    ])
      assert.equal(metadata.includes(privateValue), false)
    assert.deepEqual(reply.workingFiles, {
      environmentId: env,
      directory: project,
      paths: [join(scratch, 'report.txt')],
    })
    assert.equal(
      completed.messages.find((m) => m.id === run.inputMessageId).workingFiles,
      undefined,
    )
    assert.equal((await json('GET', path + '/files')).items.length, 0)
    assert.deepEqual(errors, [])
    assert.equal(offered.length, script.length + 1)
    for (const names of offered) {
      for (const name of ['read', 'read_image', 'glob', 'grep', 'write', 'edit', shell])
        assert.ok(names.includes(name), name)
      assert.ok(!names.some((name) => name.startsWith('teloa_material_')))
    }
    assert.match(observed[0], /temporary-project-marker/)
    assert.match(observed[2], /temporary report/)
    assert.match(observed[4], /missing-file\.txt|not found|ENOENT|does not exist/i)
    assert.ok(observed[5].includes('scoped-shell') && observed[5].includes(project), observed[5])
    const catalog = JSON.parse(JSON.parse(observed[6]))
    assert.deepEqual(
      catalog.skills.find((skill) => skill.name === 'sample-inspection'),
      {
        name: 'sample-inspection',
        description: 'Read the synthetic stock card.',
      },
    )
    assert.ok(Array.isArray(catalog.connections))
    assert.ok(Number.isFinite(Date.parse(catalog.observedAt)))
    assert.ok(!JSON.stringify(catalog).includes(project))
    assert.ok(!JSON.stringify(catalog).includes('Private fixture instruction body.'))
    const call = receipts.items.at(-1).call
    assert.equal(call.hasCapabilityObservation, true)
    assert.ok(!metadata.includes('sample-inspection'))
    const observationPath = `${path}/messages/${source.id}/executions/${run.executionId}/tool-calls/${call.id}/capabilities`
    const receipt = await json('GET', observationPath)
    assert.deepEqual(receipt, {
      conversationId: conversation.id,
      messageId: source.id,
      executionId: run.executionId,
      callId: call.id,
      observation: catalog,
    })
    for (const wrong of [
      observationPath.replace(source.id, reply.id),
      observationPath.replace(run.executionId, randomUUID()),
      observationPath.replace('/tool-calls/' + call.id, '/tool-calls/1'),
    ])
      assert.equal((await f.api('GET', wrong)).status, 404)
    assert.equal((await f.api('GET', observationPath + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', observationPath, undefined, '')).status, 401)
    assert.equal(await readFile(join(scratch, 'report.txt'), 'utf8'), 'checked report')
    const repeat = await json('POST', path + '/messages', input)
    assert.equal(repeat.executionId, run.executionId)
    const side = await json('POST', path + '/side-chats', {
      requestId: randomUUID(),
      source: { kind: 'message', messageId: run.inputMessageId },
      quote: 'temporary project marker',
    })
    const thread = path + '/side-chats/' + side.id
    await json('POST', thread + '/questions', {
      requestId: randomUUID(),
      text: 'Explain the selected passage.',
    })
    const history = await until(
      () => json('GET', thread),
      (v) => v.latest?.state === 'completed',
      'side response',
    )
    assert.ok(JSON.stringify(history).includes('Only explained the selected text.'))
    assert.equal(sideCalls, 1)
    assert.equal(offered.length, script.length + 1)
    assert.deepEqual(errors, [])
    assert.equal(await readFile(join(scratch, 'report.txt'), 'utf8'), 'checked report')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(20000)
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const pageUrl = f.base + '/#conversation=' + conversation.id
    let misdirected = true
    await page.route(f.base + observationPath, async (route) => {
      const original = await route.fetch()
      if (misdirected)
        return route.fulfill({
          response: original,
          json: { ...(await original.json()), callId: 1 },
        })
      return route.fulfill({ response: original })
    })
    let shellRequests = 0,
      fileRequests = 0
    page.on('request', (r) => {
      if (new URL(r.url()).pathname.endsWith('/shell-detail')) shellRequests++
      if (new URL(r.url()).pathname.endsWith('/file-detail')) fileRequests++
    })
    await openWorkbenchPage(page, pageUrl, 'signed-in')
    const shellCall = receipts.items.find(({ call }) => call.name === shell).call
    const shellPath = observationPath.replace(
      '/' + call.id + '/capabilities',
      '/' + shellCall.id + '/shell-detail',
    )
    for (const wrong of [
      shellPath.replace(source.id, reply.id),
      shellPath.replace(run.executionId, randomUUID()),
      shellPath.replace('/tool-calls/' + shellCall.id, '/tool-calls/1'),
    ])
      assert.equal((await f.api('POST', wrong, { offset: 0 })).status, 404)
    assert.equal(
      (await f.api('POST', shellPath + '?asEmployee=' + randomUUID(), { offset: 0 })).status,
      403,
    )
    assert.equal((await f.api('POST', shellPath, { offset: 0 }, '')).status, 401)
    const group = page.locator(
      '[data-chat-group-key="' + run.executionId + ':' + shellCall.group + '"]',
    )
    const toggle = group.locator('[data-process-activity]')
    await toggle.waitFor()
    await toggle.click()
    const readCall = receipts.items.find(({ call }) => call.name === 'read').call
    const filePath = (position) =>
      observationPath.replace('/' + call.id + '/capabilities', '/' + position + '/file-detail')
    const readPath = filePath(readCall.id)
    assert.equal(fileRequests, 0)
    assert.equal((await f.api('POST', readPath, { offset: 0 }, '')).status, 401)
    assert.equal(
      (await f.api('POST', readPath + '?asEmployee=' + randomUUID(), { offset: 0 })).status,
      403,
    )
    assert.equal(
      (await f.api('POST', readPath.replace(source.id, reply.id), { offset: 0 })).status,
      404,
    )
    assert.equal((await f.api('POST', filePath(shellCall.id), { offset: 0 })).status, 404)
    await writeFile(join(project, 'marker.txt'), 'changed after the original read')
    const inspectFile = group.locator('[data-tool-call="' + readCall.id + '"] button')
    await inspectFile.press('Enter')
    const fileDetail = group.locator('[data-private-file-detail]')
    const fileOutput = fileDetail.locator('[data-file-part=output]')
    await fileOutput.filter({ hasText: 'temporary-project-marker' }).waitFor()
    assert.equal(
      JSON.parse(await fileDetail.locator('[data-file-part=input]').textContent()).file_path,
      'marker.txt',
    )
    assert.doesNotMatch(await fileOutput.textContent(), /changed after the original read/)
    assert.equal(fileRequests, 1)
    await inspectFile.press('Enter')
    for (const expected of script.filter(({ tool }) => tool === 'write' || tool === 'edit')) {
      const matching = receipts.items.filter(({ call }) => call.name === expected.tool)
      const selected = matching.find(
        ({ call }) =>
          call.state === (expected.args.file_path === 'missing-file.txt' ? 'failed' : 'succeeded'),
      )
      const actual = await json('POST', filePath(selected.call.id), { offset: 0 })
      assert.deepEqual(JSON.parse(actual.page.input), expected.args)
      assert.equal(actual.name, expected.tool)
      assert.ok(actual.page.output.trim(), 'the original outcome is available')
    }
    const inspectShell = group.locator('[data-tool-call="' + shellCall.id + '"] button')
    await inspectShell.waitFor()
    assert.equal(shellRequests, 0)
    const [first] = await Promise.all([
      page.waitForResponse((r) => r.url() === f.base + shellPath),
      inspectShell.press('Enter'),
    ])
    assert.equal(first.status(), 200, await first.text())
    assert.match(first.headers()['cache-control'], /no-store/)
    const shellDetail = group.locator('[data-private-shell-detail]')
    await shellDetail.locator('[data-shell-part=input]').waitFor()
    assert.equal(
      JSON.parse(await shellDetail.locator('[data-shell-part=input]').textContent()).command,
      script[5].args.command,
    )
    const shellOutput = shellDetail.locator('[data-shell-part=output]')
    assert.ok((await shellOutput.textContent()).includes(project))
    assert.ok(!(await shellOutput.textContent()).includes('shell-output-end'))
    const continuation = f.holdNextResponse('POST', shellPath)
    const refreshing = Promise.withResolvers(),
      releaseRefresh = Promise.withResolvers()
    const toolActivity = (url) =>
      url.pathname === '/conversations/' + conversation.id + '/tool-activity'
    const holdRefresh = async (route) => {
      refreshing.resolve()
      await releaseRefresh.promise
      await route.continue().catch(() => {})
    }
    try {
      await shellDetail.getByRole('button', { name: '继续查看' }).press('Enter')
      assert.equal(await continuation.received, 200)
      await page.route(toolActivity, holdRefresh)
      await f.ctx.database.transaction((client) =>
        appendWorkbenchChange(client, f.pairing.binding.workspaceId, {
          kind: 'toolActivityChanged',
          conversationId: conversation.id,
          executionId: run.executionId,
        }),
      )
      await refreshing.promise
      await shellDetail.waitFor()
      await shellOutput.waitFor({ state: 'hidden' })
    } finally {
      continuation.release()
      releaseRefresh.resolve()
      await page.unroute(toolActivity, holdRefresh)
    }
    await shellOutput.filter({ hasText: 'shell-output-end' }).waitFor()
    assert.ok(
      await shellDetail.evaluate((el) => el.ownerDocument.activeElement === el),
      'keyboard focus stays with the Shell detail after the last page',
    )
    assert.equal(shellRequests, 2)
    await inspectShell.press('Enter')
    assert.equal(await shellOutput.count(), 0)
    await peer.stop()
    await connected
    await inspectFile.press('Enter')
    await fileDetail
      .getByRole('alert')
      .filter({ hasText: /重连|重新连接/ })
      .waitFor()
    assert.equal(await fileOutput.count(), 0)
    await inspectShell.press('Enter')
    await shellDetail
      .getByRole('alert')
      .filter({ hasText: /重连|重新连接/ })
      .waitFor()
    assert.equal(await shellOutput.count(), 0)
    assert.equal(offered.length, script.length + 1)
    const persisted = await f.ctx.database.pool.query(
      'SELECT payload FROM execution_events WHERE execution_id=$1 UNION ALL SELECT to_jsonb(c) FROM conversation_tool_calls c WHERE execution_id=$1 UNION ALL SELECT to_jsonb(m) FROM conversation_messages m WHERE execution_id=$1',
      [run.executionId],
    )
    assert.ok(persisted.rowCount > 0)
    assert.ok(!JSON.stringify(persisted.rows).includes('scoped-shell'))
    assert.ok(!JSON.stringify(persisted.rows).includes('shell-output-end'))
    assert.doesNotMatch(
      JSON.stringify(persisted.rows),
      /temporary-project-marker|checked report|old_string|temporary report/,
    )
    const legacy = await openPeer(f.endpoint, f.pairing, f.journal.key, { versions: [12] })
    try {
      const response = await f.api('POST', shellPath, { offset: 0 })
      assert.equal(response.status, 409)
      assert.equal((await response.json()).error, 'shell_detail_unsupported')
    } finally {
      await legacy.stop()
    }
    const priorVersion = await openPeer(f.endpoint, f.pairing, f.journal.key, { versions: [19] })
    try {
      const response = await f.api('POST', readPath, { offset: 0 })
      assert.equal(response.status, 409)
      assert.equal((await response.json()).error, 'file_detail_unsupported')
    } finally {
      await priorVersion.stop()
    }
    const resumeDriver = process.env.TELOA_DSH_CANDIDATE_ADAPTER
      ? (await import(pathToFileURL(process.env.TELOA_DSH_CANDIDATE_ADAPTER).href)).createDshDriver(
          driverOptions,
        )
      : driver
    const resumed = new TeloaNode(f.journal, f.pairing, resumeDriver, undefined, {
      directory,
      kind: 'computer',
      name: '测试电脑',
      platformHost: false,
    })
    const reconnected = Promise.withResolvers()
    const running = resumed.connect(f.endpoint, reconnected.resolve)
    try {
      await reconnected.promise
      await page.setViewportSize({ width: 390, height: 844 })
      await fileDetail.getByRole('button', { name: '重试', exact: true }).press('Enter')
      await fileOutput.filter({ hasText: 'temporary-project-marker' }).waitFor()
      await inspectFile.press('Enter')
      await shellDetail.getByRole('button', { name: '重试', exact: true }).press('Enter')
      await shellOutput.filter({ hasText: 'scoped-shell' }).waitFor()
      assert.ok(
        await shellDetail.evaluate((el) => el.ownerDocument.activeElement === el),
        'keyboard focus stays with the original Shell detail after reconnecting',
      )
      assert.equal(offered.length, script.length + 1)
      await page.setViewportSize({ width: 1366, height: 900 })
    } finally {
      await resumed.stop()
      await running
    }
    await inspectShell.press('Enter')
    const card = page.getByRole('region', { name: '结果中的 Teloa 能力' })
    const summary = page.locator('[data-chat-group-key]').filter({ has: card })
    const skill = card.getByText('sample-inspection · Read the synthetic stock card.', {
      exact: true,
    })
    const retry = summary.getByRole('button', { name: '重试', exact: true })
    await retry.waitFor()
    assert.equal(await skill.count(), 0)
    misdirected = false
    await retry.press('Enter')
    await skill.waitFor()
    assert.ok(
      await summary.evaluate((el) => el.contains(el.ownerDocument.activeElement)),
      'keyboard focus stays in the original capability summary after retrying',
    )
    await card.getByRole('button', { name: '查看原生工具轨迹' }).press('Enter')
    const callRow = `[data-chat-group-key="${run.executionId}:${call.group}"] [data-tool-call="${call.id}"]`
    await page.locator(callRow + ':focus').waitFor()
    const row = page.locator(callRow)
    const inspect = row.getByRole('button', { name: '查看', exact: true })
    const output = page.getByRole('region', { name: '输出 · teloa_capabilities' })
    const body = output.locator('[data-tool-output-text]')
    await body.waitFor()
    assert.deepEqual(JSON.parse(await body.textContent()), catalog)
    await inspect.press('Enter')
    assert.equal(await inspect.getAttribute('aria-expanded'), 'false')
    await output.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 390, height: 844 })
    misdirected = true
    await inspect.press('Enter')
    await output.getByRole('alert').waitFor()
    assert.equal(await body.count(), 0, 'another call cannot supply the selected tool result')
    misdirected = false
    await output.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await body.waitFor()
    assert.ok(
      await output.evaluate((el) => el.ownerDocument.activeElement === el),
      'keyboard focus stays on the selected capability output after retrying',
    )
    assert.deepEqual(JSON.parse(await body.textContent()), catalog)
    await card.getByRole('button', { name: '打开对应工作会话' }).press('Enter')
    assert.equal(
      await page.locator('[data-message-id]:focus').getAttribute('data-message-id'),
      source.id,
    )
    const [narrowReceipt] = await Promise.all([
      page.waitForResponse(
        (response) => response.url() === f.base + observationPath && response.ok(),
      ),
      page.reload({ waitUntil: 'domcontentloaded' }),
    ])
    assert.deepEqual(await narrowReceipt.json(), receipt)
    await skill.waitFor()
    const box = await card.boundingBox()
    assert.ok(box.width > 0 && box.x >= 0 && box.x + box.width <= 391)
    await card.getByRole('button', { name: '查看原生工具轨迹' }).press('Enter')
    await body.waitFor()
    const bounds = await output.boundingBox()
    assert.ok(bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= 391)
    assert.deepEqual(JSON.parse(await body.textContent()), catalog)
    // Hold the ordinary refresh after the user has opened this call, then withdraw access.
    const toolPage = (url) => url.pathname === path + '/tool-activity'
    const release = Promise.withResolvers()
    await page.route(toolPage, async (route) => {
      await release.promise
      await route.fulfill({ status: 403, json: { error: 'owner_required' } })
    })
    try {
      const next = page.waitForRequest((req) => toolPage(new URL(req.url())))
      await page.evaluate(() => globalThis.document.dispatchEvent(new Event('visibilitychange')))
      await next
      await body.waitFor({ state: 'hidden' })
      assert.ok(await output.isVisible(), 'retain the selected row while rechecking its receipt')
      assert.ok(await output.getByRole('status').isVisible())
      assert.equal(await skill.count(), 0)
    } finally {
      release.resolve()
    }
    await output.waitFor({ state: 'hidden' })
    await card.waitFor({ state: 'hidden' })
    assert.equal(await body.count(), 0)
    assert.equal(offered.length, script.length + 1)
    assert.equal(sideCalls, 1)
  },
)

test(
  'private replies automatically show only actual turn changes from their original Node',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t),
      { json } = f
    const workspace = join(await realpath(f.dir), 'review-workspace')
    await mkdir(workspace)
    execFileSync('git', ['init', '-q'], { cwd: workspace })
    const file = join(workspace, 'review.txt'),
      outside = join(await realpath(f.dir), 'outside.txt')
    const before = 'fixture-before-697a\n',
      after = 'fixture-after-697a\n'
    await writeFile(file, before)
    await writeFile(join(workspace, 'unreviewed.txt'), 'pre-existing work')
    const provider = createServer(async (req, res) => {
      const bytes = []
      for await (const part of req) bytes.push(part)
      const body = JSON.parse(Buffer.concat(bytes).toString())
      const turn = body.messages.slice(body.messages.findLastIndex(({ role }) => role === 'user'))
      const step = turn.filter(({ role }) => role === 'tool').length
      const active = JSON.stringify(turn[0]).includes('Review this fixture edit.')
      const commands = active
        ? [
            { tool: 'read', args: { file_path: 'review.txt' } },
            { tool: 'write', args: { file_path: 'review.txt', content: 'fixture-middle-697a\n' } },
            {
              tool: 'edit',
              args: {
                file_path: 'review.txt',
                old_string: 'fixture-middle-697a',
                new_string: after.trim(),
              },
            },
            {
              tool: 'write',
              args: { file_path: '../outside.txt', content: 'fixture-outside-697a\n' },
            },
            {
              tool: process.platform === 'win32' ? 'pwsh' : 'bash',
              args: {
                description: 'Write synthetic Git fixture',
                command: `node -e "require('node:fs').writeFileSync('shell-reviewed.txt', 'fixture-shell-697a')"`,
              },
            },
          ]
        : []
      answer(
        res,
        body.model,
        body.tools?.length ? (commands[step] ?? 'Fixture edit complete.') : 'Fixture review',
      )
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    t.after(() => {
      provider.closeAllConnections()
      return new Promise((done) => provider.close(done))
    })
    const credential = await json('POST', '/api/credentials', {
      name: 'Synthetic file review',
      value: randomUUID(),
    })
    const model = await json('POST', '/api/accounts', {
      teamId: null,
      name: 'Synthetic file review',
      kind: 'model',
      settings: {
        provider: 'openai-compatible',
        model: 'review-fixture',
        url: `http://127.0.0.1:${provider.address().port}/v1`,
        secret: { mode: 'platform', credentialId: credential.id },
      },
    })
    const settings = await json('GET', '/api/settings/models')
    await json('PUT', '/api/settings/models', {
      expectedRevision: settings.revision,
      preferences: { ...settings.preferences, primaryId: model.id, suggestions: false },
    })
    const node = new TeloaNode(
      f.journal,
      f.pairing,
      createDshDriver({ home: join(f.dir, 'review-engine'), workspace, modelKey: async () => '' }),
      undefined,
      { directory: workspace, kind: 'computer', name: 'Review computer', platformHost: false },
    )
    const ready = Promise.withResolvers(),
      running = node.connect(f.endpoint, ready.resolve)
    f.closePeers(async () => {
      await node.stop()
      await running.catch(() => {})
    })
    await ready.promise
    const { id } = await json('POST', '/conversations', { assistantMode: 'standard' })
    const path = `/conversations/${id}`
    await until(
      () => json('GET', path + '/context'),
      (ctx) => ctx.environments.some(({ profile }) => profile),
      'review Node profile',
    )
    const unreviewed = await json('POST', path + '/messages', {
      requestId: randomUUID(),
      text: 'Answer without changing a file.',
    })
    const readyRun = (data) => data.latestExecution?.state === 'completed'
    await until(() => json('GET', path + '/messages'), readyRun, 'default turn completed')
    const endpoint = (run) =>
      `${path}/messages/${run.replyMessageId}/executions/${run.executionId}/turn-review`
    assert.equal((await f.api('POST', endpoint(unreviewed), {})).status, 404)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(20000)
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await openWorkbenchPage(page, f.base + '/#conversation=' + id, 'signed-in')
    const editor = page.locator('[data-composer-input]')
    await editor.waitFor()
    await page.locator('[data-message-id="' + unreviewed.replyMessageId + '"]').waitFor()
    assert.equal(await page.getByRole('button', { name: '留存本轮文件差异' }).count(), 0)
    assert.equal(await page.locator('[data-changed-files]').count(), 0)
    const detailReads = []
    page.on('request', (request) => {
      if (request.url().endsWith('/turn-review') && request.postDataJSON()?.index !== undefined)
        detailReads.push(request.postDataJSON().index)
    })
    await editor.fill('Review this fixture edit.')
    const [sent] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === f.base + path + '/messages' && response.request().method() === 'POST',
      ),
      page.getByRole('button', { name: '发送消息', exact: true }).click(),
    ])
    assert.equal(sent.status(), 200, await sent.text())
    const run = await sent.json(),
      payload = sent.request().postDataJSON()
    assert.equal(payload.reviewFiles, undefined)
    await until(
      () => json('GET', path + '/messages'),
      (data) => data.latestExecution?.id === run.executionId && readyRun(data),
      'reviewed turn completed',
    )
    const originalRow = page.locator('[data-message-id="' + run.replyMessageId + '"]')
    const card = originalRow.locator('[data-changed-files]')
    await card.waitFor()
    assert.equal(await page.locator('[data-changed-files]').count(), 1)
    const box = await card.boundingBox()
    assert.ok(box.width > 0 && box.x >= 0 && box.x + box.width <= 391)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await card.waitFor()
    assert.deepEqual(detailReads, [])
    assert.equal(await readFile(outside, 'utf8'), 'fixture-outside-697a\n')
    assert.equal(await readFile(file, 'utf8'), after)
    const review = await json('POST', endpoint(run), {})
    assert.equal(review.kind, 'list')
    assert.ok(
      review.files.some(({ path }) => path === file),
      JSON.stringify(review),
    )
    assert.ok(
      review.files.some(({ path }) => path === join(workspace, 'shell-reviewed.txt')),
      JSON.stringify(review),
    )
    assert.ok(!review.files.some(({ path }) => path === join(workspace, 'unreviewed.txt')))
    assert.equal(
      (await f.api('POST', endpoint(run) + '?asEmployee=' + randomUUID(), {})).status,
      403,
    )
    assert.equal(
      (
        await f.api(
          'POST',
          endpoint(run).replace(run.replyMessageId, unreviewed.replyMessageId),
          {},
        )
      ).status,
      404,
    )
    assert.equal((await json('POST', path + '/messages', payload)).executionId, run.executionId)
    assert.equal(
      (await json('GET', path + '/message-requests/' + payload.requestId)).reviewFiles,
      undefined,
    )
    assert.equal(
      (await f.api('POST', path + '/messages', { ...payload, reviewFiles: true })).status,
      409,
    )
    // Opening a row uses its original capture, even after the underlying file changes.
    await writeFile(file, 'changed after the original turn')
    const second = review.files[1]
    await card
      .getByRole('button', { name: '查看 ' + second.display + ' 的改动', exact: true })
      .press('Enter')
    const drawer = page.getByRole('dialog', { name: '本轮文件差异', exact: true })
    const selector = drawer.getByRole('button', { name: '选择要查看的文件' })
    assert.equal(await selector.getAttribute('data-review-file'), second.path)
    await drawer.locator('[data-review-view]').waitFor()
    assert.deepEqual(detailReads, [1])
    if (second.path !== file) {
      await selector.press('Enter')
      await page.getByRole('menu').getByText('review.txt', { exact: true }).press('Enter')
    }
    await drawer.getByText(before.trim(), { exact: true }).waitFor()
    await drawer.getByText(after.trim(), { exact: true }).waitFor()
    assert.doesNotMatch(
      await drawer.innerText(),
      /fixture-middle-697a|changed after the original turn/,
    )
    assert.equal(
      detailReads.at(-1),
      review.files.findIndex((entry) => entry.path === file),
    )
    const saved = await f.ctx.database.pool.query(
      'SELECT payload FROM execution_events WHERE execution_id=$1 UNION ALL SELECT payload FROM execution_commands WHERE execution_id=$1 UNION ALL SELECT to_jsonb(m) FROM conversation_messages m WHERE execution_id=$1',
      [run.executionId],
    )
    assert.doesNotMatch(JSON.stringify(saved.rows), /fixture-before-697a|fixture-after-697a/)
    await drawer.getByRole('button', { name: '关闭', exact: true }).click()
    const legacyInput = {
      requestId: randomUUID(),
      text: 'Answer without changing a file.',
      reviewFiles: true,
    }
    const legacy = await json('POST', path + '/messages', legacyInput)
    await until(
      () => json('GET', path + '/messages'),
      (data) => data.latestExecution?.id === legacy.executionId && readyRun(data),
      'legacy opt-in completed',
    )
    assert.equal(
      (await json('GET', path + '/message-requests/' + legacyInput.requestId)).reviewFiles,
      true,
    )
    assert.equal(
      (await json('POST', path + '/messages', legacyInput)).executionId,
      legacy.executionId,
    )
    assert.equal(await page.locator('[data-changed-files]').count(), 1)
    await node.stop()
    await running
    await page.reload({ waitUntil: 'domcontentloaded' })
    await originalRow.waitFor()
    assert.equal(await originalRow.locator('[data-changed-files]').count(), 0)
  },
)
