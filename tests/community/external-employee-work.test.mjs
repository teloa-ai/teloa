import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { TeloaClient, verifyWebhook } from '../../packages/teloa/sdk/index.mjs'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'work for a different externally authorized employee receives a separate number and leaves the original release intact',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const performer = (label) => async (turn) => {
      const work = JSON.parse(turn.text.split('\nWork context: ')[1])
      return JSON.stringify({
        action: 'submit',
        report: { title: label, body: label, basis: work.source.basis, evidence: [], gaps: [] },
      })
    }
    const first = await f.staff('Synthetic receiver A', {
      driver: performer('First approved result'),
    })
    const next = await f.staff('Synthetic receiver B', {
      driver: performer('Other approved result'),
    })
    const route = '/api/employee-integrations'
    const { employees } = await f.json('GET', route)
    const grant = (id) => ({ id, versionId: employees.find((item) => item.id === id).versionId })
    const issue = async (name, ids) =>
      new TeloaClient({
        baseUrl: f.base,
        apiKey: (
          await f.json('POST', route, {
            name,
            requestId: randomUUID(),
            employees: ids.map(grant),
            permissions: ['read', 'execute'],
            delivery: 'direct',
            maxConcurrent: 2,
            expiresInDays: 7,
          })
        ).apiKey,
      })
    const both = await issue('Both approved employees', [first.employee.id, next.employee.id])
    const limited = await issue('First employee only', [first.employee.id])
    const start = (client, employee, requestId) =>
      client.startWork({ employeeId: employee.id, input: 'Synthetic brief' }, { requestId })
    const requestId = randomUUID()
    const original = await start(both, first.employee, requestId)
    assert.equal(original.employeeId, first.employee.id)
    await assert.rejects(
      start(both, next.employee, requestId),
      (e) => e.status === 409 && e.code === 'request_id_changed',
    )
    await assert.rejects(
      start(limited, next.employee, randomUUID()),
      (e) => e.status === 404 && e.code === 'employee_not_offered',
    )
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      const complete = (id) =>
        until(
          () => both.getWork(id),
          (work) => work.state === 'succeeded',
          'released result',
        )
      await complete(original.id)
      const originalResult = await both.getResult(original.id, { version: 1 })
      const replacement = await start(both, next.employee, randomUUID())
      await complete(replacement.id)
      assert.notEqual(replacement.id, original.id)
      assert.equal(replacement.employeeId, next.employee.id)
      assert.equal(
        (await both.getResult(replacement.id, { version: 1 })).text,
        'Other approved result',
      )
      assert.deepEqual(await both.getResult(original.id, { version: 1 }), originalResult)
      assert.equal((await both.getWork(original.id)).employeeId, first.employee.id)
      assert.equal(originalResult.text, 'First approved result')
    } finally {
      await worker.close()
    }
  },
)

