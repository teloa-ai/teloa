import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { answer } from './model-response.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { until } from './compose-project.mjs'

test(
  'the private assistant delivers a confirmed brief in the original directory for its owner to accept',
  { timeout: 120000 },
  async (t) => {
    const visits = []
    const f = await pairedEnvironments(
      t,
      async (turn) => {
        const context = turn.text.split('\nWork context: ')[1]
        if (!context) return '这是尚未交办的私人内容'
        const brief = JSON.parse(context)
        turn.onExecutionTeam({
          members: [{ id: 'lead', name: 'lead', status: 'inactive' }],
          tasks: [
            {
              id: 'task-1',
              subject: '核对三件库存样品',
              description: '用本次交办的资料核对编号。',
              status: 'completed',
              ownerName: 'lead',
              ready: false,
              blockedBy: [],
              writeScopes: [],
              writeScopeWarnings: [],
            },
          ],
        })
        visits.push({
          brief,
          directory: turn.workspace,
          model: turn.model?.name,
          materials: !!turn.materials,
        })
        return JSON.stringify({
          action: 'submit',
          report: {
            title: '库存简报',
            body: '已核对三件样品。',
            basis: brief.basis,
            gaps: [],
            evidence: [],
          },
        })
      },
      undefined,
      undefined,
      { reportsExecutionTeam: true },
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const team = await recordTeam(f.json, '库存团队')
    const model = await f.json('POST', '/api/accounts', {
      name: '合成库存模型',
      kind: 'model',
      teamId: null,
      settings: {
        provider: 'openai-compatible',
        model: 'report-fixture',
        url: 'http://127.0.0.1:9/v1',
        secret: { mode: 'none' },
      },
    })
    const old = await f.json('GET', '/api/settings/models')
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: old.revision,
      preferences: { ...old.preferences, primaryId: model.id },
    })
    const change = (expectedRevision, change) =>
      f.json('POST', f.root + '/context', { expectedRevision, requestId: randomUUID(), change })
    await change(0, { kind: 'team', teamId: team.id })
    await change(1, { kind: 'directory', environmentId: f.personal.id, path: f.personal.project })
    await f.json('POST', f.root + '/messages', {
      requestId: randomUUID(),
      text: '仅在原私人对话中保留的样本',
    })
    const messages = await until(
      () => f.json('GET', f.root + '/messages'),
      (v) => v.messages.length === 2,
      'private reply',
    )
    const replyId = messages.messages.find((m) => m.role === 'assistant').id
    const source = f.root + '/messages/' + replyId + '/tasks'
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const ctx = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1340, height: 860 },
    })
    assert.ok(
      (
        await ctx.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await ctx.newPage()
    page.setDefaultTimeout(12000)
    await openWorkbenchPage(page, f.base + '/#conversation=' + f.conversation.id, 'signed-in')
    await page
      .locator('[data-message-id="' + replyId + '"]')
      .getByRole('button', { name: '新建任务', exact: true })
      .click()
    const dialog = page.getByRole('dialog')
    assert.ok((await dialog.innerText()).includes('库存团队'))
    assert.ok((await dialog.innerText()).includes(f.personal.project))
    await dialog.getByRole('textbox').nth(0).fill('核对三件样品')
    await dialog.getByRole('textbox').nth(1).fill('只使用三件合成样品写简报')
    await dialog.getByRole('textbox').nth(2).fill('写明样品数')
    const reply = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url() === f.base + source,
    )
    await dialog.getByRole('button', { name: '创建任务', exact: true }).click()
    const sent = await reply
    assert.equal(sent.status(), 200)
    const request = sent.request().postDataJSON(),
      receipt = await sent.json()
    assert.equal(receipt.teamId, team.id)
    assert.equal(request.place.directory, f.personal.project)
    await page.getByRole('heading', { name: '核对三件样品', exact: true }).waitFor()
    const task = '/api/teams/' + team.id + '/assignments/' + receipt.taskId
    const directory = await f.json('GET', '/api/work/tasks/' + receipt.taskId)
    assert.equal(directory.sourceConversationId, f.conversation.id)
    assert.equal(directory.sourceMessageId, messages.messages.at(-1).id)
    assert.equal(directory.employeeId, null)
    assert.deepEqual(directory.reviewer, { kind: 'owner' })
    await f.json('POST', '/api/teams/' + team.id + '/lifecycle', {
      action: 'archive',
      requestId: randomUUID(),
      expectedRevision: 0,
    })
    const archived = await f.api('POST', source, { ...request, requestId: randomUUID() })
    assert.equal(archived.status, 409)
    assert.equal((await archived.json()).error, 'team_archived')
    await change(2, { kind: 'environment', environmentId: f.container.id })
    assert.deepEqual(await f.json('POST', source, request), receipt)
    assert.equal((await f.api('POST', source, { ...request, requestId: randomUUID() })).status, 409)
    assert.equal((await f.api('POST', source, { ...request, title: '改动同一确认' })).status, 409)
    assert.equal((await f.json('GET', source)).total, 1)
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      const result = await until(
        () => f.json('GET', task),
        (r) => ['blocked', 'awaiting-review'].includes(r.state),
        'assistant report',
      )
      assert.equal(
        result.state,
        'awaiting-review',
        JSON.stringify(await f.json('GET', task + '/runs')),
      )
      assert.equal(visits.length, 1)
      assert.equal(visits[0].directory, f.personal.project)
      assert.equal(visits[0].model, 'report-fixture')
      assert.equal(visits[0].materials, false)
      assert.equal(visits[0].brief.goal, request.goal)
      assert.equal(visits[0].brief.criteria, request.criteria)
      assert.doesNotMatch(JSON.stringify(visits), /仅在原私人对话|尚未交办/)
      const v1 = await f.json('GET', task + '/delivery/versions/1')
      assert.deepEqual(v1.author, { kind: 'assistant', id: null })
      assert.equal(v1.status, 'submitted')
      assert.equal(
        (await f.api('GET', task + '/delivery/versions/1?asEmployee=' + team.employees[0].id))
          .status,
        404,
      )
      await page.reload()
      const process = '/api/work/tasks/' + receipt.taskId + '/executions'
      const turn = (await f.json('GET', process)).items.find((r) => r.hasExecutionTeam)
      assert.ok(turn)
      assert.equal(
        (await f.json('GET', process + '/' + turn.id + '/team')).view.tasks[0].status,
        'completed',
      )
      assert.equal((await f.api('GET', f.root + '/executions/' + turn.id + '/team')).status, 404)
      const configuration = f.holdSuccessfulResponses(
        'GET',
        process + '/' + turn.id + '/configuration',
      )
      const detail = page.locator('[data-execution-detail="' + turn.id + '"]')
      const checklist = detail.getByRole('button', { name: '执行小组' })
      try {
        await page.locator('[data-execution-id="' + turn.id + '"]').click()
        await until(configuration.count, (n) => n > 0, 'the execution configuration request')
        await checklist.scrollIntoViewIfNeeded()
        const pressed = await checklist.boundingBox()
        assert.ok(pressed)
        const x = pressed.x + pressed.width / 2
        const y = pressed.y + pressed.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        configuration.release()
        await detail.locator('[data-run-input]').waitFor()
        await until(
          () => checklist.boundingBox(),
          (current) => current && y < current.y,
          'the checklist trigger moved below the original press',
        )
        await page.mouse.up()
        await page.mouse.move(0, 0)
      } finally {
        configuration.release()
      }
      const group = page.getByRole('dialog', { name: '执行小组' })
      await group.getByText('核对三件库存样品').waitFor()
      assert.equal(
        await group.evaluate((dialog) => dialog.contains(dialog.ownerDocument.activeElement)),
        true,
      )
      await page.keyboard.press('Escape')
      const modelHistory = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/executions/' + turn.id + '/model-usage',
      )
      await page
        .locator('[data-execution-detail="' + turn.id + '"]')
        .getByRole('button', { name: '模型调用记录' })
        .click()
      assert.ok((await modelHistory).ok())
      await page.getByRole('dialog', { name: '模型调用记录' }).waitFor()
      await page.keyboard.press('Escape')
      const completion = page.locator('[data-work-delivery="' + receipt.taskId + '"]')
      await completion.locator('form textarea').last().fill('已核对三件')
      await completion.getByRole('button', { name: '验收通过', exact: true }).click()
      const accepted = await until(
        () => f.json('GET', task + '/delivery/versions/1'),
        (r) => r.status === 'accepted',
        'the owner accepts the submitted version',
      )
      assert.equal(accepted.status, 'accepted')
      assert.equal(accepted.decisions.at(-1).actor.kind, 'owner')
      assert.equal((await f.json('GET', source)).items[0].state, 'completed')
      assert.equal((await f.json('GET', f.root + '/messages')).messages.length, 2)
    } finally {
      await worker.close()
    }
  },
)

