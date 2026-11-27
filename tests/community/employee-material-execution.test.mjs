import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { NodeJournal, TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

function materialTask(direction) {
  return async (t) => {
    const { ctx, base, endpoint, json, api, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const team = await recordTeam(json, '资料执行团队'),
      privateTeam = await recordTeam(json, '独立资料团队')
    const journal = new NodeJournal(':memory:'),
      home = await mkdtemp(join(tmpdir(), 'teloa-material-dsh-'))
    const ref = await json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      format: 'text',
      title: '研读手册',
      body: '合成观察术语。' + '🌱'.repeat(4100) + '最后一个段落。',
    })
    const hidden = await json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      format: 'text',
      title: '研读手册',
      body: '合成观察术语。独立来源。',
    })
    const root = '/api/teams/' + team.id + '/materials'
    for (const item of [ref, hidden])
      await json('PUT', root + '/' + item.documentId + '/use', {
        expectedRevision: 0,
        use: { mode: 'follow', searchable: true },
      })
    const foreign = '/api/teams/' + privateTeam.id + '/materials/' + ref.documentId
    await json('PUT', foreign + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: true },
    })
    const employee = team.employees[0].id,
      grant = root + '/' + ref.documentId + '/employees/' + employee
    const calls = [],
      errors = []
    const updatedBody = '员工核对后的新版。' + (direction === 'listener' ? '例'.repeat(90000) : '')
    const releaseThird = Promise.withResolvers()
    let basis = null
    let revokeDuringRead = false
    function nextTool(name, args) {
      return {
        finish: 'tool_calls',
        delta: {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              type: 'function',
              id: 'call_' + calls.length,
              function: { name: 'teloa_material_' + name, arguments: JSON.stringify(args) },
            },
          ],
        },
      }
    }
    const server = createServer(async (req, res) => {
      try {
        const parts = []
        for await (const part of req) parts.push(part)
        const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
        const tools = input.tools?.map((x) => x.function.name) ?? []
        assert.ok(!tools.some((name) => ['read', 'write', 'edit', 'bash', 'pwsh'].includes(name)))
        const replies = input.messages.filter((m) => m.role === 'tool')
        const contents = JSON.stringify(replies.at(-1)?.content)
        calls.push({ tools, step: replies.length })
        if (calls.length === 3) await releaseThird.promise
        assert.deepEqual(
          tools.filter((n) => n.startsWith('teloa_material_')).sort(),
          ['list', 'read', 'references', 'revise', 'search'].map((k) => 'teloa_material_' + k),
        )
        let reply
        if (replies.length === 0) {
          const initial = input.messages
            .filter((m) => m.role === 'user')
            .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
            .join(' ')
          assert.match(initial, new RegExp(ref.digest))
          assert.ok(!initial.includes('合成观察术语') && !initial.includes(hidden.documentId))
          reply = nextTool('search', { query: '合成观察术语' })
        } else if (replies.length === 1) {
          assert.ok(contents.includes(ref.documentId) && !contents.includes(hidden.documentId))
          reply = nextTool('read', { ...ref, offset: 4096 })
        } else if (replies.length === 2) {
          assert.ok(contents.includes('最后一个段落'))
          reply = nextTool('revise', {
            ...ref,
            title: '研读手册',
            format: 'text',
            body: updatedBody,
          })
        } else if (replies.length === 3) {
          assert.match(contents, /saved/)
          if (direction === 'listener') revokeDuringRead = true
          else await json('PUT', grant, { expectedRevision: 1, access: 'none' })
          reply = nextTool('read', { ...ref, offset: 0 })
        } else {
          assert.equal(replies.length, 4)
          assert.ok(!contents.includes('合成观察术语') && !contents.includes(ref.digest))
          reply = {
            finish: 'stop',
            delta: {
              role: 'assistant',
              content: JSON.stringify({
                action: 'submit',
                report: {
                  title: '资料核对',
                  body: '已核对允许读取的段落。',
                  basis,
                  gaps: [],
                  evidence: [],
                },
              }),
            },
          }
        }
        const base = {
          id: 'synthetic-' + calls.length,
          object: 'chat.completion.chunk',
          created: 1,
          model: input.model,
        }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
        for (const [delta, finish] of [
          [reply.delta, null],
          [{}, reply.finish],
        ])
          res.write(
            'data: ' +
              JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] }) +
              '\n\n',
          )
        res.end(
          'data: ' +
            JSON.stringify({
              ...base,
              choices: [],
              usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
            }) +
            '\n\ndata: [DONE]\n\n',
        )
      } catch (e) {
        errors.push(e)
        res.writeHead(400)
        res.end()
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    let worker, node, connected, abort, enabled, listener
    closePeers(async () => {
      releaseThird.resolve()
      abort?.abort()
      await connected?.catch(() => {})
      await node?.stop()
      await listener?.close()
      await enabled?.peer.stop()
      await worker?.close()
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      journal.close()
      await rm(home, { recursive: true, force: true })
    })
    enabled = await activateTeamEmployee(json, team, endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'local-material-fixture',
      url: 'http://127.0.0.1:' + server.address().port + '/v1',
      secret: { mode: 'none' },
    })
    await enabled.peer.stop()
    const options = { expectedRevision: 0, access: 'edit' }
    await json('PUT', grant, options)
    assert.deepEqual(await json('PUT', grant, options), { access: 'edit', revision: 1 })
    assert.equal(
      (
        await api(
          'GET',
          root + '/' + ref.documentId + '/versions/1?asEmployee=' + privateTeam.employees[0].id,
        )
      ).status,
      404,
    )
    assert.equal(
      (await api('GET', root + '/' + hidden.documentId + '/versions/1?asEmployee=' + employee))
        .status,
      404,
    )
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '资料执行', goal: '合成验收', employeeIds: [employee] },
    })
    const task = await json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee,
      title: '研读资料',
      goal: '核对资料',
      criteria: '附上结论',
    })
    const path = '/api/teams/' + team.id + '/assignments/' + task.taskId
    basis = { briefId: (await json('GET', path)).brief.id }
    const change = (active, expectedRevision) =>
      json('PUT', path + '/materials', { ...ref, active, expectedRevision })
    await change(true, 0)
    await change(false, 1)
    assert.deepEqual(await json('GET', path + '/materials/' + ref.documentId + '/versions/1'), {
      active: false,
      revision: 2,
    })
    await change(true, 2)
    assert.equal(
      (await json('GET', path + '/materials?asEmployee=' + employee)).items[0].digest,
      ref.digest,
    )
    assert.equal(
      (await api('PUT', path + '/materials', { ...hidden, expectedRevision: 0, active: true }))
        .status,
      404,
    )
    const driver = createDshDriver({
      home,
      workspace: home,
      modelKey: () => {
        throw Error('unexpected private assistant key')
      },
    })
    const fetchFromPlatform = globalThis.fetch,
      writeIds = [],
      downloads = [],
      delivered = [],
      callbacks = []
    let editTicket, revokedReadTicket
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      const { origin, pathname } = new URL(url)
      if (direction === 'listener' && origin === base && pathname.startsWith('/node/turns/')) {
        callbacks.push(pathname)
        throw Error('No connection from this team host to the platform')
      }
      const chunk = /^\/node\/private-inputs\/([^/]+)\/request-parts\/(\d+)$/.exec(pathname)
      if (chunk) {
        downloads.push([chunk[1], Number(chunk[2])])
        if (chunk[2] === '1') editTicket = chunk[1]
        if (revokeDuringRead) {
          revokeDuringRead = false
          revokedReadTicket = chunk[1]
          await json('PUT', grant, { expectedRevision: 1, access: 'none' })
        }
      }
      if (
        editTicket &&
        init?.method === 'PUT' &&
        pathname === '/node/private-inputs/' + editTicket
      ) {
        delivered.push(sha256(Buffer.from(init.body)))
        if (delivered.length === 1) throw new TypeError('Interrupted delivery of the edit receipt')
      }
      if (/^\/node\/turns\/[^/]+\/materials$/.test(pathname) && init?.body) {
        const request = JSON.parse(init.body)
        if (request.call.kind === 'revise') {
          writeIds.push(request.callId)
          const response = await fetchFromPlatform(url, init)
          if (writeIds.length === 1 && response.ok) {
            await response.arrayBuffer()
            throw new TypeError('Synthetic lost write receipt')
          }
          return response
        }
      }
      return fetchFromPlatform(url, init)
    })
    node = new TeloaNode(journal, enabled.pairing, driver)
    const ready = Promise.withResolvers()
    if (direction === 'listener') {
      listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
        onReady: ready.resolve,
      })
      await json('PUT', '/api/nodes/' + enabled.pairing.binding.nodeId + '/connection', {
        endpoint: listener.endpoint.href,
      })
      await ready.promise
    } else {
      abort = new AbortController()
      connected = node.connect(endpoint, ready.resolve, abort.signal)
      void connected.catch(() => {})
      await Promise.race([ready.promise, connected])
    }
    assert.equal(ctx.nodes.supportsMaterialTools(enabled.pairing.binding.nodeId), true)
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const during = await until(
      () =>
        ctx.database.pool.query(
          `SELECT count(*)::int AS rows,count(*) FILTER(WHERE active)::int AS active,
        sum((usage->>'input')::integer)::int AS input FROM work_budget_meter WHERE task_id=$1`,
          [task.taskId],
        ),
      (result) => result.rows[0].rows === 3 && calls.length === 3,
      'one live reservation and two settled attempts',
    )
    assert.deepEqual(during.rows[0], { rows: 3, active: 1, input: 22 })
    assert.equal((await json('GET', path + '/runs')).meter.active, 1)
    releaseThird.resolve()
    await until(
      async () => {
        if (errors.length) throw errors[0]
        const result = await json('GET', path)
        const failed = (await json('GET', path + '/runs')).turns.find((x) => x.reason)
        if (failed)
          throw Error('Material turn ended at ' + JSON.stringify({ reason: failed.reason, calls }))
        return result
      },
      (r) => r.state === 'awaiting-review',
      'employee reads, revises, and submits via DSH',
    )
    assert.equal(calls.length, 5)
    const runs = await json('GET', path + '/runs')
    assert.equal(runs.meter.inputTokens, 55)
    assert.equal(runs.meter.outputTokens, 15)
    assert.equal(runs.meter.unknownTokens, 0)
    assert.equal(runs.meter.active, 0)
    const details = await json('GET', '/api/work/tasks/' + task.taskId)
    assert.equal(
      (await api('GET', '/conversations/' + details.conversationId + '/model-usage')).status,
      404,
    )
    const byExecution = '/executions/' + runs.turns[0].id + '/model-usage'
    const { attempts } = await json('GET', byExecution)
    assert.deepEqual(
      attempts.map((a) => [a.purpose, a.ordinal, a.executionId, a.status]),
      [5, 4, 3, 2, 1].map((ordinal) => ['employee', ordinal, runs.turns[0].id, 'completed']),
    )
    assert.deepEqual(
      (await json('GET', byExecution + '?before=' + attempts[2].id)).attempts.map((a) => a.id),
      attempts.slice(3).map((a) => a.id),
    )
    assert.equal((await api('GET', byExecution, undefined, '')).status, 401)
    assert.equal((await api('GET', byExecution + '?asEmployee=' + employee)).status, 403)
    const trace = await json('GET', '/executions/' + runs.turns[0].id + '/model-diagnostics')
    assert.ok(trace.engineSessionId)
    assert.equal(trace.latest.id, attempts[0].id)
    assert.equal(trace.environmentId, enabled.pairing.binding.environmentId)
    if (direction === 'listener') {
      assert.deepEqual(callbacks, [])
      assert.ok(editTicket && revokedReadTicket && editTicket !== revokedReadTicket)
      assert.deepEqual(
        downloads.filter(([ticket]) => ticket === editTicket).map(([, n]) => n),
        [0, 1],
      )
      assert.equal(delivered.length, 2)
      assert.equal(new Set(delivered).size, 1)
    } else {
      assert.equal(writeIds.length, 2)
      assert.equal(new Set(writeIds).size, 1)
    }
    const version = await json('GET', root + '/' + ref.documentId + '/current')
    assert.equal(version.version, 2)
    assert.equal(version.teamId, team.id)
    assert.equal((await json('GET', foreign + '/current')).digest, ref.digest)
    assert.equal((await json('GET', '/api/materials/' + ref.documentId + '/versions')).head, 1)
    assert.equal((await api('GET', foreign + '/versions/2')).status, 404)
    assert.equal((await api('GET', '/api/materials/' + ref.documentId + '/versions/2')).status, 404)
    assert.equal(version.body, updatedBody)
    assert.equal(version.author.kind, 'employee')
    assert.equal(version.author.id, employee)
    assert.deepEqual((await json('GET', path + '/materials?asEmployee=' + employee)).items, [])
    assert.equal(
      (await api('GET', root + '/' + ref.documentId + '/versions/1?asEmployee=' + employee)).status,
      404,
    )
    const reads = await ctx.database.pool.query(
      'SELECT passage_offset,version FROM work_material_reads WHERE task_id=$1',
      [task.taskId],
    )
    assert.deepEqual(reads.rows, [{ passage_offset: 4096, version: 1 }])
  }
}

test(
  'pinned DSH searches and reads through its paired Node, writes as its employee, and loses access within the same run',
  { timeout: 120000 },
  materialTask('outbound'),
)
test(
  'a listening employee runs a project task, reads its authorized passages and recovers the original material edit receipt',
  { timeout: 120000 },
  materialTask('listener'),
)
