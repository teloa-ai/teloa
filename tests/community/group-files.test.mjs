import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { contentDigest, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test('group file uploads preserve fixed bytes and require a visible message and an explicit grant for each employee', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const [first, second] = await Promise.all([
    recordTeam(f.json, '文件甲组'),
    recordTeam(f.json, '文件乙组'),
  ])
  const alice = first.employees[0].id,
    bob = second.employees[0].id
  const group = async (name) =>
    (await f.json('POST', '/api/groups', { requestId: randomUUID(), name, employeeIds: [alice] }))
      .id
  const a = '/api/groups/' + (await group('附件讨论')),
    other = '/api/groups/' + (await group('另一个讨论'))
  const root = a + '/file-uploads',
    files = a + '/files'
  const owner = (await f.api('POST', '/api/session/login', { password: 'synthetic owner' })).headers
    .get('set-cookie')
    .split(';')[0]
  const put = (path, data, cookie = owner) =>
    fetch(f.base + path, {
      method: 'PUT',
      headers: { cookie, 'content-type': 'application/octet-stream' },
      body: data,
    })
  const input = (name, mediaType, data, expectedRevision = 0) => ({
    name,
    mediaType,
    bytes: data.length,
    digest: sha256(data),
    requestId: randomUUID(),
    expectedRevision,
  })
  const raw = Buffer.from('时间,现象\n' + '09:00,合成记录\n'.repeat(16000)),
    csv = input('当班记录.csv', 'text/csv', raw)
  const employeeView = '?asEmployee=' + alice
  assert.equal((await f.api('POST', root + employeeView, csv)).status, 403)
  assert.equal((await f.api('POST', root, csv, '')).status, 401)
  assert.equal((await f.api('POST', root, { ...csv, mediaType: 'application/pdf' })).status, 422)
  const [reserved, duplicate] = await Promise.all([
    f.json('POST', root, csv),
    f.json('POST', root, csv),
  ])
  assert.deepEqual(reserved, duplicate)
  assert.equal((await f.api('POST', root, { ...csv, name: '其他记录.csv' })).status, 409)
  assert.equal(
    (await f.api('POST', root, { ...csv, requestId: randomUUID(), expectedRevision: 5 })).status,
    409,
  )
  const upload = root + '/' + reserved.id + '/content',
    file = files + '/' + reserved.id
  assert.equal((await put(upload, raw, '')).status, 401)
  assert.equal((await put(upload + employeeView, raw)).status, 403)
  assert.equal((await put(other + '/file-uploads/' + reserved.id + '/content', raw)).status, 404)
  assert.equal((await put(upload, Buffer.from('x'.repeat(raw.length)))).status, 422)
  const post = { requestId: randomUUID(), body: '', files: [reserved.id] }
  assert.equal((await f.api('POST', a + '/messages', post)).status, 404)
  assert.deepEqual((await f.json('GET', a + '/messages')).messages, [])
  const uploads = await Promise.all([put(upload, raw), put(upload, raw)])
  for (const receipt of uploads) {
    assert.equal(receipt.status, 200)
    assert.deepEqual(await receipt.json(), { id: reserved.id, complete: true })
  }
  const meta = {
    id: reserved.id,
    name: csv.name,
    mediaType: csv.mediaType,
    bytes: raw.length,
    digest: sha256(raw),
  }
  assert.deepEqual((await f.json('GET', files)).files, [meta])
  assert.equal((await f.api('POST', other + '/messages', post)).status, 404)
  const [sent, again] = await Promise.all([
    f.json('POST', a + '/messages', post),
    f.json('POST', a + '/messages', post),
  ])
  assert.deepEqual(sent, again)
  assert.deepEqual((await f.json('GET', a + '/messages')).messages[0].files, [meta])
  const read = (who) => f.api('GET', file + '/content' + (who ? '?asEmployee=' + who : ''))
  async function checkBytes(download, data) {
    const r = await download
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('content-digest'), contentDigest(sha256(data)))
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), data)
  }
  const paused = f.holdNextResponse('GET', file + '/content')
  try {
    const download = fetch(f.base + file + '/content', {
      headers: { cookie: owner },
      signal: AbortSignal.timeout(12000),
    })
    await Promise.all([
      checkBytes(download, raw),
      paused.received.then((status) => {
        assert.equal(status, 200)
        paused.release()
      }),
    ])
  } finally {
    paused.release()
  }
  assert.equal((await read(alice)).status, 404)
  assert.deepEqual((await f.json('GET', a + '/messages?asEmployee=' + alice)).messages[0].files, [])
  const grant = (who, active, expectedRevision) =>
    f.api('PUT', file + '/grants/' + who, { active, expectedRevision })
  const memberGrants = a + '/members/' + alice + '/file-grants'
  const choice = { active: true, expectedRevision: 0 }
  assert.equal((await f.api('PUT', file + '/grants/' + alice + employeeView, choice)).status, 403)
  assert.equal(
    (
      await f.api('PUT', memberGrants + employeeView, {
        changes: [{ fileId: reserved.id, ...choice }],
      })
    ).status,
    403,
  )
  assert.equal((await f.api('DELETE', file + employeeView)).status, 403)
  const unchanged = (await f.json('GET', memberGrants)).files.find(
    (item) => item.id === reserved.id,
  )
  assert.equal(unchanged.active, false)
  assert.equal(unchanged.revision, 0)
  assert.equal((await grant(bob, true, 0)).status, 404)
  assert.equal((await grant(alice, true, 0)).status, 200)
  assert.deepEqual(await (await grant(alice, true, 0)).json(), { active: true, revision: 1 })
  assert.equal((await grant(alice, false, 0)).status, 409)
  await checkBytes(read(alice), raw)
  const change = async (change) =>
    f.json('POST', a + '/changes', {
      change,
      expectedRevision: (await f.json('GET', a)).revision,
      requestId: randomUUID(),
    })
  await change({ kind: 'member', employeeId: bob, active: true })
  assert.equal((await grant(bob, true, 0)).status, 200)
  assert.equal((await read(bob)).status, 404)
  await change({ kind: 'history', enabled: true })
  await checkBytes(read(bob), raw)
  await change({ kind: 'member', employeeId: alice, active: false })
  assert.equal((await read(alice)).status, 404)
  await change({ kind: 'member', employeeId: alice, active: true })
  assert.equal((await read(alice)).status, 404)
  assert.deepEqual(
    (await f.json('GET', file + '/grants')).grants.find((x) => x.employeeId === alice),
    { employeeId: alice, active: false, revision: 2 },
  )
  assert.equal((await grant(alice, true, 1)).status, 409)
  assert.equal((await grant(alice, true, 2)).status, 200)
  await checkBytes(read(alice), raw)
  assert.equal((await f.api('GET', other + '/files/' + reserved.id + '/content')).status, 404)
  assert.equal((await f.api('GET', '/api/files/' + reserved.id)).status, 404)
  const sharp = createRequire(
    new URL('../../packages/teloa/platform/package.json', import.meta.url),
  )('sharp')
  const jpeg = await sharp({
    create: { width: 36, height: 12, channels: 3, background: '#40718c' },
  })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer()
  const photo = input('例图.jpg', 'image/jpeg', jpeg, (await f.json('GET', a)).revision)
  const image = await f.json('POST', root, photo)
  assert.equal((await put(root + '/' + image.id + '/content', jpeg)).status, 200)
  const downloaded = await f.api('GET', files + '/' + image.id + '/content')
  const normalized = Buffer.from(await downloaded.arrayBuffer())
  const attrs = await sharp(normalized).metadata()
  assert.equal(attrs.exif, undefined)
  assert.equal(attrs.width, 12)
  assert.equal(attrs.height, 36)
  assert.notEqual(photo.digest, sha256(normalized))
  assert.equal(downloaded.headers.get('content-digest'), contentDigest(sha256(normalized)))
  const memberFiles = a + '/members/' + alice + '/file-grants'
  const edits = [
    { fileId: reserved.id, expectedRevision: 3, active: false },
    { fileId: image.id, expectedRevision: 0, active: true },
  ]
  assert.equal(
    (await f.api('PUT', memberFiles, { changes: [edits[0], { ...edits[1], expectedRevision: 2 }] }))
      .status,
    409,
  )
  await checkBytes(read(alice), raw)
  assert.deepEqual((await f.json('PUT', memberFiles, { changes: edits })).grants, [
    { active: false, revision: 4 },
    { active: true, revision: 1 },
  ])
  assert.deepEqual((await f.json('PUT', memberFiles, { changes: edits })).grants, [
    { active: false, revision: 4 },
    { active: true, revision: 1 },
  ])
  assert.deepEqual(
    (await f.json('GET', memberFiles)).files.map(({ name, active }) => [name, active]),
    [
      [photo.name, true],
      [csv.name, false],
    ],
  )
  assert.equal((await read(alice)).status, 404)
  for (let attempt = 0; attempt < 2; attempt++)
    assert.deepEqual(await f.json('DELETE', file), { withdrawn: true })
  assert.equal((await read(null)).status, 404)
  assert.equal((await read(bob)).status, 404)
  const withdrawn = (await f.json('GET', a + '/messages')).messages[0]
  assert.deepEqual(withdrawn.files, [])
  assert.equal(withdrawn.hasWithdrawnFile, true)
  assert.equal(
    (await f.json('GET', a + '/messages?asEmployee=' + alice)).messages[0].hasWithdrawnFile,
    false,
  )
  assert.equal(
    (await f.json('GET', a + '/messages?asEmployee=' + bob)).messages[0].hasWithdrawnFile,
    true,
  )
  assert.equal(
    (await f.api('POST', a + '/messages', { ...post, requestId: randomUUID() })).status,
    404,
  )
  assert.deepEqual(await f.json('POST', a + '/messages', post), sent)
  assert.deepEqual(await readFile(join(f.dir, 'sealed', reserved.id, 'content')), raw)
})
