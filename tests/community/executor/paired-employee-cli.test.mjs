import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import {
  NodeJournal,
  TeloaNode,
  listenForPlatform,
} from '../../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../../packages/teloa/node-dsh-adapter/lib/index.js'
import { registerTeamSkillHost } from '../../../packages/teloa/platform/lib/domains/nodes/index.js'
import { workbenchPlugin } from '../../../packages/teloa/platform/lib/domains/workbench/index.js'
import {
  filePartBytes,
  packApplicationInput,
  publicIdentity,
  sha256,
} from '../../../packages/teloa/protocol/lib/node/index.js'
import { listenForSkillReceipts } from '../../../packages/teloa/tool-executor/lib/receipt-listener.js'
import { listenForSkillRuns } from '../../../packages/teloa/tool-executor/lib/run-listener.js'
import { SkillReceiptStore } from '../../../packages/teloa/tool-executor/lib/skill-receipts.js'
import { application, source } from '../application-program-fixture.mjs'
import { activateTeamEmployee, recordTeam } from '../business-fixture.mjs'
import { teamTurnWorker } from '../background/team-turn-worker.mjs'
import { until } from '../compose-project.mjs'
import { answer } from '../model-response.mjs'
import { protocolFixture } from '../protocol-fixture.mjs'
import { containerRuntime, sampleCli, stageApplicationPackages } from './cli-fixture.mjs'
import { startSkillHost } from './receipt-process.mjs'

