import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import { publicIdentity, sha256 } from '@teloa/protocol/node'
import { cookieFrom, launch } from './platform-fixture.ts'

test(
  'a released team package imports offline, can be adopted selectively and keeps each team independent',
  { timeout: 90000 },
  async (t) => {
    const pg = await new PostgreSqlContainer('postgres:16.15-alpine').start()
    const signing = generateKeyPairSync('ed25519')
    const release = new URL('../../../../team-packages/', import.meta.url)
    const file = await readFile(
      new URL('teams/teloa/security-operations/1.0.0/team.json', release),
      'utf8',
    )
    const index = JSON.parse(await readFile(new URL('index.json', release), 'utf8'))
    let bytes = Buffer.from(JSON.stringify({ ...index, revision: index.revision + 1 })),
      signature = sign(null, bytes, signing.privateKey),
      gets = 0
    const remote = createServer((req, res) => {
      gets++
      res.end(req.url?.endsWith('.sig') ? signature : bytes)
    }).listen(0, '127.0.0.1')
    await once(remote, 'listening')
    const address = remote.address()
    assert.ok(address && typeof address !== 'string')
    const app = launch(pg.getConnectionUri(), {
      nodeSigningKey: generateKeyPairSync('ed25519').privateKey,
      catalog: {
        indexUrl: 'http://127.0.0.1:' + address.port + '/index.json',
        publicKey: signing.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      },
    })
    t.after(async () => {
      try {
        await (await app).stop()
      } finally {
        remote.closeAllConnections()
        await new Promise((done) => remote.close(done))
        await pg.stop()
      }
    })
    const { ctx, request } = await app
    assert.equal((await request('/api/catalog/teams')).status, 401)
    const cookie = cookieFrom(
      await request('/api/session/initialize', 'POST', {
        setupCode: await ctx.identity.createSetupCode(),
        password: 'synthetic catalog owner',
      }),
    )
    const read = async (path: string, method = 'GET', input?: unknown) => {
      const res = await request(path, method, input, cookie)
      assert.equal(res.status, 200)
      return res.json()
    }
    const post = (path: string, input: unknown) => request(path, 'POST', input, cookie)
    const list = await read('/api/catalog/teams')
    assert.equal(list.teams.length, 1)
    assert.equal(list.teams[0].version, '1.1.0')
    const entry = index.teams.find((e: { version: string }) => e.version === '1.0.0')
    const source = {
      kind: 'official',
      source: entry.source,
      key: entry.key,
      version: entry.version,
    }
    const target = { mode: 'new-team', name: 'Team A' }
    const previewPath = '/api/team-preparations/preview',
      adopt = '/api/team-preparations'
    const preview = await read(previewPath, 'POST', { source, target })
    const local = { kind: 'file', document: file }
    const filePreview = await read(previewPath, 'POST', { source: local, target })
    assert.equal(preview.digest, sha256(file))
    assert.deepEqual(preview.resources, filePreview.resources)
    assert.equal(filePreview.review, 'bundled')
    assert.deepEqual(
      entry.resources,
      JSON.parse(file).resources.map(
        ({ kind, source, key, version, title, description }: Record<string, string>) => ({
          kind,
          source,
          key,
          version,
          title,
          description,
        }),
      ),
    )
    assert.equal(gets, 0)
    const input = { requestId: randomUUID(), source, target, digest: preview.digest }
    // Interrupt the last part of preparation after employees and resources have been inserted.
    await ctx.database.pool.query(
      "ALTER TABLE team_resources ADD CONSTRAINT fixture_interrupt CHECK (kind <> 'plan')",
    )
    try {
      assert.equal((await post(adopt, input)).status, 500)
      assert.equal((await ctx.database.pool.query('SELECT id FROM team_preparations')).rowCount, 0)
      assert.equal((await ctx.database.pool.query('SELECT id FROM team_employees')).rowCount, 0)
      assert.equal(
        (await ctx.database.pool.query('SELECT id FROM teams WHERE NOT is_general')).rowCount,
        0,
      )
    } finally {
      await ctx.database.pool.query('ALTER TABLE team_resources DROP CONSTRAINT fixture_interrupt')
    }
    const [a, retry] = await Promise.all([read(adopt, 'POST', input), read(adopt, 'POST', input)])
    assert.equal(a.id, retry.id)
    assert.equal(a.teamId, retry.teamId)
    assert.equal(a.team.resources.length, preview.resources.length)
    assert.equal(a.team.employees.length, 1)
    assert.equal(a.team.employees[0].status, 'paused')
    assert.equal(
      (await post(adopt, { ...input, target: { ...target, name: 'Changed' } })).status,
      409,
    )
    assert.equal((await post(adopt, { ...input, requestId: randomUUID() })).status, 409)
    const b = await read(adopt, 'POST', {
      ...input,
      source: local,
      target: { ...target, name: 'Team B' },
      requestId: randomUUID(),
      createAnother: true,
    })
    assert.notEqual(a.teamId, b.teamId)
    assert.notEqual(a.team.environmentId, b.team.environmentId)
    assert.notEqual(a.team.employees[0].identityId, b.team.employees[0].identityId)
    const nodeKey = publicIdentity(generateKeyPairSync('ed25519').publicKey)
    const node = await read('/api/nodes', 'POST', { nodeKey, teamId: a.teamId })
    assert.equal(node.binding.environmentId, a.team.environmentId)
    assert.equal((await post('/api/nodes', { nodeKey, teamId: b.teamId })).status, 409)
    await read('/api/nodes/' + node.binding.nodeId, 'DELETE')
    const replacement = await read('/api/nodes', 'POST', {
      nodeKey: publicIdentity(generateKeyPairSync('ed25519').publicKey),
      teamId: a.teamId,
    })
    assert.notEqual(replacement.binding.environmentId, node.binding.environmentId)
    assert.equal(
      (await read('/api/teams/' + a.teamId)).environmentId,
      replacement.binding.environmentId,
    )
    const simple = JSON.parse(file)
    simple.source = 'community'
    simple.key = 'handbook'
    simple.resources = simple.resources.filter((r: { kind: string }) => r.kind === 'material')
    const library = { kind: 'file', document: JSON.stringify(simple) }
    const pre = await read(previewPath, 'POST', {
      source: library,
      target: { mode: 'new-team', name: 'Library' },
    })
    assert.equal(pre.review, 'unreviewed')
    const ref = await read(adopt, 'POST', {
      source: library,
      target: { mode: 'new-team', name: 'Library' },
      requestId: randomUUID(),
      digest: pre.digest,
    })
    assert.equal(ref.team.resources.length, 1)
    assert.equal(ref.team.employees.length, 0)
    const dashboard = preview.resources.find((r: { kind: string }) => r.kind === 'dashboard')
    const selection = {
      mode: 'add-resources',
      teamId: ref.teamId,
      selected: [
        {
          kind: dashboard.kind,
          source: dashboard.source,
          key: dashboard.key,
          version: dashboard.version,
        },
      ],
    }
    const picked = await read(previewPath, 'POST', { source, target: selection })
    assert.equal(picked.resources.length, 5)
    assert.equal(
      (
        await read(adopt, 'POST', {
          source,
          target: selection,
          digest: preview.digest,
          requestId: randomUUID(),
        })
      ).team.resources.length,
      6,
    )
    const conflict = JSON.parse(file)
    conflict.resources[0].definition.body += ' different'
    const changed = { kind: 'file', document: JSON.stringify(conflict) }
    const conflictPreview = await read(previewPath, 'POST', { source: changed, target })
    assert.equal(conflictPreview.review, 'unreviewed')
    assert.equal(conflictPreview.conflicts.length, 1)
    assert.equal(
      (
        await post(adopt, {
          source: changed,
          target,
          digest: conflictPreview.digest,
          requestId: randomUUID(),
          createAnother: true,
        })
      ).status,
      409,
    )
    const newVersion = JSON.parse(file)
    newVersion.version = '1.1.0'
    const upgraded = { kind: 'file', document: JSON.stringify(newVersion) },
      v2 = await read(previewPath, 'POST', { source: upgraded, target })
    const c = await read(adopt, 'POST', {
      ...input,
      source: upgraded,
      digest: v2.digest,
      requestId: randomUUID(),
      createAnother: true,
    })
    assert.equal(c.version, '1.1.0')
    assert.notEqual(c.teamId, a.teamId)
    assert.equal((await read(adopt, 'POST', input)).version, '1.0.0')
    assert.equal(gets, 0)
    assert.equal((await read('/api/catalog/refresh', 'POST', {})).revision, index.revision + 1)
    bytes = Buffer.from(JSON.stringify({ ...index, revision: index.revision + 2 }))
    assert.equal((await post('/api/catalog/refresh', {})).status, 422)
    assert.equal((await read('/api/catalog/teams')).revision, index.revision + 1)
    bytes = Buffer.from(JSON.stringify(index))
    signature = sign(null, bytes, signing.privateKey)
    assert.equal((await post('/api/catalog/refresh', {})).status, 409)
    const bad = {
      ...simple,
      resources: [{ ...simple.resources[0], accountPassword: 'synthetic-invalid' }],
    }
    assert.equal(
      (await post(previewPath, { source: { kind: 'file', document: JSON.stringify(bad) }, target }))
        .status,
      422,
    )
  },
)
