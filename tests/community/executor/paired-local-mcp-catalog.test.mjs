import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import {
  NodeJournal,
  TeloaNode,
  listenForPlatform,
} from '../../../packages/teloa/node/lib/index.js'
import { registerTeamSkillHost } from '../../../packages/teloa/platform/lib/domains/nodes/index.js'
import { workbenchPlugin } from '../../../packages/teloa/platform/lib/domains/workbench/index.js'
import {
  contentDigest,
  filePartBytes,
  publicIdentity,
  sha256,
  verifyLocalMcpCatalogResult,
} from '../../../packages/teloa/protocol/lib/node/index.js'
import { listenForSkillRuns } from '../../../packages/teloa/tool-executor/lib/run-listener.js'
import { SkillReceiptStore } from '../../../packages/teloa/tool-executor/lib/skill-receipts.js'
import { source } from '../application-program-fixture.mjs'
import { activateTeamEmployee, recordTeam } from '../business-fixture.mjs'
import { until } from '../compose-project.mjs'
import { openWorkbenchPage } from '../open-workbench-page.mjs'
import { protocolFixture } from '../protocol-fixture.mjs'
import { containerRuntime, sampleMcp, stageApplicationPackages } from './cli-fixture.mjs'

for (const dialer of ['platform', 'node']) {
  test(
    'the owner verifies a pinned team MCP catalog in the original application drawer with ' +
      dialer +
      ' dialing',
    { timeout: 120_000 },
    async (t) => {
      const f = await protocolFixture(t, { pairAssistant: false })
      f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
      await f.ctx.lifecycle.flush()
      const sample = sampleMcp({ lockPadding: filePartBytes + 40, largeCatalog: true })
      const person = {
        kind: 'employee-template',
        source: sample.resource.source,
        key: 'stock-reader',
        version: '1.0.0',
        title: '样品员工',
        description: '读取合成库存',
        dependencies: [],
        definition: { duties: '样品清点', scope: '本团队库存', needsModel: true },
      }
      const team = await recordTeam(f.json, '合成样品团队', source([sample.resource, person]))
      const app = team.resources.find((r) => r.resource.key === sample.resource.key)
      const path = '/api/teams/' + team.id + '/applications/' + app.id
      const catalog = path + '/mcp-tools',
        checks = catalog + '/checks'
      const empty = await f.json('GET', catalog)
      assert.deepEqual([empty.localProgram.ready, empty.verifiedAt, empty.tools], [false, null, []])
      assert.equal((await f.api('POST', checks, { requestId: randomUUID() })).status, 409)
      assert.equal((await f.api('GET', catalog + '?asEmployee=' + randomUUID())).status, 403)
      assert.equal((await f.api('GET', catalog, undefined, '')).status, 401)
      const journal = new NodeJournal(':memory:'),
        directory = await mkdtemp('/tmp/teloa-stock-check-')
      const state = join(f.dir, 'sample-executor'),
        ledger = new SkillReceiptStore(state)
      const { pairing, employee, peer } = await activateTeamEmployee(
        f.json,
        team,
        f.endpoint,
        journal.key,
      )
      await peer.stop()
      const employeeRoot = '/api/teams/' + team.id + '/employees/' + employee.id
      const account = await f.json('POST', '/api/accounts', {
        teamId: team.id,
        kind: 'account',
        name: '样品只读账号',
        settings: { principal: 'stock-reader', secret: { mode: 'none' } },
      })
      const requested = { applicationId: app.id, accountId: account.id, tool: 'count' }
      assert.equal((await f.api('POST', employeeRoot + '/grants', requested)).status, 409)
      const pin = await registerTeamSkillHost(f.ctx.database, team.id, {
        nodeId: pairing.binding.nodeId,
        executorKey: publicIdentity(ledger.key),
        previousRevision: 0,
      })
      ledger.close()
      let node, listener, host, dialed, browser
      f.closePeers(async () => {
        try {
          await browser?.close()
          await listener?.close()
          await node?.stop()
          await dialed
          await host?.close()
        } finally {
          journal.close()
          await rm(directory, { recursive: true, force: true })
        }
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
      const command = {
        previousRevision: 0,
        level: 'run',
        versionId: app.versionId,
        digest: app.digest,
        environmentId: pairing.binding.environmentId,
        nodeId: pairing.binding.nodeId,
      }
      await f.json('POST', path + '/permissions', { ...command, requestId: randomUUID() })
      const calls = [],
        driver = containerRuntime(t)
      let available = true
      const started = Promise.withResolvers(),
        release = Promise.withResolvers()
      t.after(() => release.resolve())
      await stageApplicationPackages(state, sample.archives)
      host = await listenForSkillRuns(state, directory, pin, {
        async open(...args) {
          if (!available) throw Error('synthetic unavailable')
          started.resolve()
          await release.promise
          const run = await driver.open(...args)
          return {
            ...run,
            send: async (msg) => {
              if (msg.method) calls.push(msg.method)
              return run.send(msg)
            },
          }
        },
      })
      node = new TeloaNode(
        journal,
        pairing,
        async () => {
          throw Error('A catalog must not call a model')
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
      } else dialed = node.connect(f.endpoint, ready.resolve).catch(ready.reject)
      await ready.promise
      assert.equal((await f.json('GET', catalog)).supported, true)
      browser = await firefox.launch()
      const page = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width: dialer === 'platform' ? 1366 : 390, height: 844 },
      })
      assert.ok(
        (
          await page.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      await openWorkbenchPage(
        page,
        f.base + '/#employees?team=' + team.id + '&resource=' + app.id,
        'signed-in',
      )
      await page.getByRole('link', { name: '测试连接 · MCP', exact: true }).click()
      const drawer = page.getByRole('dialog', { name: sample.resource.title })
      const [reply] = await Promise.all([
        page.waitForResponse((r) => r.url() === f.base + checks && r.request().method() === 'POST'),
        drawer.getByRole('button', { name: '测试连接', exact: true }).click(),
      ])
      assert.equal(reply.status(), 200)
      const { id } = await reply.json(),
        requestId = reply.request().postDataJSON().requestId
      const serverOrigin = dialer === 'platform' ? new URL(listener.endpoint) : new URL(f.base)
      serverOrigin.protocol = 'http:'
      try {
        await started.promise
        const bytes = Buffer.alloc(filePartBytes)
        const unverified = await fetch(
          new URL('/node/catalog-parts/' + id + '/input/0', serverOrigin),
          dialer === 'platform'
            ? {
                method: 'PUT',
                headers: {
                  'content-type': 'application/octet-stream',
                  'content-digest': contentDigest(sha256(bytes)),
                },
                body: bytes,
              }
            : { method: 'GET' },
        )
        assert.equal(unverified.status, 403)
        await unverified.body?.cancel()
        assert.deepEqual(await f.json('POST', checks, { requestId }), { id })
      } finally {
        release.resolve()
      }
      const view = await until(
        () => f.json('GET', catalog),
        (v) => v.lastCheck?.id === id && v.lastCheck.state !== 'pending',
        'a verified local catalog',
        20_000,
      )
      assert.equal(view.lastCheck.state, 'complete', JSON.stringify(view.lastCheck))
      await drawer.getByText('summary', { exact: true }).waitFor()
      assert.deepEqual(view.changes, {
        added: ['count', 'reset', 'summary'],
        changed: [],
        removed: [],
      })
      assert.equal(
        view.tools.find((tool) => tool.name === 'count').definition.description.length >
          filePartBytes,
        true,
      )
      assert.equal(calls.filter((m) => m === 'initialize').length, 1)
      assert.ok(!calls.includes('tools/call'))
      assert.deepEqual(await f.json('POST', checks, { requestId }), { id })
      const { rows } = await f.ctx.database.pool.query(
        'SELECT permit,receipt FROM team_local_mcp_checks WHERE id=$1',
        [id],
      )
      assert.ok(rows[0].permit.claim.input.bytes > filePartBytes)
      assert.deepEqual(
        verifyLocalMcpCatalogResult(rows[0].permit, rows[0].receipt).map((t) => t.name),
        view.tools.map((t) => t.name),
      )
      assert.equal(
        (await fetch(new URL('/node/catalog-parts/' + id + '/result/0', serverOrigin))).status,
        404,
      )
      available = false
      const again = await f.json('POST', checks, { requestId: randomUUID() })
      const failed = await until(
        () => f.json('GET', catalog),
        (v) => v.lastCheck?.id === again.id && v.lastCheck.state === 'failed',
        'a failed recheck',
      )
      assert.equal(failed.verifiedAt, view.verifiedAt)
      assert.deepEqual(failed.tools, view.tools)
      assert.equal(calls.filter((m) => m === 'initialize').length, 1)
      const identity = {
        nodeId: view.nodeId,
        installation: view.localProgram.installation,
        digest: view.tools.find((t) => t.name === 'count').digest,
      }
      assert.equal(
        (
          await f.api('POST', employeeRoot + '/grants', {
            ...requested,
            mcp: { ...identity, digest: sha256('wrong') },
          })
        ).status,
        409,
      )
      await page.goto(
        f.base + '/#employees?' + new URLSearchParams({ team: team.id, employee: employee.id }),
        { waitUntil: 'domcontentloaded' },
      )
      await page.getByLabel('应用', { exact: true }).selectOption(app.id)
      await page.getByLabel('工具', { exact: true }).selectOption('count')
      await page.getByLabel('调用账号', { exact: true }).selectOption(account.id)
      const [granted] = await Promise.all([
        page.waitForResponse(
          (r) => r.url() === f.base + employeeRoot + '/grants' && r.request().method() === 'POST',
        ),
        page.getByRole('button', { name: '授予工具权限', exact: true }).click(),
      ])
      assert.equal(granted.status(), 200)
      assert.deepEqual(granted.request().postDataJSON(), { ...requested, mcp: identity })
      assert.equal((await f.api('POST', employeeRoot + '/tools/check', requested)).status, 200)
      assert.equal(
        (await f.api('POST', employeeRoot + '/tools/check', { ...requested, tool: 'reset' }))
          .status,
        403,
      )
      await f.json('POST', path + '/permissions', {
        ...command,
        previousRevision: 1,
        level: 'none',
        requestId: randomUUID(),
      })
      assert.equal((await f.api('POST', employeeRoot + '/tools/check', requested)).status, 409)
      const cleared = await f.json('GET', catalog)
      assert.equal(cleared.localProgram.ready, false)
      assert.equal(cleared.verifiedAt, null)
    },
  )
}
