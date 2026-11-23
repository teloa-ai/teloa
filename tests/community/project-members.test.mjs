import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'

test(
  'project membership determines participating teams and its leader returns to the owner on removal or suspension',
  { timeout: 120000 },
  async (t) => {
    const { json, api, endpoint, closePeers } = await protocolFixture(t, { pairAssistant: false })
    const one = await recordTeam(json, '审阅甲组'),
      two = await recordTeam(json, '审阅乙组')
    const a = one.employees[0],
      b = two.employees[0],
      peers = []
    closePeers(async () => {
      for (const p of peers) await p.stop()
    })
    for (const team of [one, two])
      peers.push((await activateTeamEmployee(json, team, endpoint)).peer)
    const payload = {
      requestId: randomUUID(),
      fields: { title: '跨团队项目', goal: '合成交付', employeeIds: [a.id] },
    }
    assert.equal((await api('POST', '/api/projects', payload, '')).status, 401)
    const [p, again] = await Promise.all([
      json('POST', '/api/projects', payload),
      json('POST', '/api/projects', payload),
    ])
    assert.deepEqual(again, p)
    assert.equal(
      (
        await api('POST', '/api/projects', {
          ...payload,
          fields: { ...payload.fields, goal: '另一目标' },
        })
      ).status,
      409,
    )
    const root = '/api/projects/' + p.id,
      detail = () => json('GET', root)
    const updates = () => json('GET', '/workbench/attention')
    let project = await detail()
    assert.equal(project.leaderId, a.id)
    const set = async (fields, revision = project.revision) => {
      const old = {
        title: project.title,
        goal: project.goal,
        employeeIds: project.members.map((m) => m.id),
        leaderId: project.leaderId,
      }
      const res = await json('POST', root + '/changes', {
        requestId: randomUUID(),
        expectedRevision: revision,
        change: { kind: 'settings', fields: { ...old, ...fields } },
      })
      project = await detail()
      assert.equal(project.revision, res.revision)
      return res
    }
    await set({ employeeIds: [a.id, b.id] })
    assert.deepEqual(
      new Set((await json('GET', '/api/projects?team=' + two.id)).items[0].teams.map((t) => t.id)),
      new Set([one.id, two.id]),
    )
    const stale = {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'settings', fields: payload.fields },
    }
    assert.equal((await api('POST', root + '/changes', stale)).status, 409)
    await set({ employeeIds: [b.id], leaderId: null })
    assert.equal(project.leaderId, null)
    assert.equal(project.needsLeader, true)
    let notice = (await updates()).items.find((n) => n.sourceId === p.id)
    assert.equal(notice.sourceKind, 'project-leader')
    assert.equal((await json('GET', '/api/projects?team=' + one.id)).items.length, 0)
    await set({ leaderId: b.id })
    assert.equal((await updates()).pending, 0)
    const status = '/api/teams/' + two.id + '/resources/' + b.resourceId + '/enabled'
    await json('PUT', status, { enabled: false })
    project = await detail()
    assert.equal(project.leaderId, null)
    assert.equal(project.needsLeader, true)
    assert.equal((await updates()).items[0].id, notice.id)
    await json('PUT', status, { enabled: false })
    assert.equal((await updates()).pending, 1)
    assert.equal(
      (
        await api('POST', root + '/changes', {
          requestId: randomUUID(),
          expectedRevision: project.revision,
          change: {
            kind: 'settings',
            fields: { ...payload.fields, employeeIds: [b.id], leaderId: b.id },
          },
        })
      ).status,
      422,
    )
    await json('PUT', status, { enabled: true })
    assert.equal((await detail()).leaderId, null)
    await set({ leaderId: b.id })
    assert.equal((await updates()).pending, 0)
    async function state(action) {
      await json('POST', root + '/changes', {
        requestId: randomUUID(),
        expectedRevision: project.revision,
        change: { kind: 'state', action, reason: '用户确认' },
      })
      project = await detail()
    }
    await state('start')
    await state('archive')
    assert.equal((await json('GET', '/api/projects')).items.length, 0)
    assert.equal((await json('GET', '/api/projects?archived=yes')).items[0].id, p.id)
    await state('restore')
    assert.equal(project.state, 'running')
    const newProject = await json('POST', '/api/projects', {
      ...payload,
      requestId: randomUUID(),
      fields: { ...payload.fields, employeeIds: [] },
    })
    assert.notEqual(p.id, newProject.id)
    assert.equal((await json('GET', '/api/projects/' + newProject.id)).leaderId, null)
  },
)
