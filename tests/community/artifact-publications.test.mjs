import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { Readable } from 'node:stream'
import { sendEvidence } from '../../packages/teloa/platform/lib/domains/evidence/index.js'
import { ArtifactPublications } from '../../packages/teloa/platform/lib/domains/publications/store.js'
import { confirmPublication } from '../../packages/teloa/protocol/lib/index.js'
import { canonicalJson, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'

test('a verified preview releases its stream if the reader disconnects before the first byte', async () => {
  const bytes = Buffer.from('preview'),
    file = { title: 'preview.txt', bytes: bytes.length, digest: sha256(bytes) }
  const disconnected = Readable.from([bytes])
  await sendEvidence({ destroyed: true }, { ...file, stream: disconnected })
  assert.equal(disconnected.destroyed, true)
  const failed = Readable.from([bytes])
  const response = {
    writeHead() {
      throw Error('headers unavailable')
    },
  }
  await assert.rejects(sendEvidence(response, { ...file, stream: failed }), /headers unavailable/)
  assert.equal(failed.destroyed, true)
})

test(
  'a fixed report or selected record fields publish as independent copies with their own attachment and audience',
  { timeout: 90000 },
  async (t) => {
    const { api, json, ctx, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const a = await recordTeam(json, '来源团队'),
      b = await recordTeam(json, '接收团队'),
      peers = []
    closePeers(async () => {
      for (const peer of peers) await peer.stop()
    })
    for (const team of [a, b]) peers.push((await activateTeamEmployee(json, team, endpoint)).peer)
    const { fact, task, main, privateFile, submitted, grant, root, actions, send } =
      await sourceReport(ctx, json, a)
    const service = '/api/publications',
      query = (employee) => '?asEmployee=' + employee,
      reader = b.employees[0]
    const selection = {
      source: { kind: 'report', teamId: a.id, taskId: task.taskId, version: 1 },
      target: { kind: 'team', id: b.id },
      attachments: [main.id],
    }
    const preview = (input) => json('POST', service + '/preview', input)
    const checked = await preview(selection)
    assert.equal(checked.content.files.length, 1)
    assert.equal(checked.content.body, '以这个版本作复核。')
    assert.equal(checked.targetName, '接收团队')
    const request = { ...selection, requestId: randomUUID(), digest: checked.digest }
    assert.equal((await api('POST', service, { ...request, attachments: [] })).status, 409)
    assert.equal((await api('POST', service, request, '')).status, 401)
    const who = await json('GET', '/api/session')
    const normalized = confirmPublication.parse(request)
    const { requestId, ...reviewed } = normalized
    const proof = sha256(canonicalJson(reviewed))
    const lookup = service + '/receipts/publish/' + requestId + '?proof=' + proof
    assert.deepEqual(await json('GET', lookup), { state: 'missing' })
    let racingRead
    const committed = await ctx.database.transaction(async (c) => {
      const copy = await new ArtifactPublications(ctx).publish(c, who, normalized)
      const { pid } = (await c.query('SELECT pg_backend_pid() AS pid')).rows[0]
      racingRead = api('GET', lookup)
      await until(
        () =>
          ctx.database.pool.query(
            'SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS waiting',
            [pid],
          ),
        (r) => r.rows[0].waiting,
        'receipt lookup awaiting original commit',
      )
      return copy
    })
    assert.deepEqual(await (await racingRead).json(), { state: 'received', ...committed })
    const [saved, replayed] = await Promise.all([
      json('POST', service, request),
      json('POST', service, request),
    ])
    assert.deepEqual(replayed, saved)
    assert.deepEqual(saved, committed)
    assert.equal((await api('POST', service, { ...request, attachments: [] })).status, 409)
    const copy = service + '/' + saved.id
    const owner = await json('GET', copy),
      accessible = await json('GET', copy + query(reader.id))
    assert.deepEqual(owner.source, selection.source)
    assert.equal(accessible.source, null)
    assert.equal(accessible.content.files.length, 1)
    const file = accessible.content.files[0]
    assert.notEqual(file.id, main.id)
    const link = copy + '/files/' + file.id
    assert.equal(await (await api('GET', link + query(reader.id))).text(), '准许交接的材料')
    assert.equal(
      (await api('GET', copy + '/files/' + privateFile.id + query(reader.id))).status,
      404,
    )
    assert.equal((await api('GET', link + query(a.employees[0].id))).status, 404)
    assert.equal(
      (await api('GET', root + '/evidence/' + main.id + '/content' + query(reader.id))).status,
      404,
    )
    assert.ok(!JSON.stringify(accessible).includes(privateFile.id))
    assert.equal((await json('GET', service + query(reader.id))).items.length, 1)
    // A changed report and loss of source access do not change a deliberately published copy.
    await send(actions, {
      action: 'review',
      decision: 'return',
      reportId: submitted.reportId,
      version: 1,
      reason: '补一个结论',
    })
    await send(actions, {
      action: 'submit',
      expectedVersion: 1,
      report: {
        title: '第二版',
        body: '仅第二版的说明。',
        basis: { factId: fact.id, recordVersionId: fact.recordVersionId },
        evidence: [],
        gaps: [],
      },
    })
    await json('DELETE', root + '/employees/' + a.employees[0].id + '/record-grants/' + grant.id)
    assert.equal((await json('GET', copy + query(reader.id))).content.body, checked.content.body)
    const activation = '/api/teams/' + b.id + '/resources/' + reader.resourceId + '/enabled'
    await json('PUT', activation, { enabled: false })
    assert.equal((await api('GET', link + query(reader.id))).status, 404)
    await json('PUT', activation, { enabled: true })
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '定向分享', goal: '核对可见范围', employeeIds: [reader.id] },
    })
    const selection2 = {
      source: { kind: 'record', teamId: a.id, recordId: fact.recordId, factId: fact.id },
      target: { kind: 'project', id: project.id },
      fields: ['severity'],
      attachments: [],
    }
    const record = await preview(selection2)
    assert.deepEqual(record.content.fields, { severity: 'high' })
    assert.ok(!JSON.stringify(record).includes('private-external-key'))
    assert.ok(!JSON.stringify(record).includes('仅本队可读'))
    assert.equal(
      (await api('POST', service + '/preview', { ...selection2, fields: ['unknown'] })).status,
      422,
    )
    const second = await json('POST', service, {
      ...selection2,
      digest: record.digest,
      requestId: randomUUID(),
    })
    assert.deepEqual(
      (await json('GET', service + '/' + second.id + query(reader.id))).content.fields,
      { severity: 'high' },
    )
    const edit = (fields) =>
      json('POST', '/api/projects/' + project.id + '/changes', {
        requestId: randomUUID(),
        expectedRevision: 0,
        change: { kind: 'settings', fields },
      })
    await edit({
      title: '更名后的接收项目',
      goal: '核对可见范围',
      employeeIds: [a.employees[0].id],
      leaderId: a.employees[0].id,
    })
    assert.equal(
      (
        await api('POST', service, {
          ...selection2,
          digest: record.digest,
          requestId: randomUUID(),
        })
      ).status,
      409,
    )
    assert.equal((await api('GET', service + '/' + second.id + query(reader.id))).status, 404)
    assert.deepEqual(
      (await json('GET', service + query(reader.id))).items.map((x) => x.id),
      [saved.id],
    )
    const withdraw = { requestId: randomUUID(), digest: saved.digest, reason: '结束本次团队共享' }
    const [done, again] = await Promise.all([
      json('POST', copy + '/withdraw', withdraw),
      json('POST', copy + '/withdraw', withdraw),
    ])
    assert.deepEqual(done, again)
    assert.equal(
      (await api('POST', copy + '/withdraw', { ...withdraw, reason: 'changed' })).status,
      409,
    )
    assert.equal((await json('GET', copy)).content, null)
    assert.equal((await api('GET', link + query(reader.id))).status, 410)
    assert.equal((await api('GET', copy + query(reader.id))).status, 410)
    assert.deepEqual((await json('GET', service + query(reader.id))).items, [])
    assert.deepEqual(
      (await json('GET', service + '?state=withdrawn')).items.map((x) => x.id),
      [saved.id],
    )
    assert.deepEqual(
      (await json('GET', service + '?source=artifact')).items.map((x) => x.id),
      [saved.id],
    )
    assert.equal((await json('GET', service + '/' + second.id)).content.fields.severity, 'high')
    assert.deepEqual(await json('POST', service, request), saved)
  },
)
