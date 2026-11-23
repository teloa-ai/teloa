import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import {
  chatCapability,
  workingFileCapability,
} from '../../packages/teloa/protocol/lib/node/index.js'

const register = '/api/materials/tracked-files'
const confirmation = (p) => ({
  requestId: randomUUID(),
  environmentId: p.environmentId,
  path: p.path,
  version: p.version,
  digest: p.digest,
})

test(
  'tracking a reviewed local Markdown follows its bound file; teams and existing task references retain their selected editions',
  { timeout: 100000 },
  async (t) => {
    const { api, json, ctx, endpoint, personal, container, turns } = await pairedEnvironments(t)
    const file = join(personal.project, 'guide.md'),
      input = { path: file, environmentId: personal.id }
    await writeFile(file, '# Personal handbook\ninitial for task')
    await writeFile(join(container.project, 'guide.md'), 'other machine')
    const peek = () => json('POST', register + '/preview', input)
    assert.equal((await api('POST', register + '/preview', input, '')).status, 401)
    const prior = await peek()
    assert.equal((await json('GET', '/api/materials?q=guide.md')).items.length, 0)
    await writeFile(file, '# Review before registering\n')
    assert.equal((await api('POST', register, confirmation(prior))).status, 409)
    const preview = await peek(),
      accept = confirmation(preview)
    const [v1, retry] = await Promise.all([
      json('POST', register, accept),
      json('POST', register, accept),
    ])
    assert.deepEqual(v1, retry)
    assert.equal(
      (await api('POST', register, { ...accept, path: join(container.project, 'guide.md') }))
        .status,
      409,
    )
    assert.equal((await api('POST', register, { ...accept, requestId: randomUUID() })).status, 409)
    const doc = '/api/materials/' + v1.documentId,
      src = doc + '/file-source'
    assert.equal((await json('GET', doc + '/versions/1')).body, preview.body)
    const a = await recordTeam(json, '自动跟随'),
      b = await recordTeam(json, '固定手册')
    const { peer } = await activateTeamEmployee(json, a, endpoint)
    t.after(() => peer.stop())
    const employee = a.employees[0].id,
      teamDoc = (id) => '/api/teams/' + id + '/materials/' + v1.documentId
    await json('PUT', teamDoc(a.id) + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: true },
    })
    await json('PUT', teamDoc(b.id) + '/use', {
      expectedRevision: 0,
      use: { mode: 'fixed', version: 1, searchable: true },
    })
    await json('PUT', teamDoc(a.id) + '/employees/' + employee, {
      expectedRevision: 0,
      access: 'read',
    })
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '文件资料版本', goal: '使用固定资料', employeeIds: [employee] },
    })
    const task = await json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee,
      title: '研读',
      goal: '核对',
      criteria: '附结论',
    })
    const taskPath = '/api/teams/' + a.id + '/assignments/' + task.taskId + '/materials'
    await json('PUT', taskPath, { ...v1, active: true, expectedRevision: 0 })
    const changed = '# 新版手册\n研发资料 ' + '界'.repeat(55000)
    await writeFile(file, changed)
    // Advance only the due time; the platform's production scanner and two live Node connections do the work.
    await ctx.database.pool.query(
      'UPDATE material_file_sources SET next_check=clock_timestamp() WHERE document_id=$1',
      [v1.documentId],
    )
    await until(
      () => json('GET', doc + '/versions'),
      (v) => v.head === 2,
      'scheduled source update',
    )
    assert.equal((await json('GET', teamDoc(a.id) + '/current')).body, changed)
    assert.equal((await json('GET', teamDoc(b.id) + '/current')).body, preview.body)
    assert.equal(
      (await json('GET', taskPath)).items.find((r) => r.documentId === v1.documentId).digest,
      v1.digest,
    )
    assert.equal((await json('GET', doc + '/versions/2')).author.kind, 'source')
    await Promise.all([json('POST', src + '/refresh', {}), json('POST', src + '/refresh', {})])
    assert.equal((await json('GET', doc + '/versions')).versions.length, 2)
    const edit = {
      requestId: randomUUID(),
      expectedVersion: 2,
      title: 'guide.md',
      format: 'markdown',
      body: '平台维护',
    }
    assert.equal((await api('POST', doc + '/versions', edit)).status, 409)
    assert.equal((await api('POST', src + '/stop', { expectedVersion: 1 })).status, 409)
    await rename(file, file + '.saved')
    assert.equal((await json('POST', src + '/refresh', {})).status, 'unavailable')
    const unrelated = join(personal.project, 'other.md')
    await writeFile(unrelated, 'unreviewed target')
    await symlink(unrelated, file)
    assert.equal((await json('POST', src + '/refresh', {})).status, 'changed')
    assert.equal((await json('GET', doc + '/versions')).head, 2)
    await personal.stop()
    assert.equal((await json('GET', src)).status, 'offline')
    assert.equal((await json('GET', doc + '/versions/2')).body, changed)
    assert.deepEqual(await json('POST', register, accept), v1)
    assert.deepEqual(await json('POST', src + '/stop', { expectedVersion: 2 }), { active: false })
    const local = await json('POST', doc + '/versions', { ...edit, requestId: randomUUID() })
    assert.equal(local.version, 3)
    assert.equal((await json('POST', src + '/refresh', {})).status, 'stopped')
    assert.equal(turns.length, 0)
  },
)

test(
  'only owner-selected UTF-8 Markdown on a personal paired environment can enter tracking',
  { timeout: 55000 },
  async (t) => {
    const { api, json, personal, endpoint } = await pairedEnvironments(t)
    const team = await recordTeam(json, '独立目录')
    const { peer, pairing } = await activateTeamEmployee(json, team, endpoint)
    t.after(() => peer.stop())
    const path = join(personal.project, 'private.md'),
      preview = (env, file) =>
        api('POST', register + '/preview', { environmentId: env, path: file })
    await writeFile(path, 'one')
    assert.equal((await preview(pairing.binding.environmentId, path)).status, 404)
    assert.equal((await preview(personal.id, path + '.txt')).status, 422)
    await writeFile(path, Buffer.from([255]))
    assert.equal((await preview(personal.id, path)).status, 422)
    await writeFile(path, Buffer.alloc(512001, 65))
    assert.equal((await preview(personal.id, path)).status, 413)
    await writeFile(path, '# only my file')
    const changed = await json('POST', register + '/preview', { environmentId: personal.id, path })
    const registered = await json('POST', register, confirmation(changed))
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    assert.equal(
      (await json('GET', '/api/materials/' + registered.documentId + '/file-source')).status,
      'unavailable',
    )
    assert.equal(
      (await json('GET', '/api/materials/' + registered.documentId + '/versions/1')).body,
      '# only my file',
    )
  },
)

test(
  'an older Node can keep ordinary previews without receiving a continuous read it cannot bind to an exact path',
  { timeout: 35000 },
  async (t) => {
    const { api, endpoint, pairing, journal, closePeers } = await protocolFixture(t)
    const peer = await openPeer(endpoint, pairing, journal.key, {
      capabilities: [chatCapability, workingFileCapability],
    })
    closePeers(() => peer.stop())
    const res = await api('POST', register, {
      requestId: randomUUID(),
      path: '/source.md',
      environmentId: pairing.binding.environmentId,
      version: 'a'.repeat(64),
      digest: 'b'.repeat(64),
    })
    assert.equal(res.status, 409)
    assert.equal((await res.json()).error, 'working_file_capability_required')
  },
)
