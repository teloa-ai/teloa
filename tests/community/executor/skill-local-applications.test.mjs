import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  NodeJournal,
  TeloaNode,
  listenForPlatform,
} from '../../../packages/teloa/node/lib/index.js'
import { registerTeamSkillHost } from '../../../packages/teloa/platform/lib/domains/nodes/index.js'
import {
  canonicalJson,
  publicIdentity,
  sha256,
  skillApplicationOperationId,
} from '../../../packages/teloa/protocol/lib/node/index.js'
import { SkillReceiptStore } from '../../../packages/teloa/tool-executor/lib/skill-receipts.js'
import { teamTurnWorker } from '../background/team-turn-worker.mjs'
import { activateTeamEmployee } from '../business-fixture.mjs'
import { until } from '../compose-project.mjs'
import { protocolFixture } from '../protocol-fixture.mjs'
import { sampleProgramArchive, sampleProgramManifest } from '../skill-program-sample.mjs'
import { adoptSkillProgram } from '../skill-program-team.mjs'
import { sampleCli, sampleMcp, stageApplicationPackages } from './cli-fixture.mjs'
import { startSkillHost } from './receipt-process.mjs'

for (const dialer of ['platform', 'node']) {
  test(
    'a script reads from its fixed CLI and stateful local MCP under its own grants with ' +
      dialer +
      ' dialing',
    { timeout: 150000 },
    async (t) => {
      const f = await protocolFixture(t, { pairAssistant: false })
      const cli = sampleCli({ environmentAccount: true })
      const mcp = sampleMcp()
      const credential = randomUUID()
      process.env.SAMPLE_STOCK_TOKEN = credential
      t.after(() => delete process.env.SAMPLE_STOCK_TOKEN)
      const cliRef = 'test-fixtures/' + cli.invoke.resource.key
      const mcpRef = 'test-fixtures/' + mcp.resource.key
      const archive = sampleProgramArchive({
        stockProgram: `export default async (input, tools) => {
          const cli = JSON.parse(await tools.callApplication(${JSON.stringify(cliRef)}, 'count', input))
          const read = async () => JSON.parse(JSON.parse(await tools.callApplication(
            ${JSON.stringify(mcpRef)}, 'count', { label: input.label }
          )).content[0].text)
          return { cli: JSON.parse(cli.output), first: await read(), second: await read() }
        }`,
        manifest: {
          ...sampleProgramManifest,
          scripts: [
            {
              ...sampleProgramManifest.scripts[1],
              applications: [
                { application: cliRef, operation: 'count' },
                { application: mcpRef, operation: 'count' },
              ],
            },
            {
              id: 'write',
              entry: 'scripts/stock.mjs',
              applications: [{ application: mcpRef, operation: 'reset' }],
            },
          ],
        },
      })
      const digest = sha256(archive)
      const resources = [cli.invoke.resource, mcp.resource].map(({ key, title, definition }) => ({
        key,
        title,
        definition,
      }))
      const adoption = await adoptSkillProgram(f, '本地样品组', digest, resources)
      const root = '/api/teams/' + adoption.team
      const team = await f.json('GET', root)
      const journal = new NodeJournal(':memory:')
      const directory = await mkdtemp('/tmp/teloa-local-script-')
      const state = join(f.dir, 'executor')
      const started = Promise.withResolvers(),
        complete = Promise.withResolvers()
      let command, node, listener, connection, host, worker
      f.closePeers(async () => {
        complete.resolve()
        try {
          await listener?.close()
          await node?.stop()
          await connection
          await worker?.close()
          await host?.()
        } finally {
          journal.close()
          await rm(directory, { recursive: true, force: true })
        }
      })
      const { employee, pairing, peer } = await activateTeamEmployee(
        f.json,
        { id: adoption.team, employees: adoption.employees },
        f.endpoint,
        journal.key,
        {
          provider: 'openai-compatible',
          model: 'synthetic',
          url: 'http://127.0.0.1:9/v1',
          secret: { mode: 'none' },
        },
      )
      await peer.stop()
      const ledger = new SkillReceiptStore(state)
      const executorKey = publicIdentity(ledger.key)
      ledger.close()
      const pin = await registerTeamSkillHost(f.ctx.database, adoption.team, {
        nodeId: pairing.binding.nodeId,
        executorKey,
        previousRevision: 0,
      })
      await stageApplicationPackages(state, new Map([...cli.archives, ...mcp.archives]))
      host = await startSkillHost(state, directory, pin, { scripts: true })
      const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
      async function upload(path, body) {
        const res = await fetch(f.base + path, {
          method: 'PUT',
          body,
          headers: {
            'content-type': 'application/octet-stream',
            cookie: login.headers.get('set-cookie').split(';')[0],
          },
        })
        await res.body.cancel()
        assert.equal(res.status, 200)
      }
      await upload(adoption.artifact, archive)
      const fixed = { versionId: adoption.initial.versionId, digest }
      await f.json('POST', adoption.path + '/permissions', {
        ...fixed,
        requestId: randomUUID(),
        previousRevision: 0,
        granted: true,
      })
      const scriptPath = adoption.path + '/employees/' + employee.id + '/grants'
      const grantScript = (script, granted = true, previousRevision = 0) =>
        f.json('POST', scriptPath, {
          ...fixed,
          requestId: randomUUID(),
          previousRevision,
          installationRevision: 1,
          granted,
          script,
        })
      await grantScript('stock')
      await grantScript('write')
      const adopt = async (resource, lock) => {
        const app = team.resources.find((item) => item.resource.key === resource.key)
        const path = root + '/applications/' + app.id
        await upload(path + '/versions/' + app.versionId + '/locks/' + sha256(lock), lock)
        await f.json('POST', path + '/permissions', {
          requestId: randomUUID(),
          previousRevision: 0,
          level: 'run',
          versionId: app.versionId,
          digest: app.digest,
          environmentId: pairing.binding.environmentId,
          nodeId: pairing.binding.nodeId,
        })
        return { id: app.id, path }
      }
      const cliApp = await adopt(cli.invoke.resource, cli.invoke.lock)
      const mcpApp = await adopt(mcp.resource, mcp.lock)

      const admit = journal.admit.bind(journal)
      journal.admit = (scope, received) => {
        if (received.action.kind === 'teamWork') command = received
        return admit(scope, received)
      }
      node = new TeloaNode(
        journal,
        pairing,
        async (turn) => {
          started.resolve(turn.executionId)
          await complete.promise
          return 'Stopped fixture'
        },
        undefined,
        undefined,
        undefined,
        undefined,
        directory,
      )
      const ready = Promise.withResolvers()
      if (dialer === 'platform') {
        listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
          onReady: ready.resolve,
        })
        await f.json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
          endpoint: listener.endpoint.href,
        })
      } else connection = node.connect(f.endpoint, ready.resolve).catch(ready.reject)
      await ready.promise

      const toolCatalog = mcpApp.path + '/mcp-tools'
      const { id } = await f.json('POST', toolCatalog + '/checks', { requestId: randomUUID() })
      const inventory = await until(
        () => f.json('GET', toolCatalog),
        (r) => r.lastCheck?.id === id && r.lastCheck.state !== 'pending',
        'local MCP inventory',
      )
      assert.equal(inventory.lastCheck.state, 'complete', inventory.lastCheck.reason)
      const account = (name, secret) =>
        f.json('POST', '/api/accounts', {
          teamId: adoption.team,
          name,
          kind: 'account',
          settings: { principal: name, secret },
        })
      const cliAccount = await account('stock-cli', {
        mode: 'environment',
        variable: 'SAMPLE_STOCK_TOKEN',
      })
      const mcpAccount = await account('stock-mcp', { mode: 'none' })
      const grantPath = root + '/employees/' + employee.id + '/grants'
      const grant = (app, account, tool, mcp) =>
        f.json('POST', grantPath, {
          applicationId: app.id,
          accountId: account.id,
          tool,
          ...(mcp ? { mcp } : {}),
        })
      await grant(cliApp, cliAccount, 'count')
      await grant(mcpApp, mcpAccount, 'count', {
        nodeId: pairing.binding.nodeId,
        digest: inventory.tools.find((tool) => tool.name === 'count').digest,
        installation: inventory.localProgram.installation,
      })

      const project = await f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title: '清点', goal: '读取合成样品', employeeIds: [employee.id] },
      })
      await f.json('POST', '/api/projects/' + project.id + '/tasks', {
        requestId: randomUUID(),
        expectedRevision: 0,
        employeeId: employee.id,
        title: '核对合成样品',
        goal: '用固定版脚本读取',
        criteria: '结果可核对',
      })
      worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
      const executionId = await started.promise
      const page = await node.skillAuthority.list(command, null, t.signal)
      assert.deepEqual(
        page.items.map((item) => item.script),
        ['stock'],
      )
      const input = cli.invoke.parameters
      const allow = (script, invocationId) =>
        node.skillAuthority.permit(
          command,
          {
            executionId,
            invocationId,
            resourceId: adoption.resource,
            versionId: fixed.versionId,
            artifactDigest: digest,
            script,
            grants: page.items[0].grants,
            inputDigest: sha256(canonicalJson(input)),
          },
          t.signal,
        )
      await assert.rejects(allow('write', randomUUID()))
      const original = await allow('stock', randomUUID())
      const result = await node.skillAuthority.runProgram(original, input, t.signal)
      assert.equal(result.body.state, 'confirmed')
      assert.deepEqual(await node.skillAuthority.runProgram(original, input, t.signal), result)
      const values = JSON.parse(result.result)
      assert.equal(values.cli.accountDigest, sha256(credential))
      assert.equal(values.cli.uid, 1000)
      assert.equal(values.cli.count, 7)
      assert.deepEqual([values.first.reads, values.second.reads], [1, 2])
      assert.equal(values.first.processId, values.second.processId)
      assert.equal(values.second.uid, 1000)
      assert.ok(!result.result.includes(credential))

      const held = await allow('stock', randomUUID())
      const child = skillApplicationOperationId(held.claim.invocationId, 1)
      const recheck = node.skillAuthority.recheck.bind(node.skillAuthority)
      let revoked = false
      node.skillAuthority.recheck = async (check, signal) => {
        if (!revoked && check.invocationId === child && check.purpose === 'continue') {
          revoked = true
          await grantScript('stock', false, 1)
        }
        return recheck(check, signal)
      }
      await assert.rejects(node.skillAuthority.runProgram(held, input, t.signal))
      assert.equal(revoked, true)
      const trace = await f.ctx.database.pool.query(
        `SELECT l.position,l.parent_id,i.claim->>'kind' AS kind,i.confirmed_at IS NOT NULL AS confirmed
         FROM employee_skill_local_invocations l JOIN team_skill_invocations i ON i.id=l.child_id
         ORDER BY i.confirmed_at NULLS LAST`,
      )
      assert.deepEqual(trace.rows, [
        {
          position: 1,
          parent_id: original.claim.invocationId,
          kind: 'application-cli',
          confirmed: true,
        },
        {
          position: 2,
          parent_id: original.claim.invocationId,
          kind: 'application-mcp-read',
          confirmed: true,
        },
        {
          position: 3,
          parent_id: original.claim.invocationId,
          kind: 'application-mcp-read',
          confirmed: true,
        },
        {
          position: 1,
          parent_id: held.claim.invocationId,
          kind: 'application-cli',
          confirmed: false,
        },
      ])
      assert.equal((await f.ctx.database.pool.query('SELECT id FROM work_approvals')).rowCount, 0)
    },
  )
}
