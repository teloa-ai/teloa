import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

const project = (f, title, members = []) =>
  f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: {
      title,
      goal: '核对项目依据',
      employeeIds: members.map((m) => m.employee.id),
      leaderId: members[0]?.employee.id ?? null,
    },
  })
const notes = (id) => '/api/memories/project/' + id
const shares = (id) => '/api/projects/' + id + '/memory-shares'
const material = async (f, title) => {
  const { documentId, version, digest } = await f.json('POST', '/api/materials', {
    requestId: randomUUID(),
    source: { kind: 'authored' },
    format: 'text',
    title,
    body: title + '的原文。',
  })
  return { documentId, version, digest }
}
const grantProject = (f, id, editions) =>
  f.json('POST', '/api/projects/' + id + '/materials', {
    requestId: randomUUID(),
    expectedRevision: 0,
    change: { kind: 'add', editions },
  })

test(
  'each receiving employee needs a complete evidence set on the page and in a real paired Node input',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      author = await f.staff('资料提供组'),
      allowed = await f.staff('执行一组'),
      partial = await f.staff('执行二组')
    const origin = await project(f, '来源项目', [author]),
      target = await project(f, '接收项目', [allowed, partial])
    const one = await material(f, '选定版本甲'),
      two = await material(f, '选定版本乙'),
      alternative = await material(f, '独立依据丙')
    await grantProject(f, origin.id, [one, two, alternative])
    await grantProject(f, target.id, [one])
    const grant = '/api/teams/' + allowed.team.id + '/materials/' + two.documentId
    await f.json('PUT', grant + '/use', {
      expectedRevision: 0,
      use: { mode: 'fixed', version: 1, searchable: false },
    })
    await f.json('PUT', grant + '/employees/' + allowed.employee.id, {
      expectedRevision: 0,
      access: 'read',
    })
    const entry = await f.json('POST', notes(origin.id), {
      requestId: randomUUID(),
      title: '两份才能成立',
      body: '双依据合成结论',
      contributorId: author.employee.id,
      evidence: [[one, two], [alternative]].map((set) =>
        set.map((e) => ({ ...e, kind: 'material' })),
      ),
    })
    const personal = await f.json('POST', notes(origin.id), {
      requestId: randomUUID(),
      title: '本人提供',
      body: '共同接收的独立说明',
      evidence: [[{ kind: 'owner' }]],
    })
    for (const { id } of [entry, personal])
      await f.json('POST', notes(origin.id) + '/' + id + '/shares', {
        requestId: randomUUID(),
        targetProjectId: target.id,
        version: 1,
      })
    const page = async (person) =>
      (await f.json('GET', shares(target.id) + '?asEmployee=' + person.employee.id)).items
    const visible = await page(allowed),
      restricted = await page(partial)
    assert.equal(visible.length, 2)
    const note = visible.find((r) => r.entry.id === entry.id)
    assert.deepEqual(note.entry.evidence, [[one, two].map((e) => ({ ...e, kind: 'material' }))])
    assert.equal(note.relatedProject, null)
    assert.deepEqual(
      restricted.map((s) => s.entry.id),
      [personal.id],
    )
    assert.ok(!JSON.stringify(restricted).includes(entry.id))
    assert.equal(
      (await f.api('GET', shares(target.id) + '?asEmployee=' + author.employee.id)).status,
      404,
    )
    assert.equal(
      (await f.api('GET', shares(origin.id) + '?asEmployee=' + allowed.employee.id)).status,
      404,
    )
    const yes = await f.open(allowed, target.id),
      no = await f.open(partial, target.id)
    await f.send(yes.id, '上轮对话的独有记号')
    assert.match(f.seen.at(-1).text, /双依据合成结论/)
    await f.send(no.id, '第二位成员查询')
    assert.doesNotMatch(f.seen.at(-1).text, /双依据合成结论|两份才能成立/)
    assert.match(f.seen.at(-1).text, /共同接收的独立说明/)
    await f.json('PUT', grant + '/employees/' + allowed.employee.id, {
      expectedRevision: 1,
      access: 'none',
    })
    assert.deepEqual(
      (await page(allowed)).map((s) => s.entry.id),
      [personal.id],
    )
    assert.equal(
      (
        await f.api(
          'GET',
          shares(target.id) + '?asEmployee=' + allowed.employee.id + '&after=' + note.id,
        )
      ).status,
      404,
    )
    await f.send(yes.id, '再次核对')
    assert.doesNotMatch(f.seen.at(-1).text, /双依据合成结论|两份才能成立|上轮对话的独有记号/)
    assert.match(f.seen.at(-1).text, /共同接收的独立说明/)
    // The second set independently suffices and gives no read authority on the first set.
    await f.json('POST', '/api/projects/' + target.id + '/materials', {
      requestId: randomUUID(),
      expectedRevision: 1,
      change: { kind: 'add', editions: [alternative] },
    })
    const recovery = (await page(partial)).find((s) => s.entry.id === entry.id)
    assert.deepEqual(recovery.entry.evidence, [[{ ...alternative, kind: 'material' }]])
    const origGrants = await f.json('GET', '/api/projects/' + origin.id + '/materials')
    await f.json('POST', '/api/projects/' + origin.id + '/materials', {
      requestId: randomUUID(),
      expectedRevision: 1,
      change: {
        kind: 'remove',
        shareId: origGrants.items.find((s) => s.documentId === alternative.documentId).id,
      },
    })
    assert.deepEqual(
      (await page(partial)).map((s) => s.entry.id),
      [personal.id],
    )
  },
)

