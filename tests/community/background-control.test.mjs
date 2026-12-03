import { revealWorkbenchAccount } from './open-workbench-page.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { firefox } from 'playwright'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'an owner pause stops new background work, requests a safe stop, preserves review and survives a Worker restart',
  { timeout: 140000 },
  async (t) => {
    const { ctx, dir, base, api, json, endpoint, journal, pairing, closePeers } =
      await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const teamJournal = new NodeJournal(join(dir, 'team.sqlite'))
    const running = Promise.withResolvers(),
      stopping = Promise.withResolvers(),
      boundary = Promise.withResolvers()
    const finalizing = Promise.withResolvers(),
      lateAnswer = Promise.withResolvers()
    let browser,
      teamNode,
      assistant,
      peers = [],
      reads = 0,
      writes = 0,
      cursor = null
    const readerToken = randomUUID()
    const feed = createServer((req, res) => {
      if (req.headers.authorization !== 'Bearer ' + readerToken) {
        res.writeHead(401)
        res.end()
        return
      }
      reads++
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          format: 'teloa.changes/v1',
          batchKey: 'poll-' + reads,
          nextCursor: cursor,
          hasMore: false,
          coverage: null,
          gaps: [],
          items: [],
        }),
      )
    })
    feed.listen(0, '127.0.0.1')
    await once(feed, 'listening')
    closePeers(async () => {
      boundary.resolve()
      lateAnswer.resolve()
      try {
        await Promise.all([browser?.close(), teamNode?.stop(), assistant?.stop()])
        await Promise.all(peers)
      } finally {
        feed.closeAllConnections()
        await new Promise((done) => feed.close(done))
        teamJournal.close()
        await worker.close()
      }
    })
    const team = await recordTeam(json, '暂停联验团队'),
      root = '/api/teams/' + team.id,
      employee = team.employees[0],
      owner = await json('GET', '/api/session')
    const pair = await json('POST', '/api/nodes', {
      teamId: team.id,
      nodeKey: publicIdentity(teamJournal.key),
    })
    const attempts = []
    teamNode = new TeloaNode(teamJournal, pair, async (turn) => {
      const context = JSON.parse(turn.text.split('\nWork context: ')[1]),
        key = context.source.externalId
      attempts.push(key)
      if (key === 'already-running') {
        running.resolve()
        await new Promise((done) => turn.signal.addEventListener('abort', done, { once: true }))
        stopping.resolve()
        await boundary.promise
        turn.signal.throwIfAborted()
      }
      if (key === 'late-complete') {
        finalizing.resolve()
        await lateAnswer.promise
        turn.onUsage({ input: 8, output: 3 })
      }
      return JSON.stringify({
        action: 'submit',
        report: {
          title: key,
          body: '合成摘要。',
          basis: context.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    assistant = new TeloaNode(journal, pairing, async () => 'Ordinary chat remains available.', {
      write: async () => {
        writes++
      },
      inspect: async (p) => (writes ? 'synthetic-' + p.operationId : undefined),
    })
    for (const node of [teamNode, assistant]) {
      const ready = Promise.withResolvers()
      peers.push(node.connect(endpoint, ready.resolve))
      await ready.promise
    }
    const account = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'account',
      name: '分析账号',
      settings: { principal: 'analyst', secret: { mode: 'none' } },
    })
    const model = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'model',
      name: '合成模型',
      settings: {
        provider: 'openai-compatible',
        model: 'synthetic',
        url: 'http://127.0.0.1:9/v1',
        secret: { mode: 'none' },
      },
    })
    for (const [type, reference] of [
      ['account', account.id],
      ['model', model.id],
    ])
      await json('PUT', root + '/resources/' + employee.resourceId + '/bindings', {
        type,
        reference,
      })
    await json('PUT', root + '/resources/' + employee.resourceId + '/enabled', { enabled: true })
    const credential = await json('POST', '/api/credentials', {
      teamId: team.id,
      name: '合成读取凭据',
      value: readerToken,
    })
    const address = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'connection',
      name: '合成回查服务',
      settings: {
        url: 'http://127.0.0.1:' + feed.address().port + '/history',
        secret: { mode: 'none' },
      },
    })
    const reader = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'collector',
      name: '只读账号',
      settings: {
        principal: 'reader',
        readOnly: true,
        secret: { mode: 'platform', credentialId: credential.id },
      },
    })
    const source = await json('POST', root + '/sources', {
      requestId: randomUUID(),
      name: '合成回查来源',
      definitionId: team.resources.find((r) => r.resource.kind === 'data-source').id,
      connectionId: address.id,
      collectorId: reader.id,
      target: { kind: 'platform' },
    })
    const plan = team.resources.find((r) => r.resource.kind === 'plan'),
      recordType = team.resources.find((r) => r.resource.kind === 'record-type')
    await json('POST', root + '/employees/' + employee.id + '/record-grants', {
      recordTypeId: recordType.id,
      sourceId: source.id,
      evidence: true,
    })
    const sourcePath = root + '/sources/' + source.id
    async function publish(key) {
      const at = new Date().toISOString()
      const receipt = await ctx.businessRecords.commitPage(
        owner,
        team.id,
        source.id,
        source.ruleId,
        { kind: 'platform' },
        {
          batchKey: key,
          cursor,
          nextCursor: key,
          coverage: null,
          gaps: [],
          readings: [
            {
              eventKey: key,
              externalId: key,
              revision: '1',
              order: '1',
              occurredAt: at,
              withdrawn: false,
              fields: { title: key, status: 'open', severity: 'high' },
            },
          ],
        },
      )
      cursor = key
      return json('GET', sourcePath + '/facts/' + receipt.factIds[0])
    }
    const assign = (f) =>
      json('POST', root + '/assignments', {
        requestId: randomUUID(),
        action: 'assign',
        planId: plan.id,
        factId: f.id,
      })
    const first = await assign(await publish('already-running'))
    await running.promise
    const policy = '/api/background-control',
      read = () => json('GET', policy)
    browser = await firefox.launch()
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1360, height: 900 },
    })
    const page = await context.newPage()
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await json('PUT', root + '/resources/' + plan.id + '/enabled', { enabled: true })
    const header = page.locator('[data-guest-workbench] > div > header').first()
    const avatar = await revealWorkbenchAccount(page)
    assert.equal(await header.getByRole('button', { name: '账号', exact: true }).count(), 0)
    const pause = page.getByRole('menuitem', { name: '暂停后台工作', exact: true })
    const resume = header.getByRole('button', { name: '恢复后台工作', exact: true })
    const before = await read()
    assert.equal(await header.getByRole('button', { name: '暂停后台工作', exact: true }).count(), 0)
    assert.equal(await pause.count(), 0)
    await avatar.press('Enter')
    await pause.waitFor()
    await page.keyboard.press('Escape')
    await pause.waitFor({ state: 'hidden' })
    assert.ok(await avatar.evaluate((button) => button.ownerDocument.activeElement === button))
    assert.equal((await read()).version, before.version)

    const mobile = await context.newPage()
    await mobile.setViewportSize({ width: 390, height: 844 })
    await mobile.goto(base + '/#settings?section=general', { waitUntil: 'domcontentloaded' })
    const mobileResume = mobile
      .locator('header')
      .getByRole('button', { name: '恢复后台工作', exact: true })
    await mobile.getByRole('button', { name: '展开导航', exact: true }).waitFor()
    assert.equal(
      await mobile.locator('header').getByRole('button', { name: '账号', exact: true }).count(),
      0,
    )
    assert.equal(await mobileResume.count(), 0)
    const policyUrl = (url) => url.pathname === policy
    let unconfirmed
    await page.route(policyUrl, (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      unconfirmed = route.request().postDataJSON()
      return route.fulfill({ status: 503, json: {} })
    })
    await avatar.click()
    await pause.click()
    const failed = page.getByRole('alert').filter({ hasText: '未能确认后台状态' })
    await failed.waitFor()
    assert.equal(await resume.count(), 0)
    assert.equal((await read()).version, before.version)
    await page.unroute(policyUrl)
    const accepted = page.waitForRequest(
      (req) => req.url().endsWith(policy) && req.method() === 'POST',
    )
    await avatar.click()
    await pause.click()
    await pause.waitFor({ state: 'hidden' })
    const command = (await accepted).postDataJSON()
    assert.deepEqual(command, unconfirmed)
    await failed.waitFor({ state: 'hidden' })
    const paused = await until(read, (s) => s.paused, 'owner switch')
    assert.equal(paused.modelCalls, 1)
    await stopping.promise
    await header
      .getByRole('status')
      .filter({ hasText: /正在暂停，1 项仍在运行/ })
      .waitFor()
    await resume.waitFor()
    await mobileResume.waitFor()
    await mobileResume.getByText('恢复', { exact: true }).waitFor()
    assert.equal((await json('POST', policy, command)).version, paused.version)
    assert.equal((await api('POST', policy, { ...command, action: 'resume' })).status, 409)
    assert.equal((await api('POST', policy, command, '')).status, 401)
    let sawStopped = false
    await page.route(policyUrl, async (route) => {
      const response = await route.fetch()
      const status = await response.json()
      if (status.paused && status.modelCalls === 0) {
        sawStopped = true
        await delay(2200)
      }
      await route.fulfill({ response }).catch(() => {})
    })
    // Overlap the Worker's turn check and the Node's durable stop receipt at their real lock boundary.
    await ctx.database.transaction(async (scheduler) => {
      await scheduler.query("SET LOCAL deadlock_timeout='10s'")
      const locked = await scheduler.query(
        'SELECT u.id FROM work_tasks t JOIN work_turns u ON u.task_id=t.id WHERE t.id=$1 FOR NO KEY UPDATE OF t,u',
        [first.taskId],
      )
      assert.equal(locked.rowCount, 1)
      boundary.resolve()
      await until(
        async () =>
          (
            await ctx.database.pool.query(
              "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) AND starts_with(query,'SELECT u.*,a.brief_id FROM work_turns')",
              [scheduler.processID],
            )
          ).rowCount,
        Boolean,
        'original stop receipt waiting for the Worker turn check',
        10000,
      )
      await scheduler.query('UPDATE executions SET workflow_run_id=workflow_run_id WHERE id=$1', [
        locked.rows[0].id,
      ])
    })
    await until(read, (s) => s.modelCalls === 0, 'original model confirmed stopped')
    await page.getByText('后台工作已暂停', { exact: true }).waitFor({ timeout: 13000 })
    await page.unroute(policyUrl)
    assert.equal(sawStopped, true)
    const interrupted = await json('GET', root + '/assignments/' + first.taskId + '/runs')
    assert.equal(interrupted.turns[0].reason, 'pause_acknowledged')
    assert.equal(interrupted.issued, 1)
    const stored = await ctx.database.pool.query(
      "SELECT v.seq FROM execution_events v JOIN work_turns u ON u.execution_id=v.execution_id WHERE u.task_id=$1 AND v.payload->'data'->>'kind'='cancelled'",
      [first.taskId],
    )
    assert.equal(stored.rowCount, 1)
    assert.equal(attempts.filter((key) => key === 'already-running').length, 1)
    const second = await assign(await publish('explicitly-queued'))
    const pausedFact = await publish('while-paused')
    const rule = sourcePath + '/rules/' + source.ruleId
    const schedule = await json('PUT', rule + '/schedule', {
      enabled: true,
      expectedRevision: 0,
      everySeconds: 3600,
    })
    assert.equal(
      await ctx.sourceCollection.schedules.fire(
        source.ruleId,
        schedule.revision,
        'synthetic-hold',
        'synthetic-hold-run',
      ),
      'skipped',
    )
    assert.equal(reads, 0)
    await json('POST', rule + '/sync', {})
    assert.equal(reads, 1)
    const identity = {
      tool: 'synthetic',
      action: 'write',
      target: 'external-case',
      account: 'functional-test',
    }
    const grant = await json('POST', '/api/tool-grants', {
      ...identity,
      environmentId: pairing.binding.environmentId,
    })
    const conversation = (await json('POST', '/conversations/assistant', {})).id
    const work = await json('POST', '/conversations/' + conversation + '/work', {
      title: '已批准的合成操作',
      requestId: randomUUID(),
      grantId: grant.id,
      parameters: { value: 1 },
    })
    await json('POST', '/api/approvals/' + work.approvalId + '/decisions', {
      decision: 'approved',
      digest: work.digest,
    })
    await page.locator('[data-composer-input]').fill('A synthetic ordinary conversation')
    await page.locator('[data-composer-input]').press('Enter')
    await page.getByText('Ordinary chat remains available.', { exact: true }).last().waitFor()
    await worker.stopWorker()
    worker.startWorker()
    await delay(600)
    assert.equal((await read()).paused, true)
    assert.deepEqual(attempts, ['already-running'])
    assert.equal(writes, 0)
    assert.equal((await json('GET', root + '/assignments/' + second.taskId + '/runs')).issued, 0)
    assert.equal(
      (
        await ctx.database.pool.query(
          'SELECT outcome FROM work_plan_inputs WHERE plan_id=$1 AND fact_id=$2',
          [plan.id, pausedFact.id],
        )
      ).rowCount,
      0,
    )
    await mobileResume.click()
    await resume.waitFor({ state: 'hidden' })
    await until(
      () => json('GET', root + '/assignments/' + second.taskId + '/delivery'),
      (d) => d.versions.length === 1,
      'queued work continued once',
    )
    await until(
      () => json('GET', '/api/approvals/' + work.approvalId),
      (r) => r.receipt === 'synthetic-' + work.operationId,
      'approved write after owner resumed',
    )
    const held = await until(
      () =>
        ctx.database.pool.query(
          'SELECT outcome,reason FROM work_plan_inputs WHERE plan_id=$1 AND fact_id=$2',
          [plan.id, pausedFact.id],
        ),
      (q) => q.rowCount === 1,
      'paused history reviewed',
    )
    assert.equal(held.rows[0].outcome, 'optional')
    assert.equal(held.rows[0].reason, 'workspace_was_paused')
    assert.equal(writes, 1)
    assert.deepEqual(attempts, ['already-running', 'explicitly-queued'])
    assert.equal(
      await ctx.sourceCollection.schedules.fire(
        source.ruleId,
        schedule.revision,
        'synthetic-resume',
        'synthetic-resume-run',
      ),
      'queued',
    )
    await until(
      () => reads,
      (n) => n === 2,
      'recurring history read resumed',
    )
    const late = await assign(await publish('late-complete'))
    await finalizing.promise
    await (await revealWorkbenchAccount(mobile)).click()
    await mobile.getByRole('menuitem', { name: '暂停后台工作', exact: true }).click()
    await until(
      () =>
        ctx.database.pool.query('SELECT stop_requested_at FROM work_turns WHERE task_id=$1', [
          late.taskId,
        ]),
      (r) => r.rows.some((v) => v.stop_requested_at),
      'safe-stop requested on finalizing turn',
    )
    lateAnswer.resolve()
    const pending = await until(
      () => json('GET', root + '/assignments/' + late.taskId + '/runs'),
      (r) => r.turns.some((v) => v.status === 'received'),
      'completed output kept while paused',
    )
    assert.equal(pending.turns[0].usage.input, 8)
    assert.equal(
      (await json('GET', root + '/assignments/' + late.taskId + '/delivery')).versions.length,
      0,
    )
    await resume.click()
    await mobileResume.waitFor({ state: 'hidden' })
    assert.equal(await header.getByRole('status').count(), 0)
    await until(
      () => json('GET', root + '/assignments/' + late.taskId + '/delivery'),
      (d) => d.versions.length === 1,
      'preserved output published',
    )
    assert.equal(attempts.filter((k) => k === 'late-complete').length, 1)
  },
)