function offlineReportOnPrivateNode(direction) {
  return async (t) => {
    const f = await protocolFixture(t)
    const workspace = await realpath(f.dir)
    const received = []
    const model = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const prompt = body.messages.findLast(
        (m) =>
          m.role === 'user' &&
          typeof m.content === 'string' &&
          m.content.includes('\nWork context: '),
      )?.content
      if (!prompt) {
        answer(res, body.model, 'Private source ready.')
        return
      }
      const brief = JSON.parse(prompt.split('\nWork context: ')[1])
      received.push({ brief, model: body.model })
      const report = {
        title: 'Offline report',
        body: 'The samples match.',
        basis: brief.basis,
        gaps: [],
        evidence: [],
      }
      answer(
        res,
        body.model,
        JSON.stringify(
          brief.title === 'Invalid review'
            ? { action: 'review', decision: 'accept', reason: 'Self review' }
            : { action: 'submit', report },
        ),
      )
    })
    model.listen(0, '127.0.0.1')
    await once(model, 'listening')
    let stop, worker
    f.closePeers(async () => {
      try {
        await stop?.()
        await worker?.close()
      } finally {
        model.closeAllConnections()
        await new Promise((r) => model.close(r))
      }
    })
    const config = await f.json('POST', '/api/accounts', {
      name: 'Scoped model',
      kind: 'model',
      teamId: null,
      settings: {
        provider: 'openai-compatible',
        model: 'offline-report',
        url: 'http://127.0.0.1:' + model.address().port + '/v1',
        secret: { mode: 'none' },
      },
    })
    const settings = await f.json('GET', '/api/settings/models')
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: settings.revision,
      preferences: { ...settings.preferences, primaryId: config.id, suggestions: false },
    })
    const chat = await f.json('POST', '/conversations/assistant'),
      root = '/conversations/' + chat.id
    async function connect() {
      const driver = createDshDriver({
        home: join(workspace, 'runtime'),
        workspace,
        modelKey: async () => '',
      })
      const node = new TeloaNode(f.journal, f.pairing, driver, undefined, {
        directory: workspace,
        name: 'Report desk',
        kind: 'computer',
      })
      const abort = new AbortController(),
        ready = Promise.withResolvers()
      if (direction === 'listen') {
        const route = '/api/nodes/' + f.pairing.binding.nodeId + '/connection'
        const listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
          onReady: ready.resolve,
        })
        stop = async () => {
          await f.json('PUT', route, { endpoint: null })
          await node.stop()
          await listener.close()
          stop = undefined
        }
        await f.json('PUT', route, { endpoint: listener.endpoint.href })
        await ready.promise
      } else {
        const loop = node.connect(f.endpoint, ready.resolve, abort.signal)
        void loop.catch(() => {})
        stop = async () => {
          abort.abort()
          await loop.catch(() => {})
          await node.stop()
          stop = undefined
        }
        await Promise.race([ready.promise, loop])
      }
      await until(
        () => f.json('GET', root + '/context'),
        (p) => p.environments.some((e) => e.online && e.profile?.directory === workspace),
        'paired directory',
      )
    }
    await connect()
    await f.json('POST', root + '/messages', {
      requestId: randomUUID(),
      text: 'Keep this earlier transcript private',
    })
    const messages = await until(
      () => f.json('GET', root + '/messages'),
      (r) => r.messages.length === 2,
      'real DSH private reply',
    )
    const handoff = root + '/messages/' + messages.messages[0].id + '/tasks'
    const input = {
      requestId: randomUUID(),
      title: 'Offline intake',
      goal: 'Check the chosen samples',
      criteria: 'State the result',
      place: {
        revision: 0,
        environmentId: f.pairing.binding.environmentId,
        directory: workspace,
      },
    }
    await stop()
    const old = await openPeer(f.endpoint, f.pairing, f.journal.key)
    stop = old.stop
    const outdated = await f.api('POST', handoff, input)
    assert.equal(outdated.status, 409)
    assert.equal((await outdated.json()).error, 'node_assistant_report_capability_required')
    await stop()
    stop = undefined
    await until(
      () => f.json('GET', root + '/context'),
      (p) => p.environments.every((e) => !e.online),
      'original Node offline',
    )
    const [receipt, same] = await Promise.all([
      f.json('POST', handoff, input),
      f.json('POST', handoff, input),
    ])
    assert.deepEqual(receipt, same)
    const projection = await f.json('GET', '/api/work/tasks/' + receipt.taskId)
    assert.equal(projection.teamName, '通用团队')
    const task = '/api/teams/' + receipt.teamId + '/assignments/' + receipt.taskId
    assert.equal((await f.json('GET', task + '/runs')).issued, 0)
    worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    await connect()
    const result = await until(
      () => f.json('GET', task),
      (r) => ['awaiting-review', 'blocked'].includes(r.state),
      'DSH delivers queued brief',
    )
    assert.equal(
      result.state,
      'awaiting-review',
      JSON.stringify({ received, runs: await f.json('GET', task + '/runs') }),
    )
    assert.equal(received.length, 1)
    assert.equal(received[0].model, 'offline-report')
    assert.doesNotMatch(JSON.stringify(received), /earlier transcript/)
    const first = await f.json('GET', task + '/delivery/versions/1')
    assert.equal(first.report.body, 'The samples match.')
    assert.deepEqual(first.decisions, [])
    const invalid = await f.json('POST', handoff, {
      ...input,
      requestId: randomUUID(),
      title: 'Invalid review',
    })
    const second = '/api/teams/' + invalid.teamId + '/assignments/' + invalid.taskId
    await until(
      () => f.json('GET', second),
      (r) => r.state === 'blocked',
      'assistant cannot review its own work',
    )
    assert.deepEqual((await f.json('GET', second + '/delivery')).versions, [])
    assert.equal((await f.json('GET', task + '/delivery/versions/1')).status, 'submitted')
  }
}

for (const direction of ['connect', 'listen'])
  test(
    'offline intake in the general team resumes with the pinned DSH when the private Node uses ' +
      direction,
    { timeout: 120000 },
    offlineReportOnPrivateNode(direction),
  )
