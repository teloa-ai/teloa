import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { businessRecordHistory } from '../../packages/teloa/protocol/lib/index.js'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { openTeamPage } from './team-directory-actions.mjs'
import { answer } from './model-response.mjs'

test(
  'an employee enters a typed record through pinned DSH, replays one receipt and loses its right in the same task',
  { timeout: 140000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const team = await recordTeam(f.json, '员工现场录入'),
      other = await recordTeam(f.json, '无关团队')
    const employee = team.employees[0],
      type = team.resources.find((r) => r.resource.kind === 'record-type')
    const otherType = other.resources.find((r) => r.resource.kind === 'record-type')
    const root = '/api/teams/' + team.id
    const grantPath = root + '/employees/' + employee.id + '/record-entry-grants/' + type.id
    const grant = (enabled, expectedRevision) =>
      f.json('PUT', grantPath, { requestId: randomUUID(), expectedRevision, enabled })
    const entry = {
      recordTypeId: type.id,
      definitionVersionId: type.versionId,
      entryKey: 'desk-visit',
      fields: { title: '现场已核实', severity: 'low', status: 'open' },
    }
    const journal = new NodeJournal(':memory:'),
      home = await mkdtemp(join(tmpdir(), 'teloa-record-entry-'))
    let browser,
      enabled,
      node,
      connected,
      worker,
      basis,
      recordId,
      requests = 0
    const abort = new AbortController(),
      errors = []
    const server = createServer(async (req, res) => {
      try {
        const parts = []
        for await (const part of req) parts.push(part)
        const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
        const offered = input.tools.map((t) => t.function.name)
        assert.ok(
          offered.includes('teloa_record_entry_types') && offered.includes('teloa_record_enter'),
          JSON.stringify(offered),
        )
        const messages = input.messages.filter((m) => m.role === 'tool')
        const content = messages.at(-1)?.content
        const body = typeof content === 'string' ? content : (JSON.stringify(content) ?? '')
        let next
        switch (requests++) {
          case 0:
            next = { tool: 'teloa_record_entry_types', args: {} }
            break
          case 1: {
            assert.ok(
              body.includes(type.id) &&
                body.includes(type.versionId) &&
                body.includes('severity') &&
                !body.includes(otherType.id),
              body,
            )
            await f.json('POST', root + '/lifecycle', {
              requestId: randomUUID(),
              expectedRevision: 0,
              action: 'archive',
            })
            const fresh = await f.api(
              'POST',
              root + '/record-types/' + type.id + '/local-records',
              {
                requestId: randomUUID(),
                definitionVersionId: type.versionId,
                target: { kind: 'create' },
                fields: entry.fields,
              },
            )
            assert.equal(fresh.status, 409)
            next = { tool: 'teloa_record_enter', args: entry }
            break
          }
          case 2:
            assert.ok(body.includes('recordVersionId') && body.includes('factId'), body)
            next = { tool: 'teloa_record_enter', args: entry }
            break
          case 3: {
            const rows = (await f.json('GET', root + '/record-types/' + type.id)).rows
            assert.equal(rows.length, 1)
            recordId = rows[0].recordId
            assert.ok(body.includes(recordId), body)
            await f.json('POST', root + '/lifecycle', {
              requestId: randomUUID(),
              expectedRevision: 1,
              action: 'restore',
            })
            next = {
              tool: 'teloa_record_enter',
              args: { ...entry, fields: { ...entry.fields, title: '同号不同内容' } },
            }
            break
          }
          case 4:
            assert.ok(!body.includes('recordVersionId'), body)
            await grant(false, 1)
            await grant(true, 2)
            next = { tool: 'teloa_record_entry_types', args: {} }
            break
          case 5:
            assert.deepEqual(JSON.parse(body), { kind: 'types', items: [], next: null })
            next = { tool: 'teloa_record_enter', args: { ...entry, entryKey: 'new-after-regrant' } }
            break
          case 6:
            assert.ok(!body.includes('recordVersionId'), body)
            next = JSON.stringify({
              action: 'submit',
              report: {
                title: '现场记录回执',
                body: '已登记一条。',
                basis,
                evidence: [],
                gaps: [],
              },
            })
            break
          default:
            throw Error('Unexpected synthetic model question')
        }
        answer(res, input.model, next)
      } catch (e) {
        errors.push(e)
        res.writeHead(400)
        res.end()
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    f.closePeers(async () => {
      abort.abort()
      await connected?.catch(() => {})
      await node?.stop()
      await enabled?.peer.stop()
      await worker?.close()
      await browser?.close()
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      journal.close()
      await rm(home, { recursive: true, force: true })
    })
    enabled = await activateTeamEmployee(f.json, team, f.endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'fixture',
      url: 'http://127.0.0.1:' + server.address().port + '/v1',
      secret: { mode: 'none' },
    })
    await enabled.peer.stop()
    browser = await firefox.launch()
    const context = await browser.newContext({ locale: 'zh-CN' })
    await context.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    await page.goto(f.base)
    await openTeamPage(page, team.id, 'staff')
    await page
      .locator('[data-roster-id]')
      .getByRole('button', { name: new RegExp('^' + employee.name) })
      .click()
    const toggle = page.locator('[data-record-entry-grant="' + type.id + '"]').getByRole('checkbox')
    const grantRequests = []
    const grantSection = page.locator('[data-record-entry-grant="' + type.id + '"]')
    await page.route('**' + grantPath, async (route) => {
      grantRequests.push(route.request().postDataJSON())
      if (grantRequests.length > 1) return route.continue()
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      return route.fulfill({ status: 503, json: { error: 'receipt_unavailable' } })
    })
    await toggle.check()
    await grantSection.getByText('receipt_unavailable', { exact: true }).waitFor()
    const grantList = grantPath.slice(0, grantPath.lastIndexOf('/'))
    const resumeRead = Promise.withResolvers()
    await page.route('**' + grantList, async (route) => {
      await resumeRead.promise
      return route.continue()
    })
    try {
      await Promise.all([
        page.waitForRequest((r) => r.method() === 'GET' && new URL(r.url()).pathname === grantList),
        page.reload(),
      ])
      const retry = grantSection.getByRole('button', { name: '重试原操作' })
      await pressMouseOn(page, retry)
      resumeRead.resolve()
      await toggle.waitFor()
      const [approved] = await Promise.all([
        page.waitForResponse(
          (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === grantPath,
        ),
        page.mouse.up(),
      ])
      assert.equal(approved.status(), 200)
    } finally {
      resumeRead.resolve()
      await page.unroute('**' + grantList)
    }
    assert.equal(grantRequests.length, 2)
    assert.deepEqual(grantRequests[1], grantRequests[0])
    assert.equal((await f.json('GET', grantList)).grants[0].revision, 1)
    assert.deepEqual(
      (await f.json('GET', root + '/employees/' + employee.id + '/record-grants')).grants,
      [],
    )
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '合成盘点', goal: '填写已核实的记录', employeeIds: [employee.id] },
    })
    const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee.id,
      title: '现场记录',
      goal: '记录已核实的现场数据',
      criteria: '附上回执',
    })
    const path = root + '/assignments/' + task.taskId
    basis = { briefId: (await f.json('GET', path)).brief.id }
    const sent = []
    const originalFetch = globalThis.fetch
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      const response = await originalFetch(url, init)
      if (
        new URL(url).pathname.endsWith('/record-entries') &&
        init?.body &&
        JSON.parse(init.body).call?.kind === 'enter'
      ) {
        sent.push({ call: JSON.parse(init.body).call, status: response.status })
        if (sent.length === 1 && response.ok) {
          await response.arrayBuffer()
          throw new TypeError('Synthetic lost receipt')
        }
      }
      return response
    })
    node = new TeloaNode(
      journal,
      enabled.pairing,
      createDshDriver({
        home,
        workspace: home,
        modelKey: () => {
          throw Error('Unexpected assistant model')
        },
      }),
    )
    const ready = Promise.withResolvers()
    connected = node.connect(f.endpoint, ready.resolve, abort.signal)
    void connected.catch(() => {})
    await Promise.race([ready.promise, connected])
    worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    await until(
      async () => {
        if (errors.length) throw errors[0]
        const turns = (await f.json('GET', path + '/runs')).turns
        if (turns.some((turn) => turn.reason))
          throw Error('Unexpected turn ' + JSON.stringify(turns.map((t) => t.reason)))
        return f.json('GET', path)
      },
      (r) => r.state === 'awaiting-review',
      'accepted employee entry and report',
      50000,
    )
    assert.equal(requests, 7)
    assert.deepEqual(
      sent.map((s) => s.status),
      [200, 200, 200, 409, 403],
    )
    assert.deepEqual(sent[0].call, sent[1].call)
    const rows = (await f.json('GET', root + '/record-types/' + type.id)).rows
    assert.deepEqual(
      rows.map((r) => r.recordId),
      [recordId],
    )
    const { current: fact } = businessRecordHistory.parse(
      await f.json('GET', root + '/records/' + recordId),
    )
    assert.equal(fact.author.kind, 'employee')
    assert.equal(fact.author.id, employee.id)
    assert.equal(fact.author.taskId, task.taskId)
    assert.ok(
      (await f.json('GET', path + '/runs')).turns.some((turn) => turn.id === fact.author.turnId),
    )
    assert.equal(fact.externalId, null)
    await page.goto(
      f.base +
        '/#business?' +
        new URLSearchParams({
          section: 'data',
          team: team.id,
          record: recordId,
          version: fact.recordVersionId,
        }),
    )
    const details = page.locator('[data-record-detail="' + recordId + '"]')
    await details.getByText(new RegExp(employee.name)).first().waitFor()
    const originating = details.getByRole('link', { name: '查看任务与成果', exact: true })
    assert.equal(
      new URL(await originating.getAttribute('href'), f.base).hash,
      '#tasks?team=' + team.id + '&item=' + task.taskId,
    )
    await originating.click()
    await page
      .locator('[data-task-directory-mode="tasks"]')
      .getByRole('heading', { name: '现场记录', exact: true })
      .waitFor()
    assert.equal(
      (await f.api('GET', root + '/records/' + recordId + '?asEmployee=' + employee.id)).status,
      404,
    )
    assert.equal(
      (await f.api('POST', '/node/turns/' + fact.author.turnId + '/record-entries', {})).status,
      403,
    )
  },
)
