import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'

test('the employee material view reads authorized editions and keeps original documents and administration with the owner', async (t) => {
  const { api, json, endpoint, closePeers } = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(json, '资料视角核对')
  const member = await activateTeamEmployee(json, team, endpoint)
  closePeers(() => member.peer.stop())
  const employee = member.employee.id
  const scope = '?asEmployee=' + employee
  const library = '/api/materials'
  const create = {
    requestId: randomUUID(),
    format: 'text',
    title: '核对清单',
    body: '仅用于资料视角验收',
    source: { kind: 'authored' },
  }
  const doc = await json('POST', library, create)
  const original = library + '/' + doc.documentId
  const directory = '/api/teams/' + team.id + '/materials'
  const selected = directory + '/' + doc.documentId
  const grant = selected + '/employees/' + employee
  await json('PUT', selected + '/use', {
    expectedRevision: 0,
    use: { mode: 'follow', searchable: false },
  })
  await json('PUT', grant, { expectedRevision: 0, access: 'read' })
  const edit = {
    requestId: randomUUID(),
    expectedVersion: 1,
    format: 'text',
    title: create.title,
    body: '本人另存的版本',
  }
  const ownerOnly = [
    ['GET', library],
    ['GET', original + '/versions'],
    ['GET', original + '/versions/1'],
    ['GET', original + '/teams'],
    ['GET', selected + '/edition'],
    ['GET', selected + '/current'],
    ['GET', selected + '/use'],
    ['GET', selected + '/employees'],
    ['POST', library, { ...create, requestId: randomUUID() }],
    ['POST', original + '/versions', edit],
    ['PUT', original + '/versions/1/distribution', { expectedRevision: 0, allowed: true }],
    ['POST', selected + '/versions', edit],
    ['PUT', grant, { expectedRevision: 1, access: 'edit' }],
    ['PUT', selected + '/use', { expectedRevision: 1, use: { mode: 'remove' } }],
    ['GET', original + '/file-source'],
    ['POST', original + '/file-source/refresh'],
    ['POST', original + '/file-source/stop', { expectedVersion: 1 }],
    ['POST', library + '/tracked-files/preview', { environmentId: randomUUID(), path: 'notes.md' }],
  ]
  for (const [method, path, input] of ownerOnly) {
    const result = await api(method, path + scope, input)
    assert.equal(result.status, 403, method + ' ' + path)
    assert.equal((await result.json()).error, 'owner_required')
  }
  assert.equal((await api('GET', library + scope, undefined, '')).status, 401)
  assert.equal((await json('GET', original + '/versions')).head, 1)
  assert.equal((await json('GET', original + '/versions/1')).distributable, false)
  assert.equal((await json('GET', selected + '/edition')).local, null)
  assert.equal((await json('GET', selected + '/use')).revision, 1)
  assert.ok(
    (await json('GET', directory + scope)).items.some((row) => row.documentId === doc.documentId),
  )
  assert.equal((await json('GET', selected + '/versions/1' + scope)).body, create.body)
  await json('PUT', grant, { expectedRevision: 1, access: 'none' })
  assert.equal((await api('GET', selected + '/versions/1' + scope)).status, 404)
  assert.equal((await json('GET', original + '/versions/1')).body, create.body)
})

