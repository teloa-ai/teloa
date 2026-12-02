import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

test(
  'a project assignment works without a source or plan, is reviewed by its owner and rechecks membership before each Node turn',
  { timeout: 120000 },
  async (t) => {
    const { ctx, api, json, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const team = await recordTeam(json, '直接办理团队'),
      foreign = await recordTeam(json, '其他团队'),
      journal = new NodeJournal(':memory:'),
      inputs = []
    const enabled = await activateTeamEmployee(json, team, endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'synthetic',
      url: 'http://127.0.0.1:9/v1',
      secret: { mode: 'none' },
    })
    let node, connection, abort, worker
    async function stopNode() {
      abort?.abort()
      await connection?.catch(() => {})
      await node?.stop()
      node = undefined
    }
    closePeers(async () => {
      await stopNode()
      await enabled.peer.stop()
      await worker?.close()
      journal.close()
    })
    await enabled.peer.stop()
    async function runNode() {
      node = new TeloaNode(journal, enabled.pairing, async (input) => {
        const context = JSON.parse(input.text.split('\nWork context: ')[1])
        inputs.push(context)
        return JSON.stringify({
          action: 'submit',
          report: {
            title: '成员核对结果',
            body: '已经逐项核对。',
            basis: context.source.basis,
            gaps: [],
            evidence: [],
          },
        })
      })
      abort = new AbortController()
      const ready = Promise.withResolvers()
      connection = node.connect(endpoint, ready.resolve, abort.signal)
      void connection.catch(() => {})
      await Promise.race([
        ready.promise,
        connection.then(() => {
          throw Error('Node disconnected before pairing')
        }),
      ])
    }
    const employee = enabled.employee.id,
      fields = {
        title: '独立项目',
        goal: '合成交付',
        employeeIds: [employee],
        scope: '项目内另存的内容不会自动进入任务输入',
        outOfScope: '不重算上一期读数',
      },
      projectRequest = randomUUID(),
      p = await json('POST', '/api/projects', { requestId: projectRequest, fields }),
      root = '/api/projects/' + p.id,
      input = {
        requestId: randomUUID(),
        expectedRevision: 0,
        employeeId: employee,
        title: '核对手工交办',
        goal: '逐项核对三个交付点',
        criteria: '三项均写明依据',
      }
    const create = (args) => json('POST', root + '/tasks', args)
    const preview = '?asEmployee=' + employee
    for (const ownerOnly of ['/api/projects', '/api/projects/participants', root]) {
      assert.equal((await api('GET', ownerOnly + preview)).status, 403)
      assert.equal((await api('GET', ownerOnly + preview, undefined, '')).status, 401)
    }
    for (const ownerOnly of ['/api/projects', root + '/changes']) {
      assert.equal((await api('POST', ownerOnly + preview, {})).status, 403)
    }
    assert.equal((await json('GET', root)).revision, 0)
    assert.equal((await json('GET', '/api/projects')).total, 1)
    assert.equal((await api('POST', root + '/tasks', input, '')).status, 401)
    assert.equal(
      (await api('POST', root + '/tasks', { ...input, employeeId: foreign.employees[0].id }))
        .status,
      404,
    )
    const upperRequestId = input.requestId.toUpperCase()
    const [task, again] = await Promise.all([
      create(input),
      create({ ...input, requestId: upperRequestId }),
    ])
    assert.equal(task.requestId, input.requestId)
    assert.deepEqual(again, task)
    const receipts = root + '/tasks/receipts/'
    assert.deepEqual(await json('GET', receipts + input.requestId), task)
    assert.deepEqual(await json('GET', receipts + upperRequestId), task)
    assert.equal((await api('GET', receipts + randomUUID())).status, 404)
    assert.equal((await api('GET', receipts + projectRequest)).status, 404)
    assert.equal((await api('GET', receipts + input.requestId, undefined, '')).status, 401)
    assert.equal(
      (await api('GET', receipts + input.requestId + '?asEmployee=' + employee)).status,
      403,
    )
    assert.equal((await api('POST', root + '/tasks?asEmployee=' + employee, input)).status, 403)
    const another = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { ...fields, title: '另一项目' },
    })
    async function expectCard(id, state, expected) {
      const { items } = await json('GET', '/api/projects?state=' + state)
      assert.deepEqual(items.find((row) => row.id === id)?.progress, expected)
    }
    await expectCard(p.id, 'planning', { completed: 0, total: 1, attention: 0 })
    await expectCard(another.id, 'planning', { completed: 0, total: 0, attention: 0 })
    assert.equal(
      (await api('GET', '/api/projects/' + another.id + '/tasks/receipts/' + input.requestId))
        .status,
      404,
    )
    assert.equal(
      (await api('POST', root + '/tasks', { ...input, title: '另一个请求内容' })).status,
      409,
    )
    const path = '/api/teams/' + team.id + '/assignments/' + task.taskId,
      d = await json('GET', path),
      projection = await json('GET', '/api/work/tasks/' + task.taskId)
    assert.equal(d.reviewer.kind, 'owner')
    for (const key of ['planId', 'templateId', 'recordId', 'factId', 'occurrence'])
      assert.equal(d[key], null)
    assert.equal(d.brief.projectId, p.id)
    assert.equal(projection.briefId, d.brief.id)
    assert.equal(projection.goal, input.goal)
    assert.equal(projection.criteria, input.criteria)
    assert.equal((await json('GET', '/api/work/tasks?project=' + p.id)).total, 1)
    assert.equal((await json('GET', '/api/work/tasks?project=' + randomUUID())).total, 0)
    const state = async (action, revision) =>
      json('POST', root + '/changes', {
        requestId: randomUUID(),
        expectedRevision: revision,
        change: { kind: 'state', action, reason: '用户主动操作项目' },
      })
    await state('archive', 0)
    assert.equal(
      (
        await api('POST', root + '/tasks', {
          ...input,
          requestId: randomUUID(),
          expectedRevision: 1,
        })
      ).status,
      409,
    )
    await runNode()
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    await until(
      () => json('GET', path),
      (r) => r.state === 'awaiting-review',
      'employee submits the existing task after its project was archived',
    )
    assert.deepEqual(inputs[0].source, {
      basis: { briefId: d.brief.id },
      goal: input.goal,
      acceptance: input.criteria,
    })
    assert.equal(inputs[0].employeeId, employee)
    assert.equal(inputs[0].projectOutOfScope, undefined)
    assert.ok(!JSON.stringify(inputs).includes(fields.scope))
    const report = await json('GET', path + '/delivery/versions/1')
    await expectCard(p.id, 'archived', { completed: 0, total: 1, attention: 1 })
    assert.deepEqual(report.report.basis, { briefId: d.brief.id })
    assert.equal((await json('GET', path + '/runs')).issued, 1)
    const review = {
      requestId: randomUUID(),
      action: 'review',
      decision: 'accept',
      version: 1,
      reportId: report.id,
      reason: '核对了约定的三项依据',
    }
    assert.equal((await json('POST', path + '/delivery/commands', review)).state, 'completed')
    const log = '/api/teams/' + team.id + '/employees/' + employee + '/profile/activity?'
    const dates = new URLSearchParams({
      section: 'log',
      from: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      until: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      limit: '1',
    })
    const logged = []
    do {
      const page = await json('GET', log + dates)
      logged.push(...page.items)
      if (!page.next) break
      dates.set('cursor', page.next)
    } while (logged.length < 5)
    assert.deepEqual(
      logged.map((entry) => entry.event),
      ['accepted', 'submitted', 'ran'],
    )
    assert.ok(logged.every((entry) => entry.taskId === task.taskId && !('body' in entry)))
    assert.equal((await api('GET', log + dates + '&asEmployee=' + employee)).status, 403)
    await expectCard(p.id, 'archived', { completed: 1, total: 1, attention: 0 })
    await stopNode()
    await state('restore', 1)
    await runNode()
    const scoped = await create({ ...input, requestId: randomUUID(), expectedRevision: 2 })
    await until(
      () => json('GET', '/api/teams/' + team.id + '/assignments/' + scoped.taskId),
      (r) => r.state === 'awaiting-review',
      'an active member receives the project exclusions',
    )
    assert.equal(inputs[1].projectOutOfScope, fields.outOfScope)
    assert.equal(inputs[1].source.acceptance, input.criteria)
    await stopNode()
    const second = await create({
      ...input,
      requestId: randomUUID(),
      expectedRevision: 2,
      title: '移出项目前交办',
    })
    const secondPath = '/api/teams/' + team.id + '/assignments/' + second.taskId
    await json('POST', root + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 2,
      change: { kind: 'settings', fields: { ...fields, employeeIds: [], leaderId: null } },
    })
    assert.equal((await api('GET', secondPath + '/delivery?asEmployee=' + employee)).status, 404)
    assert.equal(
      (await api('GET', path + '/delivery/versions/1?asEmployee=' + employee)).status,
      404,
    )
    assert.deepEqual(await json('GET', receipts + input.requestId), task)
    assert.equal((await json('GET', path + '/delivery/versions/1')).status, 'accepted')
    await runNode()
    await until(
      () => json('GET', secondPath + '/runs'),
      (r) => r.turns.some((turn) => turn.reason === 'active_project_member_not_found'),
      'membership removed before the signed input',
    )
    assert.equal(inputs.length, 2)
  },
)
