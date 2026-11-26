import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { parseFileInfo } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

test(
  'an employee side question uses the original team Node and employee model; the chosen passage returns only to the employee dialogue',
  { timeout: 100000 },
  async (t) => {
    const { ctx, json, api, dir, endpoint, closePeers, pairing } = await protocolFixture(t)
    const team = await recordTeam(json, 'Private question team'),
      journal = new NodeJournal(join(dir, 'team.sqlite')),
      original = await activateTeamEmployee(json, team, endpoint, journal.key, {
        provider: 'openai-compatible',
        model: 'employee-test',
        url: 'http://127.0.0.1:9/v1',
        secret: { mode: 'none' },
      })
    const employee = original.employee.id,
      environment = original.pairing.binding.environmentId
    const controls = async (action) =>
      json('POST', '/api/background-control', {
        requestId: randomUUID(),
        expectedVersion: (await json('GET', '/api/background-control')).version,
        action,
      })
    let node, connection, worker
    const abort = new AbortController()
    closePeers(async () => {
      abort.abort()
      await connection?.catch(() => {})
      await node?.stop()
      await original.peer.stop()
      await worker?.close()
      journal.close()
    })
    await controls('pause')
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: 'Synthetic file', goal: 'Read owner note', employeeIds: [employee] },
    })
    const task = await json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee,
      title: 'Read owner note',
      goal: 'Review one note',
      criteria: 'Report the shared passage',
    })
    const taskPath = '/api/teams/' + team.id + '/assignments/' + task.taskId,
      details = await json('GET', taskPath),
      dialogue = await json(
        'POST',
        '/api/teams/' + team.id + '/employees/' + employee + '/dialogues',
        {
          requestId: randomUUID(),
          projectId: project.id,
          mode: 'recent',
        },
      ),
      parent = '/conversations/' + dialogue.id
    const teamInputs = [],
      privateInputs = [],
      basis = { briefId: details.brief.id }
    const driver = async (turn) => {
      if (!turn.text.includes('\nWork context: ')) return 'Employee read the main chat.'
      teamInputs.push(turn.text)
      return JSON.stringify({
        action: 'submit',
        report: { title: 'Synthetic note', body: 'Received', basis, evidence: [], gaps: [] },
      })
    }
    driver.answerQuestion = async (turn) => {
      const input = JSON.parse(turn.text)
      assert.equal(turn.model.name, 'employee-test')
      assert.equal(turn.workspace, undefined)
      assert.equal(turn.materials, undefined)
      privateInputs.push(input)
      return 'Shared by owner. Private employee question.'
    }
    await original.peer.stop()
    const folder = await realpath(dir),
      file = join(folder, 'notes.txt'),
      quote = 'selected lines'
    await writeFile(file, quote + ' and content outside the selection')
    node = new TeloaNode(journal, original.pairing, driver, undefined, {
      directory: folder,
      kind: 'container',
      name: 'Employee node',
    })
    const ready = Promise.withResolvers()
    connection = node.connect(endpoint, ready.resolve, abort.signal)
    void connection.catch(() => {})
    await Promise.race([ready.promise, connection])
    const list = parent + '/side-chats'
    const fileView = await api(
      'GET',
      '/api/environments/' + environment + '/file?' + new URLSearchParams({ path: file }),
    )
    assert.equal(fileView.status, 200)
    const { version } = parseFileInfo(fileView.headers.get('x-teloa-file-info'))
    await fileView.arrayBuffer()
    const source = { kind: 'file', version, path: file, offset: 0, environmentId: environment }
    assert.equal(
      (
        await api('POST', list, {
          requestId: randomUUID(),
          source: { ...source, environmentId: pairing.binding.environmentId },
          quote,
        })
      ).status,
      409,
    )
    const chat = await json('POST', list, { requestId: randomUUID(), source, quote }),
      thread = list + '/' + chat.id,
      askText = 'Question for employee model'
    const run = await json('POST', thread + '/questions', {
      requestId: randomUUID(),
      text: askText,
    })
    assert.equal(run.nodeId, original.pairing.binding.nodeId)
    assert.ok(run.modelAccountId)
    const answer = await until(
      () => json('GET', thread),
      (r) => r.latest?.state === 'completed' || r.latest?.state === 'failed',
      'employee question finishes',
    )
    assert.equal(answer.latest.state, 'completed', answer.latest.reason)
    assert.deepEqual(privateInputs, [{ excerpt: quote, history: [], question: askText }])
    assert.ok(
      !(await json('GET', parent + '/messages')).messages.some((v) => v.body.includes(askText)),
    )
    await json('POST', thread + '/return', {
      requestId: randomUUID(),
      messageId: answer.messages[1].id,
      text: 'Shared by owner.',
    })
    const main = await json('GET', parent + '/messages')
    assert.deepEqual(
      main.messages.map((m) => m.body),
      ['Shared by owner.'],
    )
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    await controls('resume')
    await until(
      async () => {
        const r = await api('GET', taskPath + '/delivery/versions/1')
        return r.ok
      },
      Boolean,
      'the existing project task completes independently of the employee conversation',
    )
    assert.equal(teamInputs.length, 1)
    assert.doesNotMatch(
      teamInputs[0],
      /Shared by owner|Private employee question|Question for employee model|content outside the selection/,
    )
  },
)
