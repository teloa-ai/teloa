import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { recordSource } from '../business-fixture.mjs'

export async function collectAlerts(t, json, team, ids) {
  const token = randomUUID(),
    reads = [],
    time = '2026-01-01T12:00:00Z'
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://fixture.invalid')
    if (request.method !== 'GET' || path.pathname !== '/history') {
      response.writeHead(405).end()
      return
    }
    if (request.headers.authorization !== 'Bearer ' + token) {
      response.writeHead(401).end()
      return
    }
    const cursor = path.searchParams.get('cursor')
    reads.push(cursor)
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify({
        format: 'teloa.changes/v1',
        batchKey: cursor ?? 'initial',
        nextCursor: 'recorded',
        hasMore: false,
        coverage: { from: time, to: time },
        gaps: [],
        items: cursor
          ? []
          : ids.map((id) => ({
              eventKey: 'created-' + id,
              revision: '1',
              order: '1',
              record: { id, title: id, severity: 'high', status: 'open', 'changed-at': time },
            })),
      }),
    )
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((done) => server.close(done)))
  const credential = await json('POST', '/api/credentials', {
    teamId: team.id,
    name: '合成只读来源凭据',
    value: token,
  })
  const source = await recordSource(
    json,
    team,
    '合成告警源',
    'http://127.0.0.1:' + server.address().port + '/history',
    { mode: 'platform', credentialId: credential.id },
  )
  const path = '/api/teams/' + team.id + '/sources/' + source.id
  const sync = () => json('POST', path + '/rules/' + source.ruleId + '/sync')
  const first = await sync()
  const facts = await Promise.all(first.factIds.map((id) => json('GET', path + '/facts/' + id)))
  assert.deepEqual(
    facts.map((fact) => fact.externalId),
    ids,
  )
  assert.deepEqual((await sync()).factIds, [])
  assert.deepEqual(reads, [null, 'recorded'])
  return { source, facts, getFact: (id) => json('GET', path + '/facts/' + id) }
}
