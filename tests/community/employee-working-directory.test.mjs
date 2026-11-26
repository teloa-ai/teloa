import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

test(
  'an employee conversation uses the selected team folder and a separate project task uses its own team environment',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, api, dir, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const folder = join(await realpath(dir), 'team-project')
    await mkdir(folder)
    await writeFile(join(folder, 'marker.txt'), 'team-workspace-proof')
    await writeFile(join(dir, 'marker.txt'), 'team-default-proof')
    const journal = new NodeJournal(join(dir, 'team.sqlite'))
    const team = await recordTeam(json, 'Folder team')
    const activated = await activateTeamEmployee(json, team, endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'synthetic',
      url: 'http://127.0.0.1:1/v1',
      secret: { mode: 'none' },
    })
    const employee = activated.employee.id,
      binding = activated.pairing.binding,
      seen = []
    let worker, connected, node, basis
    const abort = new AbortController()
    closePeers(async () => {
      abort.abort()
      await connected?.catch(() => {})
      await node?.stop()
      await activated.peer.stop()
      await worker?.close()
      journal.close()
    })
    const policy = '/api/background-control'
    const action = async (action) =>
      json('POST', policy, {
        requestId: randomUUID(),
        expectedVersion: (await json('GET', policy)).version,
        action,
      })
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: 'Employee folder', goal: 'Read marker', employeeIds: [employee] },
    })
    const task = await json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee,
      title: 'Read marker',
      goal: 'Read and report back',
      criteria: 'Report file content',
    })
    const taskPath = '/api/teams/' + team.id + '/assignments/' + task.taskId
    const details = await json('GET', taskPath)
    basis = { briefId: details.brief.id }
    await action('pause')
    await activated.peer.stop()
    const ready = Promise.withResolvers()
    node = new TeloaNode(
      journal,
      activated.pairing,
      async (turn) => {
        const mark = await readFile(join(turn.workspace, 'marker.txt'), 'utf8')
        seen.push({ folder: turn.workspace, mark })
        if (!turn.text.includes('\nWork context: ')) return mark
        return JSON.stringify({
          action: 'submit',
          report: { title: 'Observed marker', body: mark, basis, gaps: [], evidence: [] },
        })
      },
      undefined,
      { directory: await realpath(dir), kind: 'container', name: 'Team Node' },
    )
    connected = node.connect(endpoint, ready.resolve, abort.signal)
    void connected.catch(() => {})
    await Promise.race([ready.promise, connected])
    const chat = await json(
      'POST',
      '/api/teams/' + team.id + '/employees/' + employee + '/dialogues',
      {
        requestId: randomUUID(),
        mode: 'recent',
        projectId: project.id,
      },
    )
    const route = '/conversations/' + chat.id + '/context'
    const initial = await until(
      () => json('GET', route),
      (v) => v.environments.some((e) => e.profile?.name === 'Team Node'),
      'team folder profile',
    )
    assert.equal(initial.fixed, true)
    const command = {
      requestId: randomUUID(),
      expectedRevision: initial.revision,
      change: { kind: 'directory', environmentId: binding.environmentId, path: folder },
    }
    await json('POST', route, command)
    assert.equal((await json('GET', route)).directory, folder)
    assert.equal(
      (
        await api('POST', route, {
          ...command,
          requestId: randomUUID(),
          expectedRevision: initial.revision + 1,
          change: { kind: 'team', teamId: null },
        })
      ).status,
      409,
    )
    const messages = '/conversations/' + chat.id + '/messages'
    const sent = await json('POST', messages, {
      requestId: randomUUID(),
      text: 'Read the selected folder marker.',
    })
    await until(
      () => json('GET', messages),
      (p) =>
        p.messages.some(
          (m) =>
            m.executionId === sent.executionId &&
            m.role === 'assistant' &&
            m.body === 'team-workspace-proof',
        ),
      'employee used the selected folder',
    )
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    await action('resume')
    const report = await until(
      async () => {
        const r = await api('GET', taskPath + '/delivery/versions/1')
        return r.ok ? await r.json() : null
      },
      Boolean,
      'employee delivered the actual marker',
    )
    assert.equal(report.report.body, 'team-default-proof')
    assert.deepEqual(seen, [
      { folder, mark: 'team-workspace-proof' },
      { folder: await realpath(dir), mark: 'team-default-proof' },
    ])
  },
)
