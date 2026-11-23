import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { scopedKey } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'

async function fixture(t) {
  const f = await protocolFixture(t),
    peers = [],
    stops = [],
    journals = [],
    seen = [],
    privateRuns = []
  f.closePeers(async () => {
    for (const stop of stops) await stop()
    for (const p of peers) await p.stop()
    for (const j of journals) j.close()
  })
  async function connect(node) {
    const signal = new AbortController(),
      ready = Promise.withResolvers()
    const loop = node.connect(f.endpoint, ready.resolve, signal.signal)
    void loop.catch(() => {})
    let done = false
    const stop = async () => {
      if (!done) {
        done = true
        signal.abort()
        await loop.catch(() => {})
        await node.stop()
      }
    }
    stops.push(stop)
    await Promise.race([ready.promise, loop])
    return stop
  }
  await connect(
    new TeloaNode(
      f.journal,
      f.pairing,
      async (turn) => {
        privateRuns.push(turn)
        return 'private assistant response'
      },
      undefined,
      { directory: await realpath(f.dir), name: 'Private laptop', kind: 'computer' },
    ),
  )
  async function staff(name, options = {}) {
    const team = await recordTeam(f.json, name),
      journal = new NodeJournal(':memory:')
    journals.push(journal)
    const model = 'model-' + (seen.length + peers.length + 1)
    const active = await activateTeamEmployee(f.json, team, f.endpoint, journal.key, {
      provider: 'openai-compatible',
      model,
      url: options.modelUrl ?? 'http://127.0.0.1:9/v1',
      secret: { mode: 'none' },
    })
    peers.push(active.peer)
    await active.peer.stop()
    const employee = active.employee,
      root = '/api/teams/' + team.id + '/employees/' + employee.id + '/dialogues'
    const run = async (turn) => {
      const record = {
        employee: employee.id,
        model: turn.model?.name,
        text: turn.text,
        workspace: turn.workspace,
        native: turn.nativeSessionId,
        tools: turn.environmentTools,
        docs: null,
      }
      seen.push(record)
      const list = await turn.materials.call({ kind: 'list' })
      record.docs = list.items.map((v) => v.title)
      const query = turn.text.split('\n\nUser message:\n').at(-1)
      if (query === 'read source' && list.items.length) {
        const doc = list.items[0]
        const passage = await turn.materials.call({
          kind: 'read',
          documentId: doc.documentId,
          version: doc.version,
          digest: doc.digest,
          offset: 0,
        })
        return passage.text
      }
      turn.onText('Employee reply', false)
      return 'Employee reply ' + query
    }
    run.answerQuestion = async (turn) => {
      assert.equal(turn.materials, undefined)
      return 'Internal-only note. Public excerpt.'
    }
    const stop = await connect(
      new TeloaNode(journal, active.pairing, options.driver ?? run, undefined, {
        directory: await realpath(f.dir),
        name,
        kind: 'container',
      }),
    )
    return {
      team,
      employee,
      root,
      model,
      stop,
      environment: active.pairing.binding.environmentId,
      node: active.pairing.binding.nodeId,
    }
  }
  const open = (who, projectId, mode = 'recent', requestId = randomUUID()) =>
    f.json('POST', who.root, { requestId, mode, ...(projectId ? { projectId } : {}) })
  const send = async (id, text, requestId = randomUUID()) => {
    const root = '/conversations/' + id + '/messages',
      r = await f.json('POST', root, { requestId, text })
    const history = await until(
      () => f.json('GET', root),
      (v) =>
        v.messages.some((m) => m.role === 'assistant' && m.executionId === r.executionId) ||
        v.latestExecution?.state === 'failed',
      'scoped employee response',
    )
    assert.notEqual(
      history.latestExecution?.state,
      'failed',
      JSON.stringify(history.latestExecution),
    )
    return {
      r,
      reply: history.messages.find(
        (m) => m.role === 'assistant' && m.executionId === r.executionId,
      ),
    }
  }
  return { ...f, staff, open, send, seen, privateRuns }
}
test(
  'direct employee and project turns use independent histories, current employee sources and only the bound team Node',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      a = await f.staff('First delivery team'),
      b = await f.staff('Second delivery team')
    const p = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: {
        title: 'Quarterly project',
        goal: 'Check project recipients',
        leaderId: a.employee.id,
        employeeIds: [a.employee.id, b.employee.id],
      },
    })
    const [one, same] = await Promise.all([f.open(a), f.open(a)])
    assert.deepEqual(one, same)
    const request = randomUUID(),
      other = await f.open(b),
      project = await f.open(a, p.id, 'recent', request)
    assert.equal((await f.open(a, p.id, 'recent', request)).id, project.id)
    assert.equal((await f.api('POST', b.root, { requestId: request, projectId: p.id })).status, 409)
    assert.equal(new Set([one.id, other.id, project.id]).size, 3)
    const create = await f.open(a, undefined, 'new')
    assert.notEqual(create.id, one.id)
    assert.equal((await f.open(a)).id, create.id)
    assert.equal((await f.api('POST', a.root, { requestId: randomUUID() }, '')).status, 401)
    assert.equal(
      (await f.api('POST', a.root + '?asEmployee=' + a.employee.id, { requestId: randomUUID() }))
        .status,
      403,
    )
    const doc = await f.json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      format: 'text',
      title: 'Granted notebook',
      body: 'Previously authorized source phrase',
    })
    const material = '/api/teams/' + a.team.id + '/materials/' + doc.documentId
    await f.json('PUT', material + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: true },
    })
    const acl = material + '/employees/' + a.employee.id
    await f.json('PUT', acl, { expectedRevision: 0, access: 'read' })
    const { r, reply } = await f.send(one.id, 'read source')
    assert.equal(reply.body, 'Previously authorized source phrase')
    assert.equal(r.nodeId, a.node)
    assert.equal(f.seen.at(-1).model, a.model)
    assert.deepEqual(f.seen.at(-1).docs, ['Granted notebook'])
    assert.equal(f.seen.at(-1).native, undefined)
    assert.equal(f.seen.at(-1).tools, undefined)
    const two = await f.send(one.id, 'continue in this thread')
    assert.ok(f.seen.at(-1).text.includes(reply.body))
    assert.equal((await f.open(a)).id, one.id)
    await f.send(other.id, 'different employee')
    assert.ok(!f.seen.at(-1).text.includes(reply.body))
    assert.deepEqual(f.seen.at(-1).docs, [])
    await f.send(project.id, 'project conversation')
    assert.match(f.seen.at(-1).text, /Quarterly project/)
    assert.ok(!f.seen.at(-1).text.includes(two.reply.body))
    assert.equal(
      (await f.json('GET', '/conversations/' + project.id + '/context')).environmentId,
      a.environment,
    )
    assert.equal(
      (
        await f.api('POST', '/conversations/' + project.id + '/messages', {
          requestId: randomUUID(),
          text: 'wrong environment',
          environmentId: b.environment,
        })
      ).status,
      409,
    )
    const list = '/conversations/' + one.id + '/side-chats'
    const side = await f.json('POST', list, {
      requestId: randomUUID(),
      source: { kind: 'message', messageId: reply.id },
      quote: 'authorized source',
    })
    const thread = list + '/' + side.id
    await f.json('POST', thread + '/questions', {
      requestId: randomUUID(),
      text: 'Private question only',
    })
    const answered = await until(
      () => f.json('GET', thread),
      (v) => v.latest?.state === 'completed',
      'employee side answer',
    )
    await f.json('POST', thread + '/return', {
      requestId: randomUUID(),
      messageId: answered.messages.at(-1).id,
      text: 'Public excerpt.',
    })
    await f.send(one.id, 'use my excerpt')
    assert.match(f.seen.at(-1).text, /Public excerpt/)
    assert.doesNotMatch(f.seen.at(-1).text, /Internal-only note|Private question only/)
    await f.json('PUT', acl, { expectedRevision: 1, access: 'none' })
    await f.send(one.id, 'after withdrawal')
    assert.deepEqual(f.seen.at(-1).docs, [])
    assert.ok(!f.seen.at(-1).text.includes(reply.body))
    assert.doesNotMatch(f.seen.at(-1).text, /Public excerpt/)
    const cap = await scopedKey()
    assert.equal(
      (await f.api('POST', '/node/employee-dialogues/' + r.executionId + '/input', cap.publicKey))
        .status,
      403,
    )
    const active = await f.json('GET', '/api/projects/' + p.id)
    await f.json('POST', '/api/projects/' + p.id + '/changes', {
      requestId: randomUUID(),
      expectedRevision: active.revision,
      change: {
        kind: 'settings',
        fields: {
          title: active.title,
          goal: active.goal,
          leaderId: b.employee.id,
          employeeIds: [b.employee.id],
        },
      },
    })
    assert.equal(
      (await f.json('GET', '/conversations/' + project.id + '/context')).employee.available,
      false,
    )
    assert.equal(
      (
        await f.api('POST', '/conversations/' + project.id + '/messages', {
          requestId: randomUUID(),
          text: 'outside the project',
        })
      ).status,
      403,
    )
    assert.equal(
      (await f.json('GET', '/conversations/' + project.id + '/messages')).messages.length,
      2,
    )
    await a.stop()
    assert.equal(
      (
        await f.api('POST', '/conversations/' + one.id + '/messages', {
          requestId: randomUUID(),
          text: 'offline',
        })
      ).status,
      503,
    )
    assert.equal(
      (await f.json('GET', '/api/work/conversations?kind=employee&query=Previously')).items[0].id,
      one.id,
    )
    assert.deepEqual(
      (await f.json('GET', '/api/work/conversations?kind=assistant&query=Previously')).items,
      [],
    )
    assert.equal(
      Number((await f.ctx.database.pool.query('SELECT count(*) AS n FROM work_tasks')).rows[0].n),
      0,
    )
    assert.equal(f.privateRuns.length, 0)
  },
)

