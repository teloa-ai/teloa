import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import {
  NodeJournal,
  TeloaNode,
  listenForPlatform,
} from '../../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../../packages/teloa/node-dsh-adapter/lib/index.js'
import { registerTeamSkillHost } from '../../../packages/teloa/platform/lib/domains/nodes/index.js'
import { publicIdentity, sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import { listenForSkillReceipts } from '../../../packages/teloa/tool-executor/lib/receipt-listener.js'
import { listenForSkillRuns } from '../../../packages/teloa/tool-executor/lib/run-listener.js'
import { SkillReceiptStore } from '../../../packages/teloa/tool-executor/lib/skill-receipts.js'
import { DockerEngine } from '../../../packages/teloa/tool-executor/lib/docker.js'
import { source } from '../application-program-fixture.mjs'
import { activateTeamEmployee, recordTeam } from '../business-fixture.mjs'
import { teamTurnWorker } from '../background/team-turn-worker.mjs'
import { until } from '../compose-project.mjs'
import { answer } from '../model-response.mjs'
import { protocolFixture } from '../protocol-fixture.mjs'
import { containerRuntime, sampleMcp, stageApplicationPackages } from './cli-fixture.mjs'

for (const dialer of ['platform', 'node'])
  test(
    'DSH uses the employee’s granted local stock tools and reconciles each call with ' +
      dialer +
      ' dialing',
    { timeout: 150_000 },
    async (t) => {
      const f = await protocolFixture(t, { pairAssistant: false }),
        sample = sampleMcp({ largeSchema: true }),
        journal = new NodeJournal(':memory:')
      const directory = await mkdtemp('/tmp/teloa-stock-dsh-'),
        state = join(f.dir, 'executor')
      const person = {
        kind: 'employee-template',
        source: sample.resource.source,
        key: 'stock-reader',
        version: '1.0.0',
        title: '样品保管员',
        description: '清点合成样品',
        dependencies: [],
        definition: { duties: '清点合成样品', scope: '样品保管', needsModel: true },
      }
      const team = await recordTeam(f.json, '样品管理', source([sample.resource, person])),
        app = team.resources.find((r) => r.resource.key === sample.resource.key)
      const root = '/api/teams/' + team.id,
        path = root + '/applications/' + app.id
      let basis,
        node,
        listener,
        dialed,
        reader,
        writer,
        worker,
        grant,
        grantPath,
        step = 0,
        allowed = false,
        lost = false,
        original,
        processId
      const errors = [],
        delivered = [],
        containers = []
      const list = { tool: 'teloa_local_mcp_operations', args: {} }
      const model = createServer(async (req, res) => {
        try {
          const parts = []
          for await (const part of req) parts.push(part)
          const body = JSON.parse(Buffer.concat(parts)),
            names = body.tools?.map((row) => row.function.name) ?? []
          for (const n of [list.tool, 'teloa_local_mcp_read'])
            assert.equal(names.includes(n), allowed, names.join(' '))
          assert.ok(!names.includes('bash') && !names.includes('teloa_cli_call'))
          const report = JSON.stringify({
            action: 'submit',
            report: {
              title: '样品记录',
              body: '已核对当前授权和样品数',
              basis,
              evidence: [],
              gaps: [],
            },
          })
          if (!allowed) return answer(res, body.model, report)
          const value = body.messages.filter((m) => m.role === 'tool').at(-1)?.content
          const result = (v) =>
            JSON.parse(JSON.parse(v).result).content.map((item) => JSON.parse(item.text))[0]
          let next
          switch (step++) {
            case 0:
              next = list
              break
            case 1: {
              const page = JSON.parse(value)
              assert.deepEqual(
                page.items.map((i) => i.operation),
                ['count'],
              )
              const item = page.items[0]
              assert.equal(item.grantId, grant.id)
              assert.equal(item.versionId, app.versionId)
              assert.equal(
                item.inputSchema.properties.label.description,
                'Sample shelf label. '.repeat(400),
              )
              original = {
                tool: 'teloa_local_mcp_read',
                args: {
                  grantId: item.grantId,
                  toolDigest: item.toolDigest,
                  key: 'stock-a',
                  input: { label: 'rack A' },
                },
              }
              next = original
              break
            }
            case 2:
              assert.deepEqual(JSON.parse(value), { state: 'unconfirmed', key: 'stock-a' })
              next = original
              break
            case 3: {
              const r = result(value)
              assert.equal(r.reads, 1)
              assert.equal(r.count, 7)
              processId = r.processId
              next = { ...original, args: { ...original.args, key: 'stock-b' } }
              break
            }
            case 4: {
              const r = result(value)
              assert.equal(r.reads, 2)
              assert.equal(r.processId, processId)
              next = { ...original, args: { ...original.args, input: { label: 'changed' } } }
              break
            }
            case 5:
              assert.match(value, /Employee local MCP unavailable/)
              await f.json('DELETE', grantPath + '/' + grant.id)
              next = list
              break
            case 6:
              assert.deepEqual(JSON.parse(value), { items: [], next: null })
              next = original
              break
            case 7:
              assert.match(value, /Employee local MCP unavailable/)
              next = report
              break
            default:
              throw Error('unexpected sample step')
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
          await dialed
          await worker?.close()
          await writer?.close()
          await reader?.close()
        } finally {
          model.closeAllConnections()
          await new Promise((resolve) => model.close(resolve))
          journal.close()
          await rm(directory, { recursive: true, force: true })
        }
      })
      await once(model, 'listening')
      const { pairing, employee, peer } = await activateTeamEmployee(
        f.json,
        team,
        f.endpoint,
        journal.key,
        {
          provider: 'openai-compatible',
          model: 'synthetic-stock',
          url: 'http://127.0.0.1:' + model.address().port + '/v1',
          secret: { mode: 'none' },
        },
      )
      await peer.stop()
      grantPath = root + '/employees/' + employee.id + '/grants'
      const account = await f.json('POST', '/api/accounts', {
        teamId: team.id,
        kind: 'account',
        name: '样品观察账号',
        settings: { principal: 'observer', secret: { mode: 'none' } },
      })
      const ledger = new SkillReceiptStore(state)
      const pin = await registerTeamSkillHost(f.ctx.database, team.id, {
        nodeId: pairing.binding.nodeId,
        executorKey: publicIdentity(ledger.key),
        previousRevision: 0,
      })
      ledger.close()
      await stageApplicationPackages(state, sample.archives)
      const driver = containerRuntime(t)
      reader = await listenForSkillReceipts(state, directory, pin)
      writer = await listenForSkillRuns(state, directory, pin, {
        async open(...args) {
          const run = await driver.open(...args)
          containers.push(run.containerId)
          return {
            ...run,
            send: (msg) => {
              if (msg.method === 'tools/call') delivered.push(msg.params.name)
              return run.send(msg)
            },
          }
        },
      })
      const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
      const upload = await fetch(
        f.base + path + '/versions/' + app.versionId + '/locks/' + sha256(sample.lock),
        {
          method: 'PUT',
          headers: {
            'content-type': 'application/octet-stream',
            cookie: login.headers.get('set-cookie').split(';')[0],
          },
          body: sample.lock,
        },
      )
      assert.equal(upload.status, 200)
      await upload.body.cancel()
      await f.json('POST', path + '/permissions', {
        requestId: randomUUID(),
        previousRevision: 0,
        level: 'run',
        versionId: app.versionId,
        digest: app.digest,
        environmentId: pairing.binding.environmentId,
        nodeId: pairing.binding.nodeId,
      })
      node = new TeloaNode(
        journal,
        pairing,
        createDshDriver({
          home: f.dir,
          workspace: f.dir,
          modelKey: () => {
            throw Error('unexpected host key')
          },
        }),
        undefined,
        undefined,
        undefined,
        undefined,
        directory,
      )
      const record = node.skillAuthority.recordReceipt.bind(node.skillAuthority)
      node.skillAuthority.recordReceipt = async (p, body, proof, signal) => {
        if (body.state === 'confirmed' && !lost) {
          lost = true
          throw Error('sample receipt lost')
        }
        return record(p, body, proof, signal)
      }
      const ready = Promise.withResolvers()
      if (dialer === 'platform') {
        listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
          onReady: ready.resolve,
        })
        await f.json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
          endpoint: listener.endpoint.href,
        })
      } else dialed = node.connect(f.endpoint, ready.resolve).catch(ready.reject)
      await ready.promise
      const catalog = path + '/mcp-tools'
      const receipt = await f.json('POST', catalog + '/checks', { requestId: randomUUID() })
      const inventory = await until(
        () => f.json('GET', catalog),
        (v) => v.lastCheck?.id === receipt.id && v.lastCheck.state !== 'pending',
        'observed stock catalog',
      )
      assert.equal(
        inventory.lastCheck.state,
        'complete',
        `Stock catalog inspection with ${dialer} dialing: ${inventory.lastCheck.reason ?? inventory.lastCheck.state}`,
      )
      const project = await f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title: '合成样品盘点', goal: '清点库存', employeeIds: [employee.id] },
      })
      async function finish(title) {
        const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
          requestId: randomUUID(),
          expectedRevision: 0,
          employeeId: employee.id,
          title,
          goal: '清点合成样品',
          criteria: '记录所见数量',
        })
        const assignment = root + '/assignments/' + task.taskId
        basis = { briefId: (await f.json('GET', assignment)).brief.id }
        worker ??= await teamTurnWorker(f.ctx.database.pool.options.connectionString)
        await until(
          () => {
            if (errors.length) throw errors[0]
            return f.json('GET', assignment)
          },
          (v) => v.state === 'awaiting-review',
          title,
          50_000,
        )
      }
      await finish('授权前读取')
      for (const tool of ['count', 'reset']) {
        const observed = inventory.tools.find((t) => t.name === tool)
        const g = await f.json('POST', grantPath, {
          applicationId: app.id,
          accountId: account.id,
          tool,
          mcp: {
            nodeId: inventory.nodeId,
            digest: observed.digest,
            installation: inventory.localProgram.installation,
          },
        })
        if (tool === 'count') grant = g
      }
      allowed = true
      await finish('连续读取')
      allowed = false
      assert.equal(step, 8)
      assert.deepEqual(delivered, ['count', 'count'])
      await finish('撤权后读取')
      const { rows } = await f.ctx.database.pool.query(
        'SELECT claim,result_digest,confirmed_at FROM team_skill_invocations ORDER BY confirmed_at',
      )
      assert.equal(rows.length, 2)
      assert.ok(
        rows.every(
          (r) =>
            r.result_digest &&
            r.confirmed_at &&
            r.claim.grantId === grant.id &&
            r.claim.employeeId === employee.id &&
            r.claim.accountId === account.id,
        ),
      )
      assert.equal(rows[0].claim.sessionId, rows[1].claim.sessionId)
      const { rows: files } = await f.ctx.database.pool.query(
        "SELECT bytes FROM execution_files WHERE purpose->>'kind'='mcp-input-schema'",
      )
      assert.equal(files.length, 1)
      assert.ok(Number(files[0].bytes) > 4096)
      assert.equal(
        (await f.json('GET', path + '/permissions')).executionHost.lastVerifiedReceiptAt,
        rows[1].confirmed_at.toISOString(),
      )
      assert.equal(containers.length, 2)
      const engine = new DockerEngine(
        process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
      )
      await until(
        () =>
          engine.request(
            'GET',
            '/containers/' + containers[1] + '/json',
            undefined,
            AbortSignal.timeout(3000),
            true,
          ),
        (v) => v === undefined,
        'employee process removed',
      )
      assert.deepEqual(errors, [])
    },
  )
