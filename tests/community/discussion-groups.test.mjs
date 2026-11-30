import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import {
  recordTeam,
  recordSource,
  publishRecords,
  activateTeamEmployee,
} from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

test(
  'admission boundaries cover group history, search, attachments and selected messages in the employee Node',
  { timeout: 120000 },
  async (t) => {
    const { ctx, json, api, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const alice = await recordTeam(json, '讨论甲组'),
      bob = await recordTeam(json, '讨论乙组')
    const employee = bob.employees[0].id,
      owner = alice.employees[0].id
    const journal = new NodeJournal(':memory:')
    let worker, stub, node, connected
    const abort = new AbortController()
    closePeers(async () => {
      abort.abort()
      await connected?.catch(() => {})
      await node?.stop()
      await stub?.stop()
      await worker?.close()
      journal.close()
    })
    const create = {
      requestId: randomUUID(),
      name: '跨团队讨论',
      employeeIds: [owner],
      coordinatorId: owner,
    }
    assert.equal((await api('POST', '/api/groups', create, '')).status, 401)
    const [{ id }, duplicate] = await Promise.all([
      json('POST', '/api/groups', create),
      json('POST', '/api/groups', create),
    ])
    assert.equal(duplicate.id, id)
    assert.equal((await api('POST', '/api/groups', { ...create, name: '其他群' })).status, 409)
    const root = '/api/groups/' + id,
      messages = root + '/messages',
      reader = 'asEmployee=' + employee
    const detail = () => json('GET', root)
    const change = async (shift) =>
      json('POST', root + '/changes', {
        requestId: randomUUID(),
        expectedRevision: (await detail()).revision,
        change: shift,
      })
    const post = async (body, attachments = []) =>
      json('POST', messages, { requestId: randomUUID(), body, attachments })
    const read = (q = '') => json('GET', messages + '?' + reader + (q ? '&' + q : ''))
    const getBodies = async (q = '') => (await read(q)).messages.map((m) => m.body)
    assert.equal((await detail()).historyVisible, false)
    const saved = await json('POST', '/api/materials', {
      requestId: randomUUID(),
      title: '群内合成附件',
      body: '仅此版本的说明',
      format: 'text',
      source: { kind: 'authored' },
    })
    const attachment = { documentId: saved.documentId, version: 1 }
    const old = await post('入群前的合成消息', [attachment])
    assert.equal((await api('GET', messages + '?' + reader)).status, 404)
    const joinInput = {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'member', employeeId: employee, active: true },
    }
    await json('POST', root + '/changes', joinInput)
    assert.deepEqual(await getBodies(), [])
    assert.equal(
      (await api('GET', messages + '?' + reader + '&throughMessage=' + old.id)).status,
      404,
    )
    const afterJoin = {
      requestId: randomUUID(),
      body: '明确交给任务的合成片段',
      attachments: [attachment],
    }
    const [sent, same] = await Promise.all([
      json('POST', messages, afterJoin),
      json('POST', messages, afterJoin),
    ])
    assert.deepEqual(sent, same)
    assert.deepEqual(await getBodies('throughMessage=' + sent.id), [afterJoin.body])
    assert.equal((await api('GET', messages + '?before=4&throughMessage=' + sent.id)).status, 400)
    assert.equal((await api('POST', messages, { ...afterJoin, body: '替换正文' })).status, 409)
    const later = await post('同群但没有交给任务的合成消息')
    const firstVisible = await read('after=' + old.position + '&limit=1')
    assert.deepEqual(
      firstVisible.messages.map((m) => m.id),
      [sent.id],
    )
    assert.deepEqual([firstVisible.hasOlder, firstVisible.hasNewer], [false, true])
    const ownerWindow = await json('GET', messages + '?after=' + old.position + '&limit=1')
    assert.deepEqual([ownerWindow.hasOlder, ownerWindow.hasNewer], [true, true])
    const filtered = await read(
      'before=' + later.position + '&q=' + encodeURIComponent(afterJoin.body),
    )
    assert.deepEqual(
      filtered.messages.map((m) => m.id),
      [sent.id],
    )
    assert.deepEqual([filtered.hasOlder, filtered.hasNewer], [false, false])
    assert.deepEqual(await getBodies('after=0'), [afterJoin.body, '同群但没有交给任务的合成消息'])
    assert.deepEqual(await getBodies('q=' + encodeURIComponent('入群前')), [])
    await change({ kind: 'history', enabled: true })
    const history = await read()
    assert.equal(history.messages.length, 3)
    const firstFile = root + '/attachments/' + history.messages[0].attachments[0].id
    assert.equal((await json('GET', firstFile + '?' + reader)).body, '仅此版本的说明')
    const one = await read('limit=1')
    assert.equal(one.hasMore, true)
    assert.deepEqual(await getBodies('before=' + one.messages[0].position), [
      '入群前的合成消息',
      afterJoin.body,
    ])
    const source = await recordSource(json, bob, '合成来源'),
      type = bob.resources.find((x) => x.resource.kind === 'record-type')
    const enabled = await activateTeamEmployee(json, bob, endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'synthetic',
      url: 'http://127.0.0.1:9/v1',
      secret: { mode: 'none' },
    })
    stub = enabled.peer
    const teamPath = '/api/teams/' + bob.id
    await json('POST', teamPath + '/employees/' + employee + '/record-grants', {
      recordTypeId: type.id,
      sourceId: source.id,
      evidence: true,
    })
    const [fact, nextFact] = await publishRecords(ctx, json, bob, source, [
      {
        externalId: 'group-context',
        fields: { title: '合成交接', severity: 'high', status: 'open' },
      },
      {
        externalId: 'group-rejoin',
        fields: { title: '复核入群边界', severity: 'high', status: 'open' },
      },
    ])
    const assignment = await json('POST', teamPath + '/assignments', {
      requestId: randomUUID(),
      action: 'assign',
      planId: bob.resources.find((x) => x.resource.kind === 'plan').id,
      factId: fact.id,
      goal: '仅使用明确共享的消息',
    })
    const refs = root + '/task-references',
      share = (messageId) => ({ requestId: randomUUID(), taskId: assignment.taskId, messageId })
    await json('POST', refs, share(old.id))
    const pin = share(sent.id)
    await json('POST', refs, pin)
    await json('POST', refs, pin)
    assert.equal((await api('POST', refs, { ...pin, messageId: old.id })).status, 409)
    await change({ kind: 'history', enabled: false })
    assert.equal((await api('GET', firstFile + '?' + reader)).status, 404)
    assert.equal((await api('POST', refs, share(old.id))).status, 404)
    const secondFile = root + '/attachments/' + history.messages[1].attachments[0].id
    await json('DELETE', secondFile)
    assert.equal((await api('GET', secondFile + '?' + reader)).status, 404)
    assert.deepEqual((await read()).messages[0].attachments, [])
    const contexts = []
    await stub.stop()
    stub = null
    node = new TeloaNode(journal, enabled.pairing, async (turn) => {
      const context = JSON.parse(turn.text.split('\nWork context: ')[1])
      contexts.push(context)
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '群引用核对',
          body: '合成报告',
          basis: context.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    const ready = Promise.withResolvers()
    connected = node.connect(endpoint, ready.resolve, abort.signal)
    void connected.catch(() => {})
    await Promise.race([
      ready.promise,
      connected.then(() => {
        throw Error('Node closed before admission')
      }),
    ])
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    await until(
      () => json('GET', teamPath + '/assignments/' + assignment.taskId),
      (r) => r.state === 'awaiting-review',
      'employee report',
    )
    assert.equal(contexts.length, 1)
    const context = contexts[0]
    assert.equal(context.sharedGroupMessages.total, 1)
    assert.deepEqual(
      context.sharedGroupMessages.messages.map((m) => [m.groupId, m.messageId, m.excerpt]),
      [[id, sent.id, afterJoin.body]],
    )
    for (const forbidden of ['入群前的合成消息', '同群但没有交给任务', '仅此版本的说明'])
      assert.ok(!JSON.stringify(context).includes(forbidden))
    await worker.stopWorker()
    const nextTask = await json('POST', teamPath + '/assignments', {
      requestId: randomUUID(),
      action: 'assign',
      planId: bob.resources.find((r) => r.resource.kind === 'plan').id,
      factId: nextFact.id,
      goal: '从群内选定的片段继续',
    })
    const shareAgain = (messageId) =>
      json('POST', refs, { requestId: randomUUID(), taskId: nextTask.taskId, messageId })
    await shareAgain(sent.id)
    await change({ kind: 'member', employeeId: employee, active: false })
    await post('离群期间的合成消息')
    assert.equal((await api('GET', messages + '?' + reader + '&after=0')).status, 404)
    await json('POST', root + '/changes', joinInput)
    assert.equal((await api('GET', messages + '?' + reader)).status, 404)
    await change({ kind: 'member', employeeId: employee, active: true })
    assert.deepEqual(await getBodies('after=0'), [])
    const rejoined = await post('重新加入后的合成消息')
    await shareAgain(rejoined.id)
    assert.deepEqual(await getBodies('q=' + encodeURIComponent('合成')), ['重新加入后的合成消息'])
    worker.startWorker()
    await until(
      () => json('GET', teamPath + '/assignments/' + nextTask.taskId),
      (r) => r.state === 'awaiting-review',
      'report after readmission',
    )
    assert.equal(contexts.length, 2)
    assert.deepEqual(
      contexts[1].sharedGroupMessages.messages.map((m) => m.messageId),
      [rejoined.id],
    )
    assert.equal(contexts[1].sharedGroupMessages.total, 1)
    await change({ kind: 'history', enabled: true })
    assert.equal((await read()).messages.length, 5)
    assert.equal((await api('GET', secondFile + '?' + reader)).status, 404)
    assert.equal((await json('GET', '/api/groups')).groups.length, 1)
  },
)
