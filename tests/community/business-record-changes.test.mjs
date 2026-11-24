import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'

test('record change reviews start empty for each formal team and require the signed-in owner', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(f.json, '业务更正甲'),
    path = '/api/teams/' + team.id + '/record-changes'
  assert.deepEqual(await f.json('GET', path), { items: [], next: null, total: 0 })
  assert.equal((await f.api('GET', path, undefined, '')).status, 401)
  assert.equal((await f.api('GET', path + '?asEmployee=' + team.employees[0].id)).status, 403)
  assert.equal((await f.api('GET', path + '/' + randomUUID())).status, 404)
})
