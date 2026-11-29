import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { protocolFixture } from './protocol-fixture.mjs'

test('the default platform exposes no team DSH plugin operations, including to the owner', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const id = randomUUID(),
    base = '/api/teams/' + id + '/extensions/' + id
  const version = base + '/versions/' + id,
    installed = version + '/permissions/' + id
  const archive = version + '/artifacts/' + '0'.repeat(64)
  for (const [method, path] of [
    ['GET', '/api/extensions'],
    ['GET', base],
    ['GET', archive],
    ['PUT', archive],
    ['POST', base + '/permissions'],
    ['POST', base + '/permissions/' + id + '/check'],
    ['POST', installed + '/selection'],
    ['GET', installed + '/use'],
    ['POST', installed + '/use'],
  ]) {
    const response = await f.api(method, path)
    assert.equal(response.status, 404, method + ' ' + path)
    assert.equal((await response.json()).error, 'not_found', path)
  }
})