test(
  'Firefox enters employee and project conversations from the original roster and member list',
  { timeout: 110000 },
  async (t) => {
    const f = await fixture(t),
      a = await f.staff('工作台员工团队')
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '本周评审', goal: '核对验收依据', employeeIds: [a.employee.id] },
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: 'zh-CN',
      colorScheme: 'light',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    await page.goto(f.base + '/#employees?team=' + a.team.id)
    const button = page.getByRole('button', { name: '与' + a.employee.name + '对话', exact: true })
    await button.click()
    const header = page
      .locator('header')
      .getByRole('heading', { name: a.employee.name, exact: true })
    await header.waitFor()
    const direct = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('conversation')
    assert.ok(direct)
    const editor = page.locator('[data-composer-input]')
    await editor.fill('办理本人交代的事')
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.getByText('Employee reply 办理本人交代的事', { exact: true }).waitFor()
    const folder = page.locator('[data-teloa-pane=directory]')
    assert.equal(
      await folder.getByRole('button', { name: '员工', exact: true }).getAttribute('aria-pressed'),
      'true',
    )
    await page.goto(f.base + '/#projects?project=' + project.id)
    await button.click()
    await header.waitFor()
    await page.locator('header').getByText('本周评审', { exact: true }).waitFor()
    const scoped = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('conversation')
    assert.notEqual(scoped, direct)
    await editor.fill('只在项目里讨论')
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.getByText('Employee reply 只在项目里讨论', { exact: true }).waitFor()
    assert.equal(
      await page.getByText('Employee reply 办理本人交代的事', { exact: true }).count(),
      0,
    )
    if (process.env.TELOA_UI_EVIDENCE)
      await folder.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-employee-dialogues.png'),
        animations: 'disabled',
      })
    await folder.getByRole('button', { name: '添加对话', exact: true }).click()
    await folder.getByRole('button', { name: '新建工作会话', exact: true }).click()
    await page.waitForURL(
      (url) => url.hash.startsWith('#conversation=') && url.hash !== '#conversation=' + scoped,
    )
    await header.waitFor()
    await page.locator('header').getByText('本周评审', { exact: true }).waitFor()
    assert.equal(await page.getByText('Employee reply 只在项目里讨论', { exact: true }).count(), 0)
    await page.goto(f.base + '/#conversation=' + scoped)
    await a.stop()
    await page.reload()
    await header.waitFor()
    await page.getByText('Employee reply 只在项目里讨论', { exact: true }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(f.base + '/#employees?team=' + a.team.id)
    await button.click()
    await page.waitForURL((url) => url.hash === '#conversation=' + direct)
    await page.getByText('Employee reply 办理本人交代的事', { exact: true }).waitFor()
    assert.equal(f.privateRuns.length, 0)
  },
)

