import assert from 'node:assert/strict'
import { randomUUID, generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import {
  canonicalJson,
  publicIdentity,
  requestProof,
  scopedKey,
  sha256,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { test } from 'node:test'
import { TeloaNode, NodeJournal } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'

test(
  'private messages and memory stay with the assistant, invalidate native context on correction or withdrawal and retain the formal conversation',
  { timeout: 90000 },
  async (t) => {
    const { ctx, base, json, api, journal, pairing, endpoint, closePeers } =
      await protocolFixture(t)
    const inputs = [],
      sessions = [],
      foreign = generateKeyPairSync('ed25519').privateKey,
      proofChecks = []
    const node = new TeloaNode(journal, pairing, async (turn) => {
      if (!inputs.length) {
        const path = '/node/executions/' + turn.executionId + '/private-memory',
          ephemeral = await scopedKey()
        const command = (
          await ctx.database.pool.query('SELECT id FROM execution_commands WHERE execution_id=$1', [
            turn.executionId,
          ])
        ).rows[0].id
        const proof = requestProof(
          foreign,
          command,
          'POST',
          path,
          sha256(canonicalJson(ephemeral.publicKey)),
        )
        for (const headers of [{}, { 'x-teloa-proof': proof }])
          proofChecks.push(
            (
              await fetch(base + path, {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...headers },
                body: JSON.stringify(ephemeral.publicKey),
              })
            ).status,
          )
      }
      const native = turn.nativeSessionId ?? randomUUID()
      inputs.push(turn.text)
      sessions.push({ prior: turn.nativeSessionId, current: native })
      turn.onSession(native)
      return '已接收本条内容。'
    })
    const abort = new AbortController(),
      ready = Promise.withResolvers(),
      connected = node.connect(endpoint, ready.resolve, abort.signal)
    void connected.catch(() => {})
    closePeers(async () => {
      abort.abort()
      await connected.catch(() => {})
      await node.stop()
    })
    await ready.promise
    const privateRoot = '/api/memories/private/self',
      convo = await json('POST', '/conversations/assistant'),
      messages = '/conversations/' + convo.id + '/messages'
    const send = async (text) => {
      await json('POST', messages, { text, requestId: randomUUID() })
      return until(
        () => json('GET', messages),
        (r) => {
          if (['failed', 'needs-review'].includes(r.latestExecution?.state))
            throw Error('Private run failed ' + JSON.stringify(r.latestExecution))
          return r.latestExecution?.state === 'completed'
        },
        text,
      )
    }
    const original = await send('我希望每周用合成标记甲。')
    assert.deepEqual(proofChecks, [403, 403])
    const m = original.messages.find((row) => row.role === 'user')
    const source = { kind: 'message', conversationId: convo.id, messageId: m.id },
      note = {
        requestId: randomUUID(),
        title: '合成约定',
        body: '使用合成标记甲。',
        evidence: [[source]],
      }
    const saved = await json('POST', privateRoot, note)
    assert.deepEqual(await json('POST', privateRoot, note), saved)
    const version = privateRoot + '/' + saved.id + '/versions/',
      chg = privateRoot + '/' + saved.id + '/changes'
    assert.equal((await json('POST', version + '1/source', source)).body, original.messages[0].body)
    await send('第一次按约定回答')
    await send('第二次按约定回答')
    assert.match(inputs[1], /使用合成标记甲/)
    assert.equal(sessions[1].prior, sessions[0].current)
    assert.equal(sessions[2].prior, sessions[1].current)
    const correction = {
      requestId: randomUUID(),
      action: 'correct',
      title: '修正后的约定',
      body: '使用合成标记乙。',
      expectedVersion: 1,
    }
    await json('POST', chg, correction)
    assert.equal((await api('POST', chg, { ...correction, requestId: randomUUID() })).status, 409)
    await send('按新约定回答')
    assert.match(inputs[3], /使用合成标记乙/)
    assert.ok(!inputs[3].includes('使用合成标记甲'))
    assert.equal(sessions[3].prior, undefined)
    assert.equal((await json('GET', version + '1')).body, note.body)
    const team = await recordTeam(json, '私人对照'),
      employee = team.employees[0].id
    assert.equal((await api('GET', privateRoot + '?asEmployee=' + employee)).status, 404)
    assert.equal((await api('GET', version + '1?asEmployee=' + employee)).status, 404)
    await json('POST', chg, { action: 'withdraw', requestId: randomUUID(), expectedVersion: 2 })
    await send('撤回后的回复')
    assert.equal(inputs[4], '撤回后的回复')
    assert.equal(sessions[4].prior, undefined)
    assert.deepEqual((await json('GET', privateRoot)).items, [])
    assert.equal((await api('GET', version + '1')).status, 404)
    assert.equal((await json('GET', messages)).messages.length, 10)
    const persisted = await ctx.database.pool.query(
      "SELECT count(*)::int AS n FROM conversation_messages WHERE body LIKE '%Remembered information%'",
    )
    assert.equal(persisted.rows[0].n, 0)
  },
)

test(
  'employee and project memory recheck each source for the contributor and reader before search, opening and every new assignment',
  { timeout: 120000 },
  async (t) => {
    const { ctx, endpoint, api, json, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const a = await recordTeam(json, '记忆甲'),
      b = await recordTeam(json, '记忆乙')
    const journal = new NodeJournal(':memory:'),
      settings = {
        provider: 'openai-compatible',
        model: 'synthetic',
        url: 'http://127.0.0.1:9/v1',
        secret: { mode: 'none' },
      }
    const alice = await activateTeamEmployee(json, a, endpoint, journal.key, settings),
      bob = await activateTeamEmployee(json, b, endpoint, undefined, settings)
    let server, worker, connected, abort
    closePeers(async () => {
      abort?.abort()
      await connected?.catch(() => {})
      await server?.stop()
      await alice.peer.stop()
      await bob.peer.stop()
      await worker?.close()
      journal.close()
    })
    const aid = alice.employee.id,
      bid = bob.employee.id,
      root = '/api/memories/employee/' + aid
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '跨组研究', goal: '合成验收', employeeIds: [aid, bid], leaderId: aid },
    })
    const proot = '/api/memories/project/' + project.id
    async function doc(title) {
      const ref = await json('POST', '/api/materials', {
        requestId: randomUUID(),
        source: { kind: 'authored' },
        format: 'text',
        title,
        body: '依据为' + title,
      })
      return { kind: 'material', ...ref }
    }
    const primary = await doc('手册一'),
      alternate = await doc('手册二')
    const grant = (team, doc, actor) =>
      '/api/teams/' + team + '/materials/' + doc.documentId + '/employees/' + actor
    for (const [team, actor] of [
      [a.id, aid],
      [b.id, bid],
    ])
      for (const ref of [primary, alternate]) {
        await json('PUT', '/api/teams/' + team + '/materials/' + ref.documentId + '/use', {
          expectedRevision: 0,
          use: { mode: 'follow', searchable: true },
        })
        if (team === a.id || ref === primary)
          await json('PUT', grant(team, ref, actor), { expectedRevision: 0, access: 'read' })
      }
    const save = (path, title, evidence) =>
      json('POST', path, {
        requestId: randomUUID(),
        title,
        body: title + '的结论',
        evidence,
        ...(path === proot ? { contributorId: aid } : {}),
      })
    const single = await save(root, '单份依据', [[primary]]),
      independent = await save(root, '各自足以支持', [[primary], [alternate]])
    const joint = await save(proot, '两份共同支持', [[primary, alternate]])
    const projectNote = await save(proot, '项目单据', [[primary]])
    await json('POST', '/api/memories/private/self', {
      requestId: randomUUID(),
      title: '助手私有别名',
      body: '仅私聊',
      evidence: [[{ kind: 'owner' }]],
    })
    assert.equal((await api('GET', root + '?asEmployee=' + bid)).status, 404)
    const list = (path, actor, q = '') =>
      json('GET', path + '?asEmployee=' + actor + '&q=' + encodeURIComponent(q))
    assert.deepEqual(
      (await list(proot, bid)).items.map((n) => n.id),
      [projectNote.id],
    )
    assert.equal(
      (await api('GET', proot + '/' + joint.id + '/versions/1?asEmployee=' + bid)).status,
      404,
    )
    const privateRef = { kind: 'message', conversationId: randomUUID(), messageId: randomUUID() }
    assert.equal(
      (
        await api('POST', root, {
          requestId: randomUUID(),
          title: '私聊',
          body: '越界来源',
          evidence: [[privateRef]],
        })
      ).status,
      404,
    )
    const turns = []
    await alice.peer.stop()
    server = new TeloaNode(journal, alice.pairing, async (input) => {
      const data = JSON.parse(input.text.split('\nWork context: ')[1])
      turns.push(data)
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '记忆核对',
          body: '已核对获准上下文。',
          basis: data.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    abort = new AbortController()
    const ready = Promise.withResolvers()
    connected = server.connect(endpoint, ready.resolve, abort.signal)
    void connected.catch(() => {})
    await ready.promise
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const run = async (title) => {
      const task = await json('POST', '/api/projects/' + project.id + '/tasks', {
        requestId: randomUUID(),
        expectedRevision: 0,
        employeeId: aid,
        title,
        goal: '核对',
        criteria: '来源一致',
      })
      const path = '/api/teams/' + a.id + '/assignments/' + task.taskId
      await until(
        () => json('GET', path),
        (r) => r.state === 'awaiting-review',
        'project employee memory',
      )
      return path
    }
    const first = await run('第一次核对')
    assert.deepEqual(
      new Set(turns[0].employeeMemory.map((r) => r.id)),
      new Set([single.id, independent.id]),
    )
    assert.deepEqual(
      new Set(turns[0].projectMemory.map((r) => r.id)),
      new Set([joint.id, projectNote.id]),
    )
    assert.ok(!JSON.stringify(turns).includes('助手私有别名'))
    const report = await json('GET', first + '/delivery/versions/1')
    await json('POST', first + '/delivery/commands', {
      requestId: randomUUID(),
      action: 'review',
      decision: 'accept',
      reason: '核对完毕',
      version: 1,
      reportId: report.id,
    })
    const stable = await save(root, '正式验收依据', [
      [
        {
          kind: 'report',
          teamId: a.id,
          taskId: first.split('/').at(-1),
          reportId: report.id,
          version: 1,
        },
      ],
    ])
    await json('PUT', grant(a.id, primary, aid), { expectedRevision: 1, access: 'none' })
    assert.deepEqual((await list(root, aid, '单份')).items, [])
    assert.deepEqual((await list(proot, bid)).items, [])
    const unknown = await api('GET', root + '?asEmployee=' + aid + '&after=' + randomUUID()),
      denied = await api('GET', root + '?asEmployee=' + aid + '&after=' + single.id)
    assert.equal(unknown.status, 404)
    assert.equal(denied.status, unknown.status)
    assert.deepEqual(await denied.json(), await unknown.json())
    const fix = {
      action: 'correct',
      requestId: randomUUID(),
      expectedVersion: 1,
      title: '核对',
      body: '原有依据已失效',
    }
    assert.equal((await api('POST', root + '/' + single.id + '/changes', fix)).status, 409)
    assert.equal(
      (
        await api('POST', root + '/' + single.id + '/changes', {
          ...fix,
          evidence: [[{ kind: 'owner' }]],
        })
      ).status,
      422,
    )
    assert.equal(
      (await api('POST', root + '/' + single.id + '/versions/1/source?asEmployee=' + aid, primary))
        .status,
      404,
    )
    await run('撤权后核对')
    assert.deepEqual(
      turns[1].employeeMemory.map((r) => r.id),
      [stable.id, independent.id],
    )
    assert.deepEqual(turns[1].employeeMemory[1].evidence, [alternate])
    assert.ok(!turns[1].projectMemory && !JSON.stringify(turns[1]).includes(primary.documentId))
    assert.equal((await json('GET', first + '/delivery/versions/1')).status, 'accepted')
    await json('POST', root + '/' + single.id + '/changes', {
      requestId: randomUUID(),
      action: 'withdraw',
      expectedVersion: 1,
    })
    await json('POST', '/api/projects/' + project.id + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: {
        kind: 'settings',
        fields: { title: '跨组研究', goal: '合成验收', employeeIds: [aid], leaderId: aid },
      },
    })
    assert.equal((await api('GET', proot + '?asEmployee=' + bid)).status, 404)
  },
)

