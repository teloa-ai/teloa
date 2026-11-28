import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'a listening employee receives the project dialogue, edits one authorized team copy and rechecks withdrawn access',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const makeDoc = (title) =>
      f.json('POST', '/api/materials', {
        requestId: randomUUID(),
        source: { kind: 'authored' },
        format: 'text',
        title,
        body: 'Edition one.',
      })
    const visible = await makeDoc('Team notes'),
      hidden = await makeDoc('Private notes')
    const body = 'Synthetic handover line.\n'.repeat(16000)
    const employee = await f.staff('Listening team', {
      listener: true,
      driver: async (turn) => {
        assert.equal(turn.model.name, employee.model)
        assert.match(turn.text, /Handover project/)
        const list = await turn.materials.call({ kind: 'list' })
        assert.deepEqual(
          list.items.map((row) => row.documentId),
          [visible.documentId],
        )
        await assert.rejects(
          turn.materials.call({ kind: 'read', ...hidden, offset: 0 }),
          /unavailable/i,
        )
        const read = await turn.materials.call({ kind: 'read', ...visible, offset: 0 })
        assert.equal(read.text, 'Edition one.')
        const tool = { id: 1, group: 1, name: 'teloa_material_revise', category: 'tools' }
        turn.onToolActivity({ ...tool, state: 'started' })
        const saved = await turn.materials.call({
          kind: 'revise',
          ...visible,
          format: 'text',
          title: 'Team notes',
          body,
        })
        assert.equal(saved.version, 2)
        // A paired Node can report a different document. Only the platform's saved edition is readable.
        turn.onToolActivity({
          ...tool,
          state: 'succeeded',
          savedMaterial: {
            documentId: hidden.documentId,
            version: saved.version,
            digest: saved.digest,
          },
        })
        const latest = {
          documentId: saved.documentId,
          version: saved.version,
          digest: saved.digest,
        }
        await assert.rejects(
          turn.materials.call({
            kind: 'revise',
            ...latest,
            format: 'text',
            title: 'Team notes',
            body: body + 'Late edit.',
          }),
          /unavailable/i,
        )
        await assert.rejects(
          turn.materials.call({ kind: 'read', ...latest, offset: 0 }),
          /unavailable/i,
        )
        return 'Filed one team edition.'
      },
    })
    assert.equal(f.ctx.nodes.supportsEmployeeDialogue(employee.node), true)
    const root = '/api/teams/' + employee.team.id + '/materials/' + visible.documentId
    await f.json('PUT', root + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: true },
    })
    const grant = root + '/employees/' + employee.employee.id
    await f.json('PUT', grant, { expectedRevision: 0, access: 'edit' })
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: {
        title: 'Handover project',
        goal: 'Check the notes',
        employeeIds: [employee.employee.id],
      },
    })
    const chat = await f.open(employee, project.id)
    const original = globalThis.fetch
    const deliveries = [],
      parts = [],
      callbacks = []
    let editionTicket, revokedTicket, expiredUrl
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      const { pathname, origin } = new URL(url)
      if (origin === f.base && pathname.startsWith('/node/employee-dialogues/')) {
        callbacks.push(pathname)
        throw Error('The listening host has no route back to the platform')
      }
      const part = /^\/node\/private-inputs\/([^/]+)\/request-parts\/(\d+)$/.exec(pathname)
      if (part) {
        parts.push([part[1], Number(part[2])])
        if (part[2] === '1' && !editionTicket) {
          editionTicket = part[1]
          expiredUrl = url
          const unsigned = await original(url)
          assert.equal(unsigned.status, 403)
          assert.equal(await unsigned.text(), '')
        } else if (part[2] === '1' && part[1] !== editionTicket) {
          // The platform has already accepted the signed request; withdraw before its last bytes arrive.
          revokedTicket = part[1]
          await f.json('PUT', grant, { expectedRevision: 1, access: 'none' })
        }
      }
      if (
        editionTicket &&
        init?.method === 'PUT' &&
        pathname === '/node/private-inputs/' + editionTicket
      ) {
        deliveries.push(sha256(Buffer.from(init.body)))
        if (deliveries.length === 1) throw new TypeError('One response delivery interrupted')
      }
      return original(url, init)
    })
    const { reply, r } = await f.send(chat.id, 'Update the team notes.')
    assert.equal(reply.body, 'Filed one team edition.')
    assert.equal(r.nodeId, employee.node)
    assert.deepEqual(callbacks, [])
    assert.ok(editionTicket && revokedTicket && editionTicket !== revokedTicket)
    for (const ticket of [editionTicket, revokedTicket])
      assert.deepEqual(
        parts.filter(([id]) => id === ticket).map(([, part]) => part),
        [0, 1],
      )
    assert.equal(deliveries.length, 2)
    assert.equal(deliveries[0], deliveries[1])
    assert.equal((await original(expiredUrl)).status, 404)
    const saved = await f.json('GET', root + '/current')
    assert.equal(saved.version, 2)
    assert.equal(saved.author.turnId, r.executionId)
    assert.equal(saved.author.id, employee.employee.id)
    assert.equal(saved.body, body)
    const edits = '/conversations/' + chat.id + '/material-edits?from=1&through=' + reply.cursor
    const entry =
      '/conversations/' +
      chat.id +
      '/messages/' +
      reply.id +
      '/material-edits/' +
      saved.documentId +
      '/versions/2'
    assert.deepEqual((await f.json('GET', edits)).items, [])
    assert.equal((await f.api('GET', entry)).status, 404)
    await f.json('PUT', grant, { expectedRevision: 2, access: 'read' })
    const [card] = (await f.json('GET', edits)).items
    assert.equal(card.executionId, r.executionId)
    assert.equal(card.toolPosition, null)
    const calls = (
      await f.json(
        'GET',
        '/conversations/' + chat.id + '/tool-activity?from=1&through=' + reply.cursor,
      )
    ).items
    assert.equal(
      calls.find((item) => item.executionId === r.executionId && item.call.id === 1).call.state,
      'succeeded',
    )
    assert.doesNotMatch(JSON.stringify(calls), new RegExp(hidden.documentId))
    assert.equal((await f.json('GET', entry)).body, body)
    assert.equal(
      (await f.json('GET', '/api/materials/' + visible.documentId + '/versions')).head,
      1,
    )
    assert.equal(f.privateRuns.length, 0)
    await employee.stop()
    await until(
      () => f.ctx.nodes.online(employee.node),
      (online) => !online,
      'listener offline',
    )
    assert.equal(
      (
        await f.api('POST', '/conversations/' + chat.id + '/messages', {
          requestId: randomUUID(),
          text: 'follow up',
        })
      ).status,
      503,
    )
    const projectUrl = '/api/projects/' + project.id
    for (const members of [[], [employee.employee.id]]) {
      const current = await f.json('GET', projectUrl)
      await f.json('POST', projectUrl + '/changes', {
        requestId: randomUUID(),
        expectedRevision: current.revision,
        change: {
          kind: 'settings',
          fields: { title: current.title, goal: current.goal, employeeIds: members },
        },
      })
      assert.deepEqual((await f.json('GET', edits)).items, [])
      assert.equal((await f.api('GET', entry)).status, 404)
    }
    assert.equal((await f.json('GET', root + '/current')).digest, saved.digest)
  },
)