test(
  'pinned DSH uses the employee model, writes a team copy once after a lost receipt and records direct-chat usage',
  { timeout: 100000 },
  async (t) => {
    const f = await fixture(t)
    const doc = await f.json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      format: 'text',
      title: 'Shared notes',
      body: 'Synthetic source text',
    })
    const failures = [],
      calls = [],
      receipts = []
    const server = createServer(async (req, res) => {
      try {
        const parts = []
        for await (const p of req) parts.push(p)
        const input = JSON.parse(Buffer.concat(parts))
        const replies = input.messages.filter((m) => m.role === 'tool')
        const allowed = input.tools.map((v) => v.function.name).sort()
        assert.deepEqual(
          allowed,
          ['list', 'read', 'references', 'revise', 'search'].map((s) => 'teloa_material_' + s),
        )
        assert.equal(input.model, staff.model)
        calls.push(replies.length)
        let next
        if (!replies.length) {
          assert.match(JSON.stringify(input.messages), /Use the assigned material/)
          next = { name: 'read', args: { ...doc, offset: 0 } }
        } else if (replies.length === 1) {
          assert.match(JSON.stringify(replies.at(-1).content), /Synthetic source text/)
          next = {
            name: 'revise',
            args: {
              ...doc,
              title: 'Shared notes',
              format: 'text',
              body: 'Review by this employee',
            },
          }
        } else {
          assert.equal(replies.length, 2)
          assert.match(JSON.stringify(replies.at(-1).content), /saved/)
        }
        const delta = next
          ? {
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  type: 'function',
                  id: 'tool-' + calls.length,
                  function: {
                    name: 'teloa_material_' + next.name,
                    arguments: JSON.stringify(next.args),
                  },
                },
              ],
            }
          : { role: 'assistant', content: 'The team copy is ready.' }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const base = {
          id: 'synthetic-' + calls.length,
          object: 'chat.completion.chunk',
          model: input.model,
          created: 1,
        }
        for (const [value, finish] of [
          [delta, null],
          [{}, next ? 'tool_calls' : 'stop'],
        ]) {
          res.write(
            'data: ' +
              JSON.stringify({
                ...base,
                choices: [{ index: 0, delta: value, finish_reason: finish }],
              }) +
              '\n\n',
          )
        }
        res.end(
          'data: ' +
            JSON.stringify({
              ...base,
              choices: [],
              usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 },
            }) +
            '\n\ndata: [DONE]\n\n',
        )
      } catch (error) {
        failures.push(error)
        res.writeHead(400)
        res.end()
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    })
    const staff = await f.staff('Employee model verification', {
      modelUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
      driver: createDshDriver({
        home: join(f.dir, 'agent-home'),
        workspace: f.dir,
        modelKey: async () => {
          throw Error('unexpected private model')
        },
      }),
    })
    const root = '/api/teams/' + staff.team.id + '/materials/' + doc.documentId
    await f.json('PUT', root + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: true },
    })
    await f.json('PUT', root + '/employees/' + staff.employee.id, {
      expectedRevision: 0,
      access: 'edit',
    })
    const original = globalThis.fetch
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (
        new URL(url).pathname.match(/^\/node\/employee-dialogues\/[^/]+\/materials$/) &&
        init?.body
      ) {
        const body = JSON.parse(init.body)
        if (body.call.kind === 'revise') {
          receipts.push(body.callId)
          const response = await original(url, init)
          if (receipts.length === 1 && response.ok) {
            await response.arrayBuffer()
            throw new TypeError('Lost test receipt')
          }
          return response
        }
      }
      return original(url, init)
    })
    const opened = await f.open(staff)
    let response
    try {
      response = await f.send(opened.id, 'Use the assigned material')
    } finally {
      assert.deepEqual(failures, [])
    }
    assert.equal(response.reply.body, 'The team copy is ready.')
    assert.deepEqual(calls, [0, 1, 2])
    assert.equal(receipts.length, 2)
    assert.equal(receipts[0], receipts[1])
    const saved = await f.json('GET', root + '/current')
    assert.equal(saved.version, 2)
    assert.equal(saved.author.kind, 'employee')
    assert.equal(saved.author.id, staff.employee.id)
    assert.equal(saved.author.turnId, response.r.executionId)
    assert.equal(saved.teamId, staff.team.id)
    assert.equal(saved.body, 'Review by this employee')
    assert.equal((await f.json('GET', '/api/materials/' + doc.documentId + '/versions')).head, 1)
    const usage = await f.json('GET', '/conversations/' + opened.id + '/model-usage')
    assert.deepEqual(
      usage.attempts.map((x) => [x.purpose, x.executionId, x.status]),
      Array.from({ length: 3 }, () => ['employee', response.r.executionId, 'completed']),
    )
    assert.equal(f.privateRuns.length, 0)
  },
)