test('an owner can enroll only a still-adopted edition visible to the selected employee and retries preserve other teams and grants', async (t) => {
  const { api, json, endpoint, closePeers } = await protocolFixture(t, { pairAssistant: false })
  const a = await recordTeam(json, '甲资料组'),
    b = await recordTeam(json, '乙资料组')
  for (const team of [a, b]) {
    const member = await activateTeamEmployee(json, team, endpoint)
    closePeers(() => member.peer.stop())
  }
  const emp = a.employees[0].id,
    other = b.employees[0].id
  const create = () =>
    json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      title: '同名手册',
      body: '合成检索术语',
      format: 'text',
    })
  const ref = await create(),
    hidden = await create()
  const root = (team) => '/api/teams/' + team.id + '/materials'
  const path = root(a) + '/' + ref.documentId
  const enroll = path + '/search-enrollment'
  for (const [team, doc] of [
    [a, ref],
    [a, hidden],
    [b, ref],
  ]) {
    await json('PUT', root(team) + '/' + doc.documentId + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: false },
    })
  }
  await json('PUT', path + '/employees/' + emp, { expectedRevision: 0, access: 'read' })
  const groups = '/api/material-library/' + ref.documentId + '/retrieval-employees'
  assert.equal((await api('GET', groups, undefined, '')).status, 401)
  assert.equal((await api('GET', groups + '?asEmployee=' + emp)).status, 403)
  assert.equal((await api('GET', groups + '?before=invalid')).status, 400)
  assert.deepEqual(
    (await json('GET', groups)).items.map((row) => [row.id, row.teamId]),
    [[emp, a.id]],
  )
  assert.deepEqual(await json('GET', groups + '?before=' + emp), { items: [], next: null })
  const directory = root(a) + '?asEmployee=' + emp
  const target = async () =>
    (await json('GET', directory)).items.find((row) => row.documentId === ref.documentId)
  const first = await target()
  assert.ok(first && !first.searchable)
  const body = {
    employeeId: emp,
    expectedVersion: first.version,
    expectedRevision: first.useRevision,
  }
  assert.equal((await api('PUT', enroll, body, '')).status, 401)
  assert.equal((await api('PUT', enroll + '?asEmployee=' + emp, body)).status, 403)
  assert.equal((await api('PUT', enroll, { ...body, employeeId: other })).status, 404)
  assert.equal(
    (await api('PUT', root(a) + '/' + hidden.documentId + '/search-enrollment', body)).status,
    404,
  )
  const both = await Promise.all([json('PUT', enroll, body), json('PUT', enroll, body)])
  assert.deepEqual(both.map((r) => r.outcome).sort(), ['added', 'present'])
  assert.ok(
    both.every(
      (r) =>
        r.documentId === ref.documentId &&
        r.version === first.version &&
        r.revision === first.useRevision + 1,
    ),
  )
  const actual = await target()
  assert.ok(actual.searchable && actual.following)
  const grants = await json('GET', path + '/employees')
  assert.equal(grants.items.find((row) => row.id === emp).access, 'read')
  assert.equal((await json('GET', root(b) + '/' + ref.documentId + '/use')).searchable, false)
  const search = root(a) + '/search?' + new URLSearchParams({ q: '合成检索术语', asEmployee: emp })
  assert.deepEqual(
    (await json('GET', search)).items.map((r) => r.documentId),
    [ref.documentId],
  )
  await json('PUT', path + '/use', {
    expectedRevision: actual.useRevision,
    use: { mode: 'follow', searchable: false },
  })
  assert.equal((await api('PUT', enroll, body)).status, 409)
  assert.deepEqual((await json('GET', search)).items, [])
  const beforeEdit = await target()
  await json('POST', '/api/materials/' + ref.documentId + '/versions', {
    requestId: randomUUID(),
    expectedVersion: first.version,
    title: '同名手册',
    format: 'text',
    body: '新的合成版本',
  })
  assert.equal(
    (await api('PUT', enroll, { ...body, expectedRevision: beforeEdit.useRevision })).status,
    409,
  )
  const changed = await target()
  assert.ok(changed.version > first.version && !changed.searchable)
  await json('PUT', path + '/employees/' + emp, { expectedRevision: 1, access: 'none' })
  assert.equal(
    (
      await api('PUT', enroll, {
        ...body,
        expectedVersion: changed.version,
        expectedRevision: changed.useRevision,
      })
    ).status,
    404,
  )
  assert.ok(!(await json('GET', directory)).items.some((r) => r.documentId === ref.documentId))
  assert.equal((await json('GET', path + '/use')).searchable, false)
})
