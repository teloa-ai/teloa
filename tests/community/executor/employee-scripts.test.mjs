import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import {
  NodeJournal,
  TeloaNode,
  listenForPlatform,
} from '../../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../../packages/teloa/node-dsh-adapter/lib/index.js'
import { registerTeamSkillHost } from '../../../packages/teloa/platform/lib/domains/nodes/index.js'
import { sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import { teamTurnWorker } from '../background/team-turn-worker.mjs'
import { activateTeamEmployee } from '../business-fixture.mjs'
import { until } from '../compose-project.mjs'
import { answer } from '../model-response.mjs'
import { protocolFixture } from '../protocol-fixture.mjs'
import { sampleProgramArchive } from '../skill-program-sample.mjs'
import { adoptSkillProgram } from '../skill-program-team.mjs'
import { startSkillHost } from './receipt-process.mjs'

for (const dialer of ['platform', 'node'])
  test(
    'an assigned employee uses a pinned standalone skill through DSH with ' +
      dialer +
      ' connecting',
    { timeout: 120000 },
    employeeTaskWith(dialer),
  )

function employeeTaskWith(dialer) {
  return async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const archive = sampleProgramArchive(),
      digest = sha256(archive)
    const adopted = await adoptSkillProgram(f, '样品盘点', digest)
    const journal = new NodeJournal(':memory:')
    const directory = await mkdtemp('/tmp/teloa-employee-skill-')
    let employee,
      node,
      listener,
      connection,
      stopHost,
      worker,
      basis,
      selected,
      run,
      stage = 0,
      phase = 'initial',
      lost = false
    const errors = []
    const list = { tool: 'teloa_skill_programs', args: {} }
    const grant = (script, granted, previousRevision, installationRevision = 1) =>
      f.json('POST', adopted.path + '/employees/' + employee.id + '/grants', {
        requestId: randomUUID(),
        versionId: adopted.initial.versionId,
        digest,
        script,
        installationRevision,
        granted,
        previousRevision,
      })
    const server = createServer(async (req, res) => {
      try {
        const parts = []
        for await (const part of req) parts.push(part)
        const body = JSON.parse(Buffer.concat(parts))
        const offered = body.tools?.map((tool) => tool.function.name) ?? []
        const history = body.messages.filter((m) => m.role === 'tool')
        const last = history.at(-1)?.content
        assert.ok(!offered.some((name) => ['bash', 'pwsh', 'read', 'write'].includes(name)))
        const manual = phase === 'receipt-only' || phase === 'awaiting-grant'
        const report = JSON.stringify({
          action: 'submit',
          report: {
            title: '盘点单',
            body: manual ? '人工复核' : '两项合计 ' + (phase === 'renewed' ? 11 : 8),
            basis,
            evidence: [],
            gaps: [],
          },
        })
        if (manual) {
          assert.ok(!offered.includes(list.tool) && !offered.includes('teloa_skill_run'))
          return answer(res, body.model, report)
        }
        assert.ok(
          offered.includes(list.tool) && offered.includes('teloa_skill_run'),
          JSON.stringify(offered),
        )
        if (phase === 'renewed') {
          switch (history.length) {
            case 0:
              return answer(res, body.model, run)
            case 1:
              assert.match(last, /Employee skill unavailable/)
              return answer(res, body.model, list)
            case 2: {
              const { items, next } = JSON.parse(last)
              assert.deepEqual(
                items.map((item) => item.script),
                ['total'],
              )
              assert.equal(next, null)
              assert.equal(items[0].resourceId, selected.resourceId)
              assert.deepEqual(items[0].grants, { installationRevision: 3, employeeRevision: 4 })
              return answer(res, body.model, {
                ...run,
                args: { ...run.args, grants: items[0].grants, input: { first: 6, second: 5 } },
              })
            }
            case 3:
              assert.deepEqual(JSON.parse(last), {
                key: 'box-count',
                state: 'confirmed',
                result: JSON.stringify({ total: 11 }),
              })
              return answer(res, body.model, report)
            default:
              throw Error('Unexpected renewal step')
          }
        }
        assert.equal(history.length, stage)
        let next
        switch (stage++) {
          case 0:
            next = list
            break
          case 1: {
            const page = JSON.parse(last)
            assert.deepEqual(
              page.items.map((v) => v.script),
              ['total'],
            )
            assert.equal(page.next, null)
            const { title, version, ...entry } = page.items[0]
            assert.equal(title, '文件核对')
            assert.equal(version, adopted.initial.version)
            assert.equal(entry.resourceId, adopted.resource)
            assert.deepEqual(entry.grants, { employeeRevision: 1, installationRevision: 1 })
            selected = entry
            run = {
              tool: 'teloa_skill_run',
              args: { ...entry, key: 'box-count', input: { first: 3, second: 5 } },
            }
            next = run
            break
          }
          case 2:
            assert.deepEqual(JSON.parse(last), { state: 'unconfirmed', key: 'box-count' })
            assert.equal(lost, true)
            // A read-only executor cannot launch a second container. It can still prove the result.
            await stopHost()
            stopHost = await startSkillHost(state, directory, pin)
            next = run
            break
          case 3:
            assert.deepEqual(JSON.parse(JSON.parse(last).result), { total: 8 })
            assert.equal(JSON.parse(last).state, 'confirmed')
            next = { ...run, args: { ...run.args, input: { first: 4, second: 5 } } }
            break
          case 4:
            assert.match(last, /Employee skill unavailable/)
            next = { ...run, args: { ...run.args, script: 'stock', key: 'uses-application' } }
            break
          case 5:
            assert.match(last, /Employee skill unavailable/)
            await grant('total', false, 1)
            next = list
            break
          case 6:
            assert.deepEqual(JSON.parse(last), { items: [], next: null })
            next = run
            break
          case 7:
            assert.match(last, /Employee skill unavailable/)
            await grant('total', true, 2)
            next = run
            break
          case 8:
            assert.match(last, /Employee skill unavailable/)
            next = list
            break
          case 9: {
            const page = JSON.parse(last)
            assert.deepEqual(
              page.items.map((v) => v.script),
              ['total'],
            )
            assert.equal(page.items[0].resourceId, selected.resourceId)
            assert.deepEqual(page.items[0].grants, {
              employeeRevision: 3,
              installationRevision: 1,
            })
            next = report
            break
          }
          default:
            throw Error('Unexpected model step')
        }
        answer(res, body.model, next)
      } catch (error) {
        errors.push(error)
        res.writeHead(400).end()
      }
    }).listen(0, '127.0.0.1')
    f.closePeers(async () => {
      try {
        await listener?.close()
        await node?.stop()
        await connection
        await worker?.close()
        await stopHost?.()
      } finally {
        journal.close()
        server.closeAllConnections()
        await new Promise((done) => server.close(done))
        await rm(directory, { recursive: true, force: true })
      }
    })
    await once(server, 'listening')
    const enabled = await activateTeamEmployee(
      f.json,
      { id: adopted.team, employees: adopted.employees },
      f.endpoint,
      journal.key,
      {
        provider: 'openai-compatible',
        model: 'synthetic-count',
        url: 'http://127.0.0.1:' + server.address().port + '/v1',
        secret: { mode: 'none' },
      },
    )
    employee = enabled.employee
    await enabled.peer.stop()
    const state = join(f.dir, 'trusted-host')
    const identity = await promisify(execFile)(
      process.execPath,
      ['packages/teloa/tool-executor/lib/server.js', 'identity', '--state', state],
      { env: {} },
    )
    const pin = await registerTeamSkillHost(f.ctx.database, adopted.team, {
      nodeId: enabled.pairing.binding.nodeId,
      executorKey: JSON.parse(identity.stdout).executorKey,
      previousRevision: 0,
    })
    stopHost = await startSkillHost(state, directory, pin, { scripts: true })
    const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
    const uploaded = await fetch(f.base + adopted.artifact, {
      method: 'PUT',
      body: archive,
      headers: {
        'content-type': 'application/octet-stream',
        cookie: login.headers.get('set-cookie').split(';')[0],
      },
    })
    assert.equal(uploaded.status, 200)
    await uploaded.body.cancel()
    await f.json('POST', adopted.path + '/permissions', {
      requestId: randomUUID(),
      previousRevision: 0,
      granted: true,
      versionId: adopted.initial.versionId,
      digest,
    })
    await grant('total', true, 0)
    await grant('stock', true, 0)
    const dsh = createDshDriver({
      home: f.dir,
      workspace: f.dir,
      modelKey: () => {
        throw Error('No host key')
      },
    })
    node = new TeloaNode(
      journal,
      enabled.pairing,
      dsh,
      undefined,
      undefined,
      undefined,
      undefined,
      directory,
    )
    const record = node.skillAuthority.recordReceipt.bind(node.skillAuthority)
    node.skillAuthority.recordReceipt = (permit, body, proof, signal) => {
      if (body.state === 'confirmed' && !lost) {
        lost = true
        throw Error('Synthetic lost acknowledgement')
      }
      return record(permit, body, proof, signal)
    }
    const ready = Promise.withResolvers()
    if (dialer === 'platform') {
      listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
        onReady: ready.resolve,
      })
      await f.json('PUT', '/api/nodes/' + pin.binding.nodeId + '/connection', {
        endpoint: listener.endpoint.href,
      })
    } else {
      connection = node.connect(f.endpoint, ready.resolve).catch(ready.reject)
    }
    await ready.promise
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '合成盘点', goal: '核对数量', employeeIds: [employee.id] },
    })
    const createTask = async (title) => {
      const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
        requestId: randomUUID(),
        expectedRevision: 0,
        employeeId: employee.id,
        title,
        goal: '核对合成数量',
        criteria: '提交报告',
      })
      const path = '/api/teams/' + adopted.team + '/assignments/' + task.taskId
      basis = { briefId: (await f.json('GET', path)).brief.id }
      return path
    }
    const first = await createTask('使用已授权的计算')
    worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    const review = async (path) =>
      until(
        async () => {
          if (errors.length) throw errors[0]
          return f.json('GET', path)
        },
        (task) => task.state === 'awaiting-review',
        'employee submitted a report',
        50000,
      )
    await review(first)
    assert.equal(stage, 10)
    const rows = (
      await f.ctx.database.pool.query('SELECT result_digest FROM team_skill_invocations')
    ).rows
    assert.deepEqual(rows, [{ result_digest: sha256(JSON.stringify({ total: 8 })) }])
    phase = 'receipt-only'
    await review(await createTask('执行器仅能查回执'))
    await stopHost()
    stopHost = await startSkillHost(state, directory, pin, { scripts: true })
    for (const [previousRevision, granted] of [
      [1, false],
      [2, true],
    ])
      await f.json('POST', adopted.path + '/permissions', {
        requestId: randomUUID(),
        previousRevision,
        granted,
        versionId: adopted.initial.versionId,
        digest,
      })
    phase = 'awaiting-grant'
    await review(await createTask('整版重新启用后仍等待员工授权'))
    await grant('total', true, 3, 3)
    phase = 'renewed'
    await review(await createTask('重新授权后核对数量'))
    const confirmed = await f.ctx.database.pool.query(
      'SELECT result_digest FROM team_skill_invocations',
    )
    assert.deepEqual(
      confirmed.rows.map((row) => row.result_digest).sort(),
      [sha256(JSON.stringify({ total: 8 })), sha256(JSON.stringify({ total: 11 }))].sort(),
    )
    assert.deepEqual(errors, [])
  }
}
