import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test('teams can share an immutable package original, adopt different releases, and resolve a team edit without changing the other team', async (t) => {
  const { ctx, json, api } = await protocolFixture(t, { pairAssistant: false })
  const source = 'fixture-materials',
    key = 'shared-book',
    title = '分发资料'
  const resource = (version, body) => ({
    kind: 'material',
    source,
    key,
    version,
    title,
    description: title,
    definition: { format: 'text', body },
    dependencies: [],
  })
  const pack = (r) => ({
    kind: 'file',
    document: JSON.stringify({
      format: 'teloa.team/v1',
      source,
      key: 'handbooks',
      version: r.version,
      title,
      description: title,
      resources: [r],
    }),
  })
  const initial = resource('1.0.0', '发行时原文'),
    updated = resource('2.0.0', '新发行的原文')
  const a = await recordTeam(json, '资料甲', pack(initial)),
    b = await recordTeam(json, '资料乙', pack(initial))
  const lookup = async (id) => (await json('GET', '/api/teams/' + id + '/materials')).items[0]
  const original = await lookup(a.id)
  assert.equal((await lookup(b.id)).documentId, original.documentId)
  assert.equal(original.searchable, false)
  const root = '/api/materials/' + original.documentId,
    team = (id) => '/api/teams/' + id + '/materials/' + original.documentId
  const v = await json('GET', root + '/versions/1')
  assert.equal(v.body, initial.definition.body)
  assert.equal(v.packageVersion, '1.0.0')
  assert.equal((await json('GET', root + '/versions')).source.kind, 'package')
  await json('PUT', team(a.id) + '/use', {
    expectedRevision: 1,
    use: { mode: 'follow', searchable: true },
  })
  const edit = (id, expectedVersion, body) =>
    json('POST', team(id) + '/versions', {
      requestId: randomUUID(),
      expectedVersion,
      format: 'text',
      title,
      body,
    })
  const local = await edit(a.id, 1, '甲组错字修订')
  assert.equal((await lookup(a.id)).digest, local.digest)
  assert.equal((await lookup(b.id)).digest, original.digest)
  assert.equal((await api('GET', team(b.id) + '/versions/' + local.version)).status, 404)
  assert.equal((await api('GET', root + '/versions/' + local.version)).status, 404)
  assert.equal((await json('GET', root + '/versions')).versions.length, 1)
  const c = await recordTeam(json, '资料丙', pack(updated)),
    upstream = await lookup(c.id)
  assert.equal(upstream.documentId, original.documentId)
  assert.notEqual(upstream.version, 1)
  const adopt = { expectedHead: 1, version: upstream.version }
  assert.deepEqual(
    await json('PUT', root + '/head', adopt),
    await json('PUT', root + '/head', adopt),
  )
  const state = await json('GET', team(a.id) + '/edition')
  assert.equal(state.local, local.version)
  assert.equal(state.base, 1)
  assert.equal(state.original, upstream.version)
  assert.equal((await lookup(b.id)).version, 1)
  assert.equal((await lookup(c.id)).version, upstream.version)
  const choose = {
    expectedRevision: state.revision,
    local: state.local,
    original: state.original,
    keep: 'team',
  }
  await json('PUT', team(a.id) + '/edition', choose)
  assert.equal((await json('GET', team(a.id) + '/edition')).base, upstream.version)
  const revision = await json('POST', root + '/versions', {
    requestId: randomUUID(),
    expectedVersion: upstream.version,
    format: 'text',
    title,
    body: '下一次原版改动。',
  })
  assert.equal(
    (await api('PUT', team(a.id) + '/edition', { ...choose, keep: 'original' })).status,
    409,
  )
  const conflict = await json('GET', team(a.id) + '/edition')
  await json('PUT', team(a.id) + '/edition', {
    expectedRevision: conflict.revision,
    local: conflict.local,
    original: conflict.original,
    keep: 'original',
  })
  assert.equal((await lookup(a.id)).version, revision.version)
  const same = await edit(a.id, revision.version, '下一次原版改动。')
  assert.notEqual(same.version, revision.version)
  assert.equal((await json('GET', team(a.id) + '/edition')).local, null)
  await json('PUT', root + '/versions/1/distribution', { expectedRevision: 0, allowed: true })
  const exports = await json('POST', '/api/teams/' + b.id + '/exports/preview', {
    version: '1.0.0',
    title,
    description: title,
    materials: [{ documentId: original.documentId, version: 1 }],
  })
  assert.equal(exports.resources.length, 1)
  assert.equal(exports.resources[0].key, key)
  const storage = await ctx.database.pool.query(
    'SELECT count(*)::int AS n FROM material_versions WHERE package_version_id IS NOT NULL AND file_id IS NULL AND document_id=$1',
    [original.documentId],
  )
  assert.equal(storage.rows[0].n, 2)
})
