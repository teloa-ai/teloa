import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'

test('owner entry grants bind one employee and record type, retain receipts after revocation, and confer no reading privileges', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(f.json, '有录入权的团队'),
    other = await recordTeam(f.json, '另一支团队')
  const employee = team.employees[0].id,
    type = team.resources.find((r) => r.resource.kind === 'record-type')
  const root = '/api/teams/' + team.id
  const access = root + '/employees/' + employee + '/record-entry-grants'
  const command = { requestId: randomUUID(), expectedRevision: 0, enabled: true }
  assert.deepEqual(await f.json('GET', access), { grants: [] })
  assert.equal((await f.api('PUT', access + '/' + type.id, command, '')).status, 401)
  assert.equal(
    (
      await f.api(
        'PUT',
        access + '/' + other.resources.find((r) => r.resource.kind === 'record-type').id,
        command,
      )
    ).status,
    404,
  )
  assert.equal((await f.api('GET', access + '?asEmployee=' + employee)).status, 403)
  assert.equal(
    (await f.api('PUT', access + '/' + type.id + '?asEmployee=' + employee, command)).status,
    403,
  )
  const response = await f.json('PUT', access + '/' + type.id, command)
  assert.equal(response.revision, 1)
  assert.equal(response.recordTypeId, type.id)
  const write = root + '/record-types/' + type.id + '/local-records'
  const input = {
    requestId: randomUUID(),
    definitionVersionId: type.versionId,
    target: { kind: 'create' },
    fields: { title: '现场摘录', severity: 'low', status: 'open' },
  }
  const local = await f.json('POST', write, input)
  assert.equal(
    (await f.api('GET', root + '/records/' + local.recordId + '?asEmployee=' + employee)).status,
    404,
  )
  assert.equal((await f.api('POST', write + '?asEmployee=' + employee, input)).status, 403)
  const next = { requestId: randomUUID(), expectedRevision: 1, enabled: false }
  const revoked = await f.json('PUT', access + '/' + type.id, next)
  assert.equal(revoked.enabled, false)
  assert.deepEqual(await f.json('PUT', access + '/' + type.id, command), response)
  assert.deepEqual(await f.json('GET', access), { grants: [revoked] })
  assert.equal(
    (await f.api('PUT', access + '/' + type.id, { ...command, requestId: randomUUID() })).status,
    409,
  )
  assert.equal(
    (await f.api('PUT', access + '/' + type.id, { ...command, enabled: false })).status,
    409,
  )
})