test(
  'fixed project memory changes only after target adoption and late retries cannot recreate withdrawn shares',
  { timeout: 60000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      a = await project(f, '来源'),
      b = await project(f, '接收'),
      c = await project(f, '无关')
    const root = notes(a.id),
      original = { title: '人工说明', body: '约定一版' },
      edited = { ...original, body: '约定二版' }
    const added = await f.json('POST', root, {
      requestId: randomUUID(),
      ...original,
      evidence: [[{ kind: 'owner' }]],
    })
    const path = root + '/' + added.id + '/shares',
      args = { requestId: randomUUID(), targetProjectId: b.id, version: 1 }
    assert.equal((await f.api('POST', path, { ...args, targetProjectId: a.id })).status, 422)
    assert.equal((await f.api('POST', path + '?asEmployee=' + randomUUID(), args)).status, 403)
    const [shared, repeated] = await Promise.all([
      f.json('POST', path, args),
      f.json('POST', path, { ...args, requestId: randomUUID() }),
    ])
    assert.deepEqual(shared, repeated)
    await f.json('POST', root + '/' + added.id + '/changes', {
      action: 'correct',
      requestId: randomUUID(),
      expectedVersion: 1,
      ...edited,
    })
    const load = async (id) => (await f.json('GET', shares(id))).items
    const [shown] = await load(b.id)
    assert.equal(shown.entry.body, original.body)
    assert.equal(shown.latestVersion, 2)
    assert.equal(shown.relatedProject.title, '来源')
    assert.equal((await load(a.id))[0].direction, 'outgoing')
    assert.deepEqual(await load(c.id), [])
    const change = (id) => shares(id) + '/' + shared.id + '/changes'
    const adoption = { requestId: randomUUID(), action: 'adopt', expectedVersion: 1, version: 2 }
    assert.equal((await f.api('POST', change(a.id), adoption)).status, 403)
    assert.equal((await f.api('POST', change(c.id), adoption)).status, 404)
    assert.equal((await f.json('POST', change(b.id), adoption)).version, 2)
    assert.equal((await load(b.id))[0].entry.body, edited.body)
    assert.equal(
      (
        await f.api('POST', change(a.id), {
          requestId: randomUUID(),
          action: 'withdraw',
          expectedVersion: 1,
        })
      ).status,
      409,
    )
    const withdraw = { requestId: randomUUID(), action: 'withdraw', expectedVersion: 2 }
    const end = await f.json('POST', change(a.id), withdraw)
    assert.deepEqual(await f.json('POST', path, args), shared)
    assert.deepEqual(await f.json('POST', change(a.id), withdraw), end)
    const [old] = await load(b.id)
    assert.equal(old.status, 'withdrawn')
    assert.equal(old.entry, null)
    assert.ok(!JSON.stringify(old).includes('约定二版'))
    const again = await f.json('POST', path, { ...args, requestId: randomUUID() })
    assert.notEqual(again.id, shared.id)
    await f.json('POST', root + '/' + added.id + '/changes', {
      requestId: randomUUID(),
      action: 'withdraw',
      expectedVersion: 2,
    })
    const unavailable = (await load(b.id)).find((s) => s.id === again.id)
    assert.equal(unavailable.status, 'unavailable')
    assert.equal(unavailable.entry, null)
  },
)