test('upgrading a v2 journal preserves its paired identity and native session until a previously used source is removed', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'teloa-v2-journal-')),
    path = join(dir, 'node.sqlite')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const binding = {
    platformId: randomUUID(),
    userId: randomUUID(),
    workspaceId: randomUUID(),
    nodeId: randomUUID(),
    environmentId: randomUUID(),
    teamId: null,
  }
  const conversation = randomUUID(),
    native = randomUUID(),
    first = new NodeJournal(path),
    key = publicIdentity(first.key)
  first.bindSession(binding, conversation, native)
  first.close()
  const legacy = new DatabaseSync(path)
  legacy.exec(
    'ALTER TABLE sessions DROP COLUMN checkpoint; ALTER TABLE sessions DROP COLUMN context_key; PRAGMA user_version=2',
  )
  legacy.close()
  const upgraded = new NodeJournal(path)
  try {
    assert.equal(publicIdentity(upgraded.key), key)
    assert.equal(upgraded.scopedSession(binding, conversation, []), native)
    assert.equal(upgraded.scopedSession(binding, conversation, ['source-a']), native)
    assert.equal(upgraded.scopedSession(binding, conversation, []), undefined)
    assert.equal(upgraded.nativeSession(binding, conversation), undefined)
  } finally {
    upgraded.close()
  }
})