for (const dialer of ['platform', 'node']) {
  test(
    'an assigned employee calls and recovers a fixed inventory operation through DSH with ' +
      dialer +
      ' dialing',
    { timeout: 120000 },
    async (t) => {
      const f = await protocolFixture(t, { pairAssistant: false })
      const environmentAccount = dialer === 'platform'
      const variable = 'SAMPLE_STOCK_TOKEN'
      const syntheticToken = randomUUID()
      const otherToken = randomUUID()
      const platformToken = randomUUID()
      delete process.env[variable]
      process.env.SAMPLE_OTHER_ACCOUNT = otherToken
      t.after(() => {
        delete process.env.SAMPLE_OTHER_ACCOUNT
        delete process.env[variable]
      })
      const { invoke, archives, label } = sampleCli({
        lockPadding: filePartBytes + 31,
        environmentAccount,
      })
      const person = {
        kind: 'employee-template',
        source: invoke.resource.source,
        key: 'stock-reader',
        version: '1.0.0',
        title: '盘点员',
        description: '清点合成样品',
        dependencies: [],
        definition: { duties: '清点合成样品', scope: '团队样品', needsModel: true },
      }
      const other = application('mcp')
      const team = await recordTeam(f.json, '样品团队', source([invoke.resource, other, person]))
      const app = team.resources.find((item) => item.resource.key === invoke.resource.key)
      const otherApp = team.resources.find((item) => item.resource.key === other.key)
      const root = '/api/teams/' + team.id
      const journal = new NodeJournal(':memory:')
      const directory = await mkdtemp('/tmp/teloa-cli-pair-')
      let node,
        listening,
        dialed,
        reader,
        writer,
        worker,
        basis,
        grant,
        call,
        lost = false,
        launches = 0
      const errors = []
      const list = { tool: 'teloa_cli_operations', args: {} }
      let phase = 'ungranted',
        step = 0
      const model = createServer(async (request, response) => {
        try {
          const bytes = []
          for await (const part of request) bytes.push(part)
          const body = JSON.parse(Buffer.concat(bytes))
          assert.ok(!JSON.stringify(body).includes(syntheticToken))
          assert.ok(!JSON.stringify(body).includes(otherToken))
          assert.ok(!JSON.stringify(body).includes(platformToken))
          const names = body.tools?.map((tool) => tool.function.name) ?? []
          const allowed = phase === 'granted'
          for (const name of [list.tool, 'teloa_cli_call'])
            assert.equal(names.includes(name), allowed, JSON.stringify(names))
          assert.ok(!names.some((name) => ['bash', 'pwsh', 'teloa_skill_run'].includes(name)))
          const report = JSON.stringify({
            action: 'submit',
            report: {
              title: '样品清点',
              body: allowed ? '清点结果 7' : '未取得清点授权',
              basis,
              evidence: [],
              gaps: [],
            },
          })
          if (!allowed) return answer(response, body.model, report)
          const history = body.messages.filter((message) => message.role === 'tool')
          assert.equal(history.length, step)
          const value = history.at(-1)?.content
          let next
          const index = step++
          switch (!environmentAccount && index >= 2 ? index + 1 : index) {
            case 0:
              next = list
              break
            case 1: {
              const page = JSON.parse(value)
              assert.equal(page.next, null)
              assert.equal(page.items.length, 1)
              const { title, operationTitle, accountName, parameters, ...binding } = page.items[0]
              assert.deepEqual(
                [title, operationTitle, accountName],
                [invoke.resource.title, '清点', '清点专用账号'],
              )
              assert.deepEqual(
                parameters.map((p) => [p.name, p.type, p.required]),
                [
                  ['label', 'string', true],
                  ['units', 'integer', false],
                  ['scope', 'string', false],
                ],
              )
              assert.equal(binding.grantId, grant.id)
              assert.equal(binding.definitionDigest, app.digest)
              call = {
                tool: 'teloa_cli_call',
                args: { ...binding, key: 'count-box', input: invoke.parameters },
              }
              next = call
              break
            }
            case 2:
              assert.deepEqual(JSON.parse(value), {
                state: 'not-started',
                reason: 'runtime_credential_missing',
                key: 'count-box',
              })
              assert.equal(launches, 0)
              process.env[variable] = syntheticToken
              next = call
              break
            case 3:
              assert.equal(lost, true)
              assert.deepEqual(JSON.parse(value), { state: 'unconfirmed', key: 'count-box' })
              delete process.env[variable]
              next = call
              break
            case 4: {
              const recovered = JSON.parse(value)
              assert.deepEqual([recovered.state, recovered.key], ['confirmed', 'count-box'])
              const commandResult = JSON.parse(recovered.result)
              assert.equal(commandResult.exitCode, 0)
              assert.deepEqual(JSON.parse(commandResult.output), {
                count: 7,
                uid: 1000,
                installedByScript: false,
                ...(environmentAccount
                  ? { accountDigest: sha256(syntheticToken), unrelatedVisible: false }
                  : {}),
                args: [
                  '--format',
                  'json',
                  'count',
                  '--label=' + label,
                  '--units=3',
                  '--scope=local',
                ],
              })
              next = { ...call, args: { ...call.args, input: { ...invoke.parameters, units: 4 } } }
              break
            }
            case 5:
              assert.match(value, /Employee application unavailable/)
              next = {
                ...call,
                args: { ...call.args, key: 'other-account', accountId: randomUUID() },
              }
              break
            case 6:
              assert.match(value, /Employee application unavailable/)
              await f.json('DELETE', grantPath + '/' + grant.id)
              next = list
              break
            case 7:
              assert.deepEqual(JSON.parse(value), { items: [], next: null })
              next = call
              break
            case 8:
              assert.match(value, /Employee application unavailable/)
              next = report
              break
            default:
              throw Error('Unexpected inventory model step')
          }
          answer(response, body.model, next)
        } catch (error) {
          errors.push(error)
          response.writeHead(400).end()
        }
      }).listen(0, '127.0.0.1')
      f.closePeers(async () => {
        try {
          await listening?.close()
          await node?.stop()
          await dialed
          await worker?.close()
          await writer?.close()
          await reader?.close()
        } finally {
          model.closeAllConnections()
          await new Promise((done) => model.close(done))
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
      const grantPath = root + '/employees/' + employee.id + '/grants'
      const appPath = root + '/applications/' + app.id
      const account = await f.json('POST', '/api/accounts', {
        teamId: team.id,
        kind: 'account',
        name: '清点专用账号',
        settings: {
          principal: 'stock',
          secret: environmentAccount ? { mode: 'environment', variable } : { mode: 'none' },
        },
      })
      const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
      const upload = await fetch(
        f.base + appPath + '/versions/' + app.versionId + '/locks/' + sha256(invoke.lock),
        {
          method: 'PUT',
          headers: {
            'content-type': 'application/octet-stream',
            cookie: login.headers.get('set-cookie').split(';')[0],
          },
          body: invoke.lock,
        },
      )
      assert.equal(upload.status, 200)
      await upload.body.cancel()
      await f.json('POST', appPath + '/permissions', {
        requestId: randomUUID(),
        previousRevision: 0,
        level: 'run',
        versionId: app.versionId,
        digest: app.digest,
        environmentId: pairing.binding.environmentId,
        nodeId: pairing.binding.nodeId,
      })
      const state = join(f.dir, 'stock-executor')
      const ledger = new SkillReceiptStore(state)
      const pin = await registerTeamSkillHost(f.ctx.database, team.id, {
        nodeId: pairing.binding.nodeId,
        executorKey: publicIdentity(ledger.key),
        previousRevision: 0,
      })
      ledger.close()
      await stageApplicationPackages(state, archives)
      const driver = containerRuntime(t)
      reader = await listenForSkillReceipts(state, directory, pin)
      writer = await listenForSkillRuns(state, directory, pin, {
        open: async (...args) => {
          assert.deepEqual(args[0].environment, {})
          assert.ok(!JSON.stringify(args[0].args).includes(syntheticToken))
          const container = await driver.open(...args)
          return {
            ...container,
            send: async (payload) => {
              launches++
              await container.send(payload)
            },
          }
        },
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
      node.skillAuthority.recordReceipt = async (permit, body, proof, signal) => {
        if (body.state === 'confirmed' && !lost) {
          lost = true
          throw Error('Interrupted receipt delivery')
        }
        return record(permit, body, proof, signal)
      }
      const ready = Promise.withResolvers()
      if (dialer === 'platform') {
        listening = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
          onReady: ready.resolve,
        })
        await f.json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
          endpoint: listening.endpoint.href,
        })
      } else {
        dialed = node.connect(f.endpoint, ready.resolve).catch(ready.reject)
      }
      await ready.promise
      const permissions = appPath + '/permissions'
      const empty = {
        registration: 'registered',
        nodeId: pairing.binding.nodeId,
        revision: pin.revision,
        lastVerifiedReceiptAt: null,
      }
      assert.deepEqual((await f.json('GET', permissions)).executionHost, empty)
      f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
      await f.ctx.lifecycle.flush()
      const browser = await firefox.launch()
      t.after(() => browser.close())
      const page = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width: dialer === 'node' ? 390 : 1366, height: 844 },
      })
      await page.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
      await page.goto(
        f.base + '/#employees?' + new URLSearchParams({ team: team.id, resource: app.id }),
        { waitUntil: 'domcontentloaded' },
      )
      const panel = page.getByRole('region', { name: '核对执行器', exact: true })
      await panel.getByText('尚无已核验的回执', { exact: true }).waitFor()
      const project = await f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title: '清点项目', goal: '清点合成样品', employeeIds: [employee.id] },
      })
      async function finishTask(title) {
        const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
          requestId: randomUUID(),
          expectedRevision: 0,
          employeeId: employee.id,
          title,
          goal: '清点合成样品',
          criteria: '给出数量或说明缺少授权',
        })
        const path = root + '/assignments/' + task.taskId
        basis = { briefId: (await f.json('GET', path)).brief.id }
        worker ??= await teamTurnWorker(f.ctx.database.pool.options.connectionString)
        await until(
          async () => {
            if (errors.length) throw errors[0]
            return f.json('GET', path)
          },
          (view) => view.state === 'awaiting-review',
          title,
          50000,
        )
      }
      if (environmentAccount) {
        const credential = await f.json('POST', '/api/credentials', {
          name: '另一个合成凭据',
          value: platformToken,
        })
        for (const secret of [
          { mode: 'platform', credentialId: credential.id },
          { mode: 'environment', variable: 'TELOA_SAMPLE_RESERVED' },
        ]) {
          const incompatible = await f.json('POST', '/api/accounts', {
            teamId: team.id,
            kind: 'account',
            name: '不适用的业务账号',
            settings: { principal: 'stock', secret },
          })
          await f.json('POST', grantPath, {
            applicationId: app.id,
            tool: 'count',
            accountId: incompatible.id,
          })
        }
      }
      await finishTask('尚未授权的清点')
      grant = await f.json('POST', grantPath, {
        applicationId: app.id,
        tool: 'count',
        accountId: account.id,
      })
      phase = 'granted'
      await finishTask('用已授权工具清点')
      assert.equal(step, environmentAccount ? 9 : 8)
      assert.equal(launches, 1)
      const rows = (
        await f.ctx.database.pool.query(
          'SELECT claim,result_digest,confirmed_at FROM team_skill_invocations',
        )
      ).rows
      assert.equal(rows.length, 1)
      const { claim, result_digest } = rows[0]
      assert.equal(claim.employeeId, employee.id)
      assert.equal(claim.accountId, account.id)
      assert.equal(claim.credentialVariable, environmentAccount ? variable : undefined)
      assert.ok(!JSON.stringify(rows).includes(syntheticToken))
      assert.equal(claim.artifact.digest, sha256(packApplicationInput(app.resource, invoke.lock)))
      assert.ok(claim.artifact.bytes > filePartBytes)
      assert.match(result_digest, /^[a-f0-9]{64}$/)
      phase = 'revoked'
      await finishTask('撤权后重新派活')
      const original = rows[0].confirmed_at.toISOString()
      assert.deepEqual((await f.json('GET', permissions)).executionHost, {
        ...empty,
        lastVerifiedReceiptAt: original,
      })
      assert.deepEqual(
        (await f.json('GET', root + '/applications/' + otherApp.id + '/permissions')).executionHost,
        empty,
      )
      await writer.close()
      writer = undefined
      await panel.locator('dd time[datetime="' + original + '"]').waitFor()
      await panel.getByRole('button', { name: '核对执行器' }).press('Enter')
      await panel.getByText('执行器当前只提供回执查询。', { exact: true }).waitFor()
      await reader.close()
      reader = undefined
      const stopHost = await startSkillHost(state, directory, pin, { scripts: true })
      try {
        await panel.getByRole('button', { name: '核对执行器' }).click()
        await panel.getByText('执行器通过了隔离自检。', { exact: true }).waitFor()
        await panel.locator('dd time[datetime="' + original + '"]').waitFor()
      } finally {
        await stopHost()
      }
      reader = await listenForSkillReceipts(state, directory, pin)
      assert.equal(launches, 1)
      await registerTeamSkillHost(f.ctx.database, team.id, {
        nodeId: empty.nodeId,
        executorKey: null,
        previousRevision: pin.revision,
      })
      await panel.getByText('团队 Node 已配对，尚未登记执行器。', { exact: true }).waitFor()
      assert.equal(await panel.locator('time').count(), 0)
      await registerTeamSkillHost(f.ctx.database, team.id, {
        nodeId: empty.nodeId,
        executorKey: pin.executorKey,
        previousRevision: pin.revision + 1,
      })
      await panel.getByText('尚无已核验的回执', { exact: true }).waitFor()
      const stale = new URLSearchParams({ node: empty.nodeId, revision: String(pin.revision) })
      assert.equal((await f.api('GET', root + '/skill-host/status?' + stale)).status, 409)
      assert.deepEqual((await f.json('GET', permissions)).executionHost, {
        ...empty,
        revision: pin.revision + 2,
      })
      const invocations = await f.ctx.database.pool.query('SELECT id FROM team_skill_invocations')
      assert.deepEqual(invocations.rows, [{ id: claim.invocationId }])
      assert.deepEqual(errors, [])
    },
  )
}
