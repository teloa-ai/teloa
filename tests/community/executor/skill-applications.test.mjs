import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
  sha256,
  skillApplicationOperationId,
} from '../../../packages/teloa/protocol/lib/node/index.js'
import { activateTeamEmployee } from '../business-fixture.mjs'
import { actionTarget } from '../background/action-target.mjs'
import { mcpActionTarget } from '../background/mcp-action-target.mjs'
import { teamTurnWorker } from '../background/team-turn-worker.mjs'
import { until } from '../compose-project.mjs'
import { protocolFixture } from '../protocol-fixture.mjs'
import { sampleProgramArchive, sampleProgramManifest } from '../skill-program-sample.mjs'
import { adoptSkillProgram } from '../skill-program-team.mjs'
import { startSkillHost } from './receipt-process.mjs'

for (const [dialer, transport] of [
  ['platform', 'mcp'],
  ['node', 'mcp'],
  ['platform', 'http'],
  ['node', 'http'],
  ['platform', 'mcp-receipt'],
  ['node', 'mcp-receipt'],
])
  test(
    'an authorized isolated script writes through the selected team Node without an approval via ' +
      transport +
      ' with ' +
      dialer +
      ' dialing',
    { timeout: 125000 },
    async (t) => {
      const f = await protocolFixture(t, { pairAssistant: false })
      const inventoryKey = randomUUID()
      const staffKeys = [randomUUID(), randomUUID()]
      const application = 'test-fixtures/script-notes'
      const pairedMcp = transport === 'mcp-receipt'
      const http =
        transport === 'http'
          ? await actionTarget(join(f.dir, 'notes-http.sqlite'), staffKeys[0])
          : null
      if (http) t.after(() => http.close())
      const remote = http ? null : await mcpActionTarget(t, inventoryKey, staffKeys)
      const operation = remote?.names.write ?? 'append'
      const lookup = remote?.names.lookup ?? 'find'
      const archive = sampleProgramArchive({
        stockProgram:
          'export default (input, tools) => tools.callApplication(' +
          JSON.stringify(application) +
          ',' +
          '(input.parameters ? ' +
          JSON.stringify(operation) +
          ' : ' +
          JSON.stringify(lookup) +
          ')' +
          ', input)',
        manifest: {
          ...sampleProgramManifest,
          scripts: [
            {
              ...sampleProgramManifest.scripts[1],
              applications: [
                { application, operation },
                { application, operation: lookup },
              ],
            },
          ],
        },
      })
      const digest = sha256(archive)
      const adoption = await adoptSkillProgram(f, '受管脚本写入组', digest, [
        {
          key: 'script-notes',
          title: '合成备注应用',
          definition: {
            transport: http ? 'http' : 'mcp',
            ...(remote ? { mcpTransport: 'streamable-http' } : {}),
            authentication: 'bearer',
            tools: [
              {
                key: operation,
                title: '登记备注',
                action: 'write',
                ...(http || pairedMcp ? { lookup } : {}),
              },
              { key: lookup, title: '核对备注', action: 'read' },
            ],
          },
        },
      ])
      const root = '/api/teams/' + adoption.team
      const app = (await f.json('GET', root)).resources.find(
        (r) => r.resource.key === 'script-notes',
      ).id
      const journal = new NodeJournal(':memory:')
      const directory = await mkdtemp('/tmp/teloa-script-app-')
      const acting = Promise.withResolvers(),
        done = Promise.withResolvers()
      let command, node, listener, connection, stopHost, worker
      f.closePeers(async () => {
        done.resolve()
        try {
          await listener?.close()
          await node?.stop()
          await connection
          await worker?.close()
          await stopHost?.()
        } finally {
          journal.close()
          await rm(directory, { recursive: true, force: true })
        }
      })
      const enabled = await activateTeamEmployee(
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
      await enabled.peer.stop()
      const { employee, pairing } = enabled
      const state = join(f.dir, 'executor')
      const { executorKey } = JSON.parse(
        execFileSync(
          process.execPath,
          ['packages/teloa/tool-executor/lib/server.js', 'identity', '--state', state],
          { env: {} },
        ),
      )
      const pin = await registerTeamSkillHost(f.ctx.database, adoption.team, {
        nodeId: pairing.binding.nodeId,
        executorKey,
        previousRevision: 0,
      })
      stopHost = await startSkillHost(state, directory, pin, { scripts: true })
      const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
      const uploaded = await fetch(f.base + adoption.artifact, {
        method: 'PUT',
        body: archive,
        headers: {
          'content-type': 'application/octet-stream',
          cookie: login.headers.get('set-cookie').split(';')[0],
        },
      })
      assert.equal(uploaded.status, 200)
      await uploaded.body.cancel()
      const fixed = { versionId: adoption.initial.versionId, digest }
      await f.json('POST', adoption.path + '/permissions', {
        ...fixed,
        requestId: randomUUID(),
        previousRevision: 0,
        granted: true,
      })
      const script = adoption.path + '/employees/' + employee.id
      await f.json('POST', script + '/grants', {
        ...fixed,
        requestId: randomUUID(),
        previousRevision: 0,
        installationRevision: 1,
        granted: true,
        script: 'stock',
      })
      const admit = journal.admit.bind(journal)
      journal.admit = (scope, input) => {
        if (input.action.kind === 'teamWork') command = input
        return admit(scope, input)
      }
      node = new TeloaNode(
        journal,
        pairing,
        async (turn) => {
          acting.resolve(turn.executionId)
          await done.promise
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
      const secret = async (name, value) => ({
        mode: 'platform',
        credentialId: (
          await f.json('POST', '/api/credentials', { teamId: adoption.team, name, value })
        ).id,
      })
      const connectionAccount = await f.json('POST', '/api/accounts', {
        teamId: adoption.team,
        kind: 'connection',
        name: '备注服务',
        settings: {
          url: (http ?? remote).url('original'),
          secret: http ? { mode: 'none' } : await secret('目录凭据', inventoryKey),
        },
      })
      await f.json('PUT', root + '/resources/' + app + '/bindings', {
        type: 'connection',
        reference: connectionAccount.id,
      })
      const catalogPath = root + '/applications/' + app + '/mcp-tools'
      let catalog
      if (remote) {
        const probe = await f.json('POST', catalogPath + '/checks', { requestId: randomUUID() })
        catalog = await until(
          () => f.json('GET', catalogPath),
          (r) => r.lastCheck?.id === probe.id && r.lastCheck.state === 'complete',
          'remote MCP registration',
        )
      }
      const grantPath = root + '/employees/' + employee.id + '/grants'
      const grant = async (index) => {
        const name = '经办账号 ' + index
        const account = await f.json('POST', '/api/accounts', {
          teamId: adoption.team,
          name,
          kind: 'account',
          settings: {
            principal: 'employee-' + index,
            secret: await secret(name, staffKeys[index]),
          },
        })
        return { ...(await grantTool(account.id, operation)), accountId: account.id }
      }
      const grantTool = (accountId, tool) =>
        f.json('POST', grantPath, {
          applicationId: app,
          accountId,
          tool,
          ...(catalog
            ? {
                mcp: {
                  nodeId: catalog.nodeId,
                  connectionId: catalog.connectionId,
                  digest: catalog.tools.find((observed) => observed.name === tool).digest,
                },
              }
            : {}),
        })
      const first = await grant(0)
      const firstLookup = remote && !pairedMcp ? await grantTool(first.accountId, lookup) : null
      const missingCredential = await f.json('POST', '/api/accounts', {
        teamId: adoption.team,
        name: '无访问凭据的账号',
        kind: 'account',
        settings: { principal: 'not-connected', secret: { mode: 'none' } },
      })
      await grantTool(missingCredential.id, operation)
      const project = await f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title: '登记', goal: '处理合成备注', employeeIds: [employee.id] },
      })
      await f.json('POST', '/api/projects/' + project.id + '/tasks', {
        requestId: randomUUID(),
        expectedRevision: 0,
        employeeId: employee.id,
        title: '核对隔离脚本',
        goal: '写入合成备注',
        criteria: '得到回执',
      })
      worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
      const executionId = await acting.promise
      const page = await node.skillAuthority.list(command, null, t.signal)
      assert.deepEqual(
        page.items.map((item) => item.script),
        ['stock'],
      )
      const makeCall = async (id, read = false, receiptDigest = sha256(id)) => {
        const input = {
          operationId: id,
          digest: receiptDigest,
          ...(read ? {} : { parameters: { subject: '合成备注' } }),
        }
        const invocationId = randomUUID()
        const permit = await node.skillAuthority.permit(
          command,
          {
            executionId,
            invocationId,
            resourceId: adoption.resource,
            versionId: fixed.versionId,
            artifactDigest: digest,
            script: 'stock',
            grants: page.items[0].grants,
            inputDigest: sha256(canonicalJson(input)),
          },
          t.signal,
        )
        return Object.assign(
          (signal = t.signal) => node.skillAuthority.runProgram(permit, input, signal),
          {
            operationId: skillApplicationOperationId(invocationId, 1),
          },
        )
      }
      if (http) {
        const denied = await makeCall('no-receipt-grant')
        await assert.rejects(denied)
        assert.deepEqual(http.calls(denied.operationId), [])
        await grantTool(first.accountId, lookup)
        const write = await makeCall('first')
        http.fault(write.operationId, 'drop')
        const completed = await write()
        assert.equal(completed.body.state, 'confirmed')
        assert.deepEqual(await write(), completed)
        const result = JSON.parse(JSON.parse(completed.result))
        assert.equal(result.operationId, write.operationId)
        assert.equal(result.receipt, 'CASE-' + write.operationId)
        assert.deepEqual(
          http.calls(write.operationId).map((call) => call.method),
          ['POST', 'GET'],
        )
        const read = await (await makeCall(result.operationId, true, result.digest))()
        assert.deepEqual(JSON.parse(JSON.parse(read.result)), result)
        const unknown = await makeCall('unknown')
        http.fault(unknown.operationId, 'unknown')
        await assert.rejects(unknown)
        assert.equal((await unknown()).body.state, 'unconfirmed')
        assert.deepEqual(
          http.calls(unknown.operationId).map((call) => call.method),
          ['POST', 'GET'],
        )
        assert.equal((await f.ctx.database.pool.query('SELECT id FROM work_approvals')).rowCount, 0)
        return
      }
      if (pairedMcp) {
        const denied = await makeCall('no-receipt-grant')
        await assert.rejects(denied)
        assert.deepEqual(remote.calls(denied.operationId), [])
        await grantTool(first.accountId, lookup)
        const write = await makeCall('receipt-recovery')
        remote.fault(write.operationId, 'drop')
        const completed = await write()
        assert.equal(completed.body.state, 'confirmed')
        assert.deepEqual(await write(), completed)
        const result = JSON.parse(JSON.parse(completed.result))
        const parameters = {
          operationId: 'receipt-recovery',
          digest: sha256('receipt-recovery'),
          parameters: { subject: '合成备注' },
        }
        const identity = {
          operationId: write.operationId,
          digest: sha256(canonicalJson(parameters)),
        }
        assert.deepEqual(result, { ...identity, receipt: 'NOTE-' + write.operationId })
        assert.deepEqual(
          remote
            .calls(write.operationId)
            .map(({ path, name, account, args }) => [path, name, account, args]),
          [
            ['/original', operation, 0, { ...identity, parameters }],
            ['/original', lookup, 0, identity],
          ],
        )
        const unknown = await makeCall('wrong-receipt')
        remote.fault(unknown.operationId, 'wrong-receipt')
        await assert.rejects(unknown)
        assert.equal((await unknown()).body.state, 'unconfirmed')
        assert.deepEqual(
          remote.calls(unknown.operationId).map(({ name, account }) => [name, account]),
          [
            [operation, 0],
            [lookup, 0],
          ],
        )
        assert.equal((await f.ctx.database.pool.query('SELECT id FROM work_approvals')).rowCount, 0)
        return
      }
      const once = await makeCall('first')
      const result = await once()
      assert.equal(result.body.state, 'confirmed')
      assert.deepEqual(await once(), result)
      assert.deepEqual(
        remote.calls('first').map((value) => value.account),
        [0],
      )
      remote.fault('lost-response', 'hold')
      const lost = await makeCall('lost-response')
      const cut = new AbortController()
      const interrupted = assert.rejects(lost(AbortSignal.any([cut.signal, t.signal])))
      try {
        await until(() => remote.calls('lost-response').length, Boolean, 'original write reached')
      } finally {
        cut.abort()
      }
      await interrupted
      assert.equal((await lost()).body.state, 'unconfirmed')
      assert.deepEqual(
        remote.calls('lost-response').map((value) => value.account),
        [0],
      )
      const second = await grant(1)
      await assert.rejects(await makeCall('ambiguous'))
      assert.deepEqual(remote.calls('ambiguous'), [])
      const choice = { ...fixed, script: 'stock', application, operation }
      const select = (grantId, previousRevision) =>
        f.json('PUT', script + '/application-accounts', { ...choice, grantId, previousRevision })
      await select(second.id, 0)
      assert.equal((await (await makeCall('second'))()).body.state, 'confirmed')
      assert.deepEqual(
        remote.calls('second').map((value) => value.account),
        [1],
      )
      const readBack = await (await makeCall('second', true))()
      assert.equal(readBack.body.state, 'confirmed')
      assert.equal(JSON.parse(JSON.parse(readBack.result)).receipt, 'NOTE-second')
      assert.deepEqual(
        remote.calls('second').map(({ name, account }) => [name, account]),
        [
          [operation, 1],
          [lookup, 0],
        ],
      )
      await f.json('DELETE', grantPath + '/' + second.id)
      await assert.rejects(await makeCall('stale'))
      assert.deepEqual(remote.calls('stale'), [])
      await select(first.id, 1)
      const held = remote.holdEmployeeList()
      const dispatched = (await makeCall('revoked-before-write'))()
      const rejected = assert.rejects(dispatched)
      try {
        await held.incoming
        await f.json('DELETE', grantPath + '/' + first.id)
      } finally {
        held.release()
      }
      await rejected
      assert.deepEqual(remote.calls('revoked-before-write'), [])
      const observed = await f.ctx.database.pool.query(
        'SELECT grant_id,dispatched_at IS NOT NULL AS sent,confirmed_at IS NOT NULL AS confirmed FROM employee_skill_application_calls ORDER BY dispatched_at NULLS LAST',
      )
      assert.deepEqual(observed.rows, [
        { grant_id: first.id, sent: true, confirmed: true },
        { grant_id: first.id, sent: true, confirmed: false },
        { grant_id: second.id, sent: true, confirmed: true },
        { grant_id: firstLookup.id, sent: true, confirmed: true },
        { grant_id: first.id, sent: false, confirmed: false },
      ])
      assert.equal((await f.ctx.database.pool.query('SELECT id FROM work_approvals')).rowCount, 0)
    },
  )