test(
  'scoped callers share the employee queue and retrieve only released versions, even across duplicate callbacks',
  { timeout: 150000 },
  async (t) => {
    const { ctx, base, json, api, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const journal = new NodeJournal(':memory:'),
      team = await recordTeam(json, 'External work team')
    const enabled = await activateTeamEmployee(json, team, endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'fixture',
      url: 'http://127.0.0.1:9/v1',
      secret: { mode: 'none' },
    })
    await enabled.peer.stop()
    const callbacks = [],
      inputs = [],
      models = []
    const sink = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      const event = JSON.parse(body),
        seen = callbacks.some((x) => x.event.id === event.id)
      callbacks.push({ body, event, headers: req.headers })
      res.writeHead(event.data.state === 'succeeded' && !seen ? 503 : 204).end()
    })
    let worker, connection
    const stop = new AbortController()
    const node = new TeloaNode(journal, enabled.pairing, async (input) => {
      const context = JSON.parse(input.text.split('\nWork context: ')[1])
      inputs.push(context)
      models.push(input.model?.name)
      return JSON.stringify({
        action: 'submit',
        report: {
          title: 'Work delivered',
          body: 'Synthetic report ' + inputs.length,
          basis: context.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    closePeers(async () => {
      stop.abort()
      await connection?.catch(() => {})
      await node.stop()
      await worker?.close()
      journal.close()
      sink.closeAllConnections()
      await new Promise((done) => sink.close(done))
    })
    sink.listen(0, '127.0.0.1')
    await once(sink, 'listening')
    const route = '/api/employee-integrations'
    const employee = (await json('GET', route)).employees.find((e) => e.id === enabled.employee.id)
    assert.equal(employee.active, true)
    const config = {
      name: 'Owner-reviewed receiver',
      requestId: randomUUID(),
      employees: [{ id: employee.id, versionId: employee.versionId }],
      permissions: ['read', 'execute', 'cancel'],
      delivery: 'owner',
      maxConcurrent: 1,
      expiresInDays: 7,
      webhookUrl: 'http://127.0.0.1:' + sink.address().port + '/events',
    }
    const issue = await json('POST', route, config)
    assert.deepEqual(Object.keys(await json('POST', route, config)), ['caller'])
    assert.equal((await api('POST', route, { ...config, name: 'Changed' })).status, 409)
    assert.equal(
      (await api('POST', route, { ...config, requestId: randomUUID(), webhookUrl: 'broken' }))
        .status,
      422,
    )
    assert.equal((await api('GET', '/api/v1/employees')).status, 401)
    const baseConfig = { ...config }
    delete baseConfig.webhookUrl
    const directIssue = await json('POST', route, {
      ...baseConfig,
      requestId: randomUUID(),
      delivery: 'direct',
      name: 'Direct receiver',
    })
    const restrictedIssue = await json('POST', route, {
      ...baseConfig,
      requestId: randomUUID(),
      permissions: ['read'],
    })
    const make = (token) => new TeloaClient({ baseUrl: base, apiKey: token })
    const reviewed = make(issue.apiKey),
      direct = make(directIssue.apiKey),
      readOnly = make(restrictedIssue.apiKey)
    const rejects = (promise, status, code) =>
      assert.rejects(promise, (e) => e.status === status && e.code === code)
    const mcp = async (key, method, params = {}) => {
      const response = await fetch(base + '/mcp', {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          authorization: 'Bearer ' + key,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params }),
      })
      assert.equal(response.status, 200)
      const packet = await response.json()
      assert.ok(!packet.error, JSON.stringify(packet.error))
      return packet.result
    }
    const mcpTools = await mcp(restrictedIssue.apiKey, 'tools/list')
    assert.ok(mcpTools.tools.some((x) => x.name === 'teloa_get_result'))
    assert.ok(!mcpTools.tools.some((x) => x.name === 'teloa_start_work'))
    assert.equal(
      (
        await mcp(restrictedIssue.apiKey, 'tools/call', {
          name: 'teloa_start_work',
          arguments: { employeeId: employee.id, input: 'test', requestId: randomUUID() },
        })
      ).isError,
      true,
    )
    assert.deepEqual(
      (await reviewed.listEmployees()).items.map((e) => e.id),
      [employee.id],
    )
    const body = { employeeId: employee.id, title: 'Synthetic journal', input: 'Check first item.' }
    const requestId = randomUUID()
    const override = { ...body, model: 'caller-choice' }
    await rejects(reviewed.startWork(override, { requestId }), 400, 'invalid_request')
    const raw = (path, value) =>
      fetch(base + path, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + issue.apiKey,
          'content-type': 'application/json',
          'idempotency-key': requestId,
        },
        body: JSON.stringify(value),
      })
    assert.equal((await raw('/api/v1/works', override)).status, 400)
    const badTool = await mcp(issue.apiKey, 'tools/call', {
      name: 'teloa_start_work',
      arguments: { ...body, modelAccountId: randomUUID(), requestId },
    })
    assert.equal(badTool.isError, true)
    assert.equal(JSON.parse(badTool.content[0].text).error.code, 'invalid_request')
    await rejects(
      readOnly.startWork(body, { requestId: randomUUID() }),
      403,
      'caller_permission_required',
    )
    await rejects(
      reviewed.startWork({ ...body, employeeId: randomUUID() }, { requestId: randomUUID() }),
      404,
      'employee_not_offered',
    )
    const [first, duplicate] = await Promise.all([
      reviewed.startWork(body, { requestId }),
      reviewed.startWork(body, { requestId }),
    ])
    assert.deepEqual(duplicate, first)
    const invalidContinuation = {
      expectedVersion: first.version,
      input: 'More details',
      modelAccountId: randomUUID(),
    }
    await rejects(
      reviewed.continueWork(first.id, invalidContinuation, { requestId }),
      400,
      'invalid_request',
    )
    assert.equal(
      (await raw('/api/v1/works/' + first.id + '/inputs', invalidContinuation)).status,
      400,
    )
    assert.equal((await reviewed.getWork(first.id)).round, 1)
    await rejects(
      reviewed.startWork({ ...body, input: 'different' }, { requestId }),
      409,
      'request_id_changed',
    )
    await rejects(
      reviewed.startWork(body, { requestId: randomUUID() }),
      429,
      'caller_concurrency_limit',
    )
    await rejects(direct.getWork(first.id), 404, 'external_work_not_found')
    await rejects(direct.getResult(first.id), 404, 'external_work_not_found')
    await rejects(direct.listEvents(first.id), 404, 'external_work_not_found')
    await rejects(
      direct.cancelWork(first.id, { expectedVersion: 1 }, { requestId: randomUUID() }),
      404,
      'external_work_not_found',
    )
    assert.equal(
      (await fetch(base + route, { headers: { authorization: 'Bearer ' + issue.apiKey } })).status,
      401,
    )
    assert.deepEqual((await json('GET', '/api/credentials')).credentials, [])
    const stored = (
      await ctx.database.pool.query(
        'SELECT c.token_hash,p.encrypted,p.id FROM employee_api_callers c JOIN platform_credentials p ON p.id=c.signing_credential WHERE c.id=$1',
        [issue.caller.id],
      )
    ).rows[0]
    assert.equal(stored.token_hash, createHash('sha256').update(issue.apiKey).digest('hex'))
    assert.equal(stored.encrypted.includes(Buffer.from(issue.signingSecret)), false)
    const owner = await json('GET', '/api/session')
    await assert.rejects(
      ctx.database.transaction((c) =>
        ctx.credentials.use(c, owner, team.id, stored.id, async () => true),
      ),
      /credential_unavailable/,
    )
    const ready = Promise.withResolvers()
    connection = node.connect(endpoint, ready.resolve, stop.signal)
    void connection.catch(() => {})
    await ready.promise
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const waitState = (client, id, state) =>
      until(
        () => client.getWork(id),
        (v) => v.state === state,
        'caller state ' + state,
      )
    const currentTask = async (id) =>
      (
        await ctx.database.pool.query('SELECT current_task FROM employee_api_works WHERE id=$1', [
          id,
        ])
      ).rows[0].current_task
    const decision = async (id, ver, choice) => {
      const path = '/api/teams/' + team.id + '/assignments/' + (await currentTask(id)) + '/delivery'
      const report = await json('GET', path + '/versions/' + ver)
      await json('POST', path + '/commands', {
        requestId: randomUUID(),
        action: 'review',
        reportId: report.id,
        version: ver,
        decision: choice,
        reason: 'Owner checked this edition',
      })
      return report.report.body
    }
    assert.equal((await waitState(reviewed, first.id, 'awaiting-review')).resultVersion, null)
    await rejects(reviewed.getResult(first.id, { version: 1 }), 404, 'result_not_available')
    const firstText = await decision(first.id, 1, 'accept')
    const accepted = await waitState(reviewed, first.id, 'succeeded')
    const v1 = await reviewed.getResult(first.id, { version: 1 })
    assert.equal(v1.text, firstText)
    assert.equal(v1.review, 'accepted')
    assert.equal(v1.sha256, createHash('sha256').update(firstText).digest('hex'))
    const mcpResult = await mcp(issue.apiKey, 'tools/call', {
      name: 'teloa_get_result',
      arguments: { workId: first.id, version: 1 },
    })
    assert.deepEqual(JSON.parse(mcpResult.content[0].text), v1)
    assert.deepEqual(await reviewed.startWork(body, { requestId }), first)
    const follow = await reviewed.continueWork(
      first.id,
      { input: 'Check the second item.', expectedVersion: accepted.version },
      { requestId: randomUUID() },
    )
    assert.equal(follow.round, 2)
    await waitState(reviewed, first.id, 'awaiting-review')
    const draft = await decision(first.id, 1, 'return')
    assert.deepEqual(await reviewed.getResult(first.id), v1)
    await rejects(reviewed.getResult(first.id, { version: 2 }), 404, 'result_not_available')
    const withheld = await mcp(issue.apiKey, 'tools/call', {
      name: 'teloa_get_result',
      arguments: { workId: first.id, version: 2 },
    })
    assert.equal(withheld.isError, true)
    assert.ok(!JSON.stringify(withheld).includes(draft))
    const eventsBefore = await reviewed.listEvents(first.id)
    assert.ok(eventsBefore.items.every((e) => e.event.data.resultVersion !== 2))
    assert.ok(!JSON.stringify(eventsBefore).includes(draft))
    await waitState(reviewed, first.id, 'awaiting-review')
    const final = await decision(first.id, 2, 'accept')
    assert.notEqual(draft, final)
    assert.equal((await waitState(reviewed, first.id, 'succeeded')).resultVersion, 2)
    assert.equal((await reviewed.getResult(first.id, { version: 2 })).text, final)
    assert.deepEqual(await reviewed.getResult(first.id, { version: 1 }), v1)
    assert.ok(inputs.some((c) => c.source.goal.includes(firstText)))
    const second = await direct.startWork({ ...body, title: 'Direct release' }, { requestId })
    assert.notEqual(second.id, first.id)
    const directReceipt = await waitState(direct, second.id, 'succeeded')
    assert.equal(directReceipt.resultVersion, 1)
    assert.equal((await direct.getResult(second.id)).review, 'unreviewed')
    assert.ok(
      !(await direct.listEvents(second.id)).items.some(
        (e) => e.event.data.state === 'awaiting-review',
      ),
    )
    const sent = await until(
      async () =>
        callbacks.filter(
          (x) => x.event.data.state === 'succeeded' && x.event.data.resultVersion === 2,
        ),
      (items) => items.length >= 2,
      'same webhook retried',
    )
    assert.equal(sent[0].body, sent[1].body)
    for (const item of sent) {
      const signature = {
        body: item.body,
        secret: issue.signingSecret,
        timestamp: item.headers['teloa-webhook-timestamp'],
        signature: item.headers['teloa-webhook-signature'],
      }
      assert.equal(await verifyWebhook(signature), true)
      assert.equal(await verifyWebhook({ ...signature, body: item.body + 'x' }), false)
      assert.equal(item.headers['teloa-webhook-id'], item.event.id)
    }
    assert.ok(
      callbacks.every(
        (x) => !x.body.includes('Synthetic report') && !x.body.includes(issue.apiKey),
      ),
    )
    const tail = await reviewed.listEvents(first.id, { after: eventsBefore.nextCursor })
    assert.ok(tail.items.every((e) => e.cursor > eventsBefore.nextCursor))
    assert.equal(inputs.length, 4)
    await worker.stopWorker()
    const competition = await Promise.allSettled(
      [0, 1].map((n) =>
        direct.startWork({ ...body, title: 'Concurrent intake ' + n }, { requestId: randomUUID() }),
      ),
    )
    assert.equal(competition.filter((x) => x.status === 'fulfilled').length, 1)
    assert.equal(
      competition.find((x) => x.status === 'rejected').reason.code,
      'caller_concurrency_limit',
    )
    const queued = competition.find((x) => x.status === 'fulfilled').value,
      cancelKey = randomUUID()
    const cancelled = await direct.cancelWork(
      queued.id,
      { expectedVersion: queued.version },
      { requestId: cancelKey },
    )
    assert.equal(cancelled.state, 'cancelled')
    assert.deepEqual(
      await direct.cancelWork(
        queued.id,
        { expectedVersion: queued.version },
        { requestId: cancelKey },
      ),
      cancelled,
    )
    const pending = await reviewed.startWork(
      { ...body, title: 'Revoked prior to dispatch' },
      { requestId: randomUUID() },
    )
    const pendingTask = await currentTask(pending.id)
    const rotated = await json('POST', route + '/' + issue.caller.id + '/rotate', {
      expectedRevision: 1,
    })
    await rejects(reviewed.getWork(first.id), 401, 'invalid_caller')
    assert.deepEqual(await make(rotated.apiKey).getResult(first.id, { version: 1 }), v1)
    await json('POST', route + '/' + issue.caller.id + '/revoke', { expectedRevision: 2 })
    await rejects(make(rotated.apiKey).getResult(first.id), 401, 'invalid_caller')
    const fallback = await json('POST', '/api/accounts', {
      teamId: null,
      kind: 'model',
      name: 'Workspace fallback',
      settings: {
        provider: 'openai-compatible',
        model: 'workspace-fixture',
        url: 'http://127.0.0.1:9/v1',
        secret: { mode: 'none' },
      },
    })
    const previous = await json('GET', '/api/settings/models')
    await json('PUT', '/api/settings/models', {
      expectedRevision: previous.revision,
      preferences: { ...previous.preferences, primaryId: fallback.id },
    })
    await json(
      'PUT',
      '/api/teams/' + team.id + '/resources/' + enabled.employee.resourceId + '/bindings',
      {
        type: 'model',
        reference: null,
      },
    )
    worker.startWorker()
    const guard = await direct.startWork(
      { ...body, title: 'Caller still authorized' },
      { requestId: randomUUID() },
    )
    await waitState(direct, guard.id, 'succeeded')
    assert.equal(inputs.length, 5)
    assert.deepEqual(models, ['fixture', 'fixture', 'fixture', 'fixture', 'workspace-fixture'])
    assert.equal(
      (await json('GET', '/api/teams/' + team.id + '/assignments/' + pendingTask + '/runs')).issued,
      0,
    )
  },
)
