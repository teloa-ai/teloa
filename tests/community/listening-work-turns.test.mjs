import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { NodeJournal, TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

test(
  'a team Node with only a listener receives its issued brief and submits one employee report',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '轮班核对'),
      other = await recordTeam(f.json, '备班')
    const journal = new NodeJournal(':memory:')
    const employee = await activateTeamEmployee(f.json, team, f.endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'team-handover',
      url: 'http://127.0.0.1:1/v1',
      secret: { mode: 'none' },
    })
    const finish = Promise.withResolvers()
    let node, listener, worker
    f.closePeers(async () => {
      finish.resolve()
      await employee.peer.stop()
      await node?.stop()
      await listener?.close()
      await worker?.close()
      journal.close()
    })
    await employee.peer.stop()
    const deliveries = [],
      turns = []
    const driver = async (turn) => {
      turns.push({
        id: turn.executionId,
        text: turn.text,
        model: turn.model?.name,
        skills: !!turn.readSkill,
        materials: !!turn.materials,
      })
      const context = JSON.parse(turn.text.split('\nWork context: ')[1])
      await finish.promise
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '交班核对',
          body: '三项交班事项已核对。',
          basis: context.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    }
    node = new TeloaNode(journal, employee.pairing, driver)
    const bound = employee.pairing.binding
    const edge = '/api/nodes/' + bound.nodeId + '/connection'
    let interrupted
    const receive = node.receivePrivateInput.bind(node)
    node.receivePrivateInput = async (ticket, req, res) => {
      if (!interrupted && req.headers['x-teloa-proof']) {
        interrupted = ticket
        await f.json('PUT', edge, { endpoint: null })
        await until(
          () => f.ctx.nodes.online(bound.nodeId),
          (online) => !online,
          'lost first encrypted delivery',
        )
        res.destroy()
        await f.json('PUT', edge, { endpoint: listener.endpoint.href })
        return
      }
      if (req.headers['x-teloa-proof']) {
        const chunks = []
        req.on('data', (chunk) => chunks.push(chunk))
        req.once('end', () =>
          deliveries.push({ ticket, body: Buffer.concat(chunks).toString('utf8') }),
        )
      }
      return receive(ticket, req, res)
    }
    const ready = Promise.withResolvers()
    listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
      onReady: ready.resolve,
    })
    await f.json('PUT', '/api/nodes/' + bound.nodeId + '/connection', {
      endpoint: listener.endpoint.href,
    })
    await ready.promise
    assert.ok(
      f.ctx.nodes.onlineWorkers().includes(bound.nodeId),
      'the authenticated listening team must be available for assigned work',
    )
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '交班', goal: '核对三项', employeeIds: [employee.employee.id] },
    })
    const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee.employee.id,
      title: '班次核对',
      goal: '只核对本班的三项合成交班事项',
      criteria: '写明核对数量',
    })
    const path = '/api/teams/' + team.id + '/assignments/' + task.taskId
    worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    await until(
      async () => turns[0]?.id || (await f.json('GET', path)).state === 'blocked',
      Boolean,
      'employee takes the original brief after reconnecting',
      35000,
    )
    assert.equal(
      turns.length,
      1,
      'an undelivered brief can be claimed again under the original execution',
    )
    const id = turns[0].id
    await f.json('PUT', edge, { endpoint: null })
    await until(
      () => f.ctx.nodes.online(bound.nodeId),
      (v) => !v,
      'paired listener went offline',
    )
    finish.resolve()
    await until(
      () => journal.pending(bound, id, 0),
      (events) => events.some((event) => event.data.kind === 'workAnswer'),
      'completed report is in the offline journal',
    )
    await f.json('PUT', edge, { endpoint: listener.endpoint.href })
    const state = await until(
      () => f.json('GET', path),
      (x) => ['awaiting-review', 'blocked'].includes(x.state),
      'listening employee submits for review',
      35000,
    )
    assert.equal(
      state.state,
      'awaiting-review',
      JSON.stringify(await f.json('GET', path + '/runs')),
    )
    const report = await f.json('GET', path + '/delivery/versions/1')
    assert.deepEqual(report.author, { kind: 'employee', id: employee.employee.id })
    assert.equal(report.report.body, '三项交班事项已核对。')
    assert.equal(report.status, 'submitted')
    assert.equal(turns.length, 1)
    assert.equal(turns[0].model, 'team-handover')
    assert.match(turns[0].text, /本班的三项合成/)
    assert.equal(turns[0].skills, false)
    assert.equal(turns[0].materials, false)
    assert.equal(
      (await f.api('GET', '/api/teams/' + other.id + '/assignments/' + task.taskId + '/delivery'))
        .status,
      404,
    )
    assert.ok(interrupted)
    assert.equal(deliveries.length, 1)
    assert.notEqual(deliveries[0].ticket, interrupted)
    assert.equal(deliveries[0].body.split('.').length, 5)
    assert.doesNotMatch(deliveries[0].body, /三项合成|team-handover/)
    for (const ticket of [interrupted, deliveries[0].ticket]) {
      const spent = new URL(
        '/node/private-inputs/' + ticket,
        listener.endpoint.origin.replace('ws:', 'http:'),
      )
      assert.equal((await fetch(spent, { method: 'PUT', body: 'already used' })).status, 404)
    }
  },
)
