import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { answerMatchesTurn } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { listenForWork } from './background/listening-worker.mjs'
import { until } from './compose-project.mjs'

function requestMaterial(direction) {
  return async (t) => {
    const { ctx, json, api, base, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const a = await recordTeam(json, '派出方'),
      b = await recordTeam(json, '接手方')
    const journal = new NodeJournal(':memory:'),
      abort = new AbortController(),
      peers = [],
      secondCanAnswer = Promise.withResolvers()
    let browser, worker, node, connected, listener
    closePeers(async () => {
      secondCanAnswer.resolve()
      abort.abort()
      await connected?.catch(() => {})
      await browser?.close()
      await node?.stop()
      await listener?.close()
      for (const peer of peers) await peer.stop()
      await worker?.close()
      journal.close()
    })
    peers.push((await activateTeamEmployee(json, a, endpoint)).peer)
    const binding = await activateTeamEmployee(json, b, endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'synthetic',
      url: 'http://127.0.0.1:9/v1',
      secret: { mode: 'none' },
    })
    await binding.peer.stop()
    const reportBody = direction === 'listener' ? '例'.repeat(61000) : '合成材料正文'.repeat(8000)
    const { fact, sourceTask, send, main, privateFile, submitted } = await sourceReport(
      ctx,
      json,
      a,
      reportBody,
      direction === 'listener' ? '数'.repeat(30000) : undefined,
    )
    const handoff = await send(sourceTask + '/handoffs', {
      employeeId: b.employees[0].id,
      title: '同一项补证',
      goal: '核验原始读数',
      criteria: '按证据作答',
      share: { factId: fact.id, fields: ['severity'] },
    })
    const path = '/api/handoffs/' + handoff.id,
      child = '/api/teams/' + b.id + '/assignments/' + handoff.childTask
    const seen = []
    node = new TeloaNode(journal, binding.pairing, async (turn) => {
      const c = JSON.parse(turn.text.split('\nWork context: ')[1])
      const files = await Promise.all((turn.sharedFiles ?? []).map((f) => readFile(f.path, 'utf8')))
      seen.push(files)
      assert.equal(c.handoff.whenMaterialIsMissing.handoffId, handoff.id)
      const ask = {
        action: 'request-handoff-material',
        handoffId: handoff.id,
        reason: '请提供第二份合成材料。',
      }
      assert.equal(answerMatchesTurn(ask, 'submit', null, randomUUID()), false)
      assert.equal(answerMatchesTurn(ask, 'review', null, handoff.id), false)
      if (seen.length === 1) return JSON.stringify(ask)
      if (seen.length === 2) {
        await secondCanAnswer.promise
        return JSON.stringify(ask)
      }
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '两份材料已到',
          body: '双方共享的两份文件均已核对。',
          basis: c.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    let callbacks = 0,
      partWrites = 0
    if (direction === 'listener') {
      const fetchFromPlatform = globalThis.fetch
      t.mock.method(globalThis, 'fetch', (url, init) => {
        const { origin, pathname } = new URL(url)
        if (origin === base && pathname.startsWith('/node/')) {
          callbacks++
          throw Error('Team has no route to platform')
        }
        if (init?.method === 'PUT' && pathname.startsWith('/node/file-parts/')) partWrites++
        return fetchFromPlatform(url, init)
      })
      listener = await listenForWork(json, node, binding.pairing.binding.nodeId)
      assert.equal(ctx.nodes.supportsHandoffFiles(binding.pairing.binding.nodeId), true)
      assert.equal(ctx.nodes.supportsMaterialRequests(binding.pairing.binding.nodeId), true)
    } else {
      const ready = Promise.withResolvers()
      connected = node.connect(endpoint, ready.resolve, abort.signal)
      void connected.catch(() => {})
      await Promise.race([
        ready.promise,
        connected.then(() => {
          throw Error('Node closed before admission')
        }),
      ])
    }
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const attention = await until(
      () => json('GET', '/workbench/attention'),
      (r) => r.items.some((i) => i.sourceKind === 'handoff-material'),
      'material request for sender',
    )
    assert.equal(
      attention.items.find((i) => i.sourceKind === 'handoff-material').taskId,
      handoff.sourceTask,
    )
    assert.equal((await json('GET', child)).state, 'waiting')
    assert.equal(
      (
        await api('POST', child + '/control', {
          requestId: randomUUID(),
          action: 'resume',
          reason: '尚无补充材料',
        })
      ).status,
      409,
    )
    assert.equal(
      (
        await api('POST', path + '/supplements', {
          requestId: randomUUID(),
          expectedRevision: 1,
          reason: '空的补充',
          share: {},
        })
      ).status,
      422,
    )
    browser = await launchLoopbackFirefox()
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(12000)
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.goto(base + '/#attention')
    const link = page.locator('a[href*="handoff=' + handoff.id + '"]')
    await link.first().click()
    const reader = page.getByRole('dialog')
    await reader.getByText(/请提供第二份合成材料/).waitFor()
    await reader.getByRole('button', { name: '补充材料', exact: true }).click()
    await reader.locator('textarea').fill('附上第一份材料')
    await reader.getByRole('checkbox', { name: /准许交接的材料/ }).check()
    await reader.getByRole('button', { name: '补充材料', exact: true }).click()
    await until(
      () => seen.length,
      (n) => n === 2,
      'second recipient turn',
      25000,
    )
    assert.deepEqual(seen, [[], ['准许交接的材料']])
    assert.equal((await json('GET', '/workbench/attention')).pending, 0)
    const more = {
      requestId: randomUUID(),
      expectedRevision: 2,
      reason: '补充核验期间收到第二份',
      share: {
        factId: fact.id,
        evidence: [privateFile],
        ...(direction === 'listener' ? { fields: ['summary'] } : {}),
        report: { id: submitted.reportId, version: 1, includeBody: true },
      },
    }
    const [one, two] = await Promise.all([
      json('POST', path + '/supplements', more),
      json('POST', path + '/supplements', more),
    ])
    assert.deepEqual(one, two)
    secondCanAnswer.resolve()
    await until(
      () => json('GET', child),
      (task) => task.state === 'awaiting-review',
      'report after both files',
    )
    assert.equal(seen[2].length, 3)
    assert.ok(seen[2].includes('准许交接的材料'))
    assert.ok(seen[2].includes('原团队的其他材料'))
    assert.equal(JSON.parse(seen[2].find((text) => text.startsWith('{'))).report.body, reportBody)
    assert.equal(seen.length, 3)
    assert.deepEqual(
      (await json('GET', path)).materials.flatMap((m) => m.files.map((f) => f.id)),
      [main.id, privateFile.id],
    )
    assert.equal((await json('GET', sourceTask)).state, 'waiting')
    const remaining = await json('GET', '/workbench/attention')
    assert.deepEqual(
      remaining.items.map((i) => i.sourceKind),
      ['work-report'],
    )
    const runs = '/api/work/tasks/' + handoff.childTask + '/executions'
    if (direction === 'listener') {
      // Keep the actual three issued inputs and their files; simulate a clock step back on the last input.
      const inputs = (
        await ctx.database.pool.query(
          'SELECT m.id FROM executions e JOIN conversation_messages m ON m.id=e.input_id WHERE e.task_id=$1 ORDER BY m.sequence',
          [handoff.childTask],
        )
      ).rows
      assert.equal(inputs.length, 3)
      await ctx.database.pool.query(
        `UPDATE conversation_messages SET created_at=CASE id WHEN $2 THEN '2026-01-01 00:02:00+00'::timestamptz
          WHEN $3 THEN '2026-01-01 00:01:00+00'::timestamptz ELSE '2026-01-01 00:00:00+00'::timestamptz END WHERE id=ANY($1::uuid[])`,
        [inputs.map((row) => row.id), inputs[1].id, inputs[2].id],
      )
    }
    const [latest, earlier, first] = (await json('GET', runs)).items
    const config = (r) => runs + '/' + r.id + '/configuration'
    const fileRoute = (r, file) =>
      [config(r), 'files', file.editionId, file.kind, file.id].join('/')
    assert.deepEqual((await json('GET', config(first))).files, [])
    assert.deepEqual(
      (await json('GET', config(earlier))).files.map((r) => r.id),
      [main.id],
    )
    const files = (await json('GET', config(latest))).files
    assert.equal(files.length, 3)
    const directory = await json('GET', '/api/work/tasks?team=' + b.id)
    assert.equal(
      directory.items.find((row) => row.id === handoff.childTask)?.executionId,
      latest.id,
    )
    assert.deepEqual(
      (await json('GET', runs + '?before=' + latest.id)).items.map((row) => row.id),
      [earlier.id, first.id],
    )
    const shared = files.find((r) => r.id === main.id)
    const archive = files.find((r) => r.kind === 'material')
    assert.ok(archive.bytes > 96 * 1024)
    assert.equal((await json('GET', fileRoute(latest, archive))).report.body, reportBody)
    assert.equal((await api('GET', fileRoute(earlier, archive))).status, 404)
    const [history] = await Promise.all([
      page.waitForResponse((response) => response.url() === base + runs && response.ok()),
      page.goto(base + '/#tasks?item=' + handoff.childTask + '&section=executions', {
        waitUntil: 'domcontentloaded',
      }),
    ])
    assert.ok((await history.json()).items.some((run) => run.id === latest.id))
    await page.locator('[data-execution-id="' + latest.id + '"]').click()
    const input = page.locator('[data-run-input]')
    const attachment = input.getByRole('link', { name: shared.title, exact: true })
    await attachment.waitFor()
    assert.equal(await input.locator('details').evaluate((el) => el.open), false)
    const downloading = page.waitForEvent('download')
    await attachment.focus()
    await attachment.press('Enter')
    const file = await downloading
    assert.equal(file.suggestedFilename(), shared.title)
    assert.equal(await readFile(await file.path(), 'utf8'), '准许交接的材料')
    await send(path + '/changes', {
      expectedRevision: one.revision,
      reason: '收回第一份材料',
      action: { kind: 'withdraw-file', editionId: shared.editionId, evidenceId: shared.id },
    })
    await attachment.waitFor({ state: 'detached' })
    assert.equal((await api('GET', fileRoute(latest, shared))).status, 404)
    assert.deepEqual((await json('GET', config(earlier))).files, [])
    assert.ok((await json('GET', config(latest))).files.some((f) => f.id === privateFile.id))
    const withdrawn = await json('GET', path)
    await send(path + '/changes', {
      expectedRevision: withdrawn.handoff.revision,
      reason: '收回第二次补交',
      action: { kind: 'withdraw-edition', editionId: archive.editionId },
    })
    assert.equal((await api('GET', fileRoute(latest, archive))).status, 404)
    assert.deepEqual((await json('GET', config(latest))).files, [])
    assert.equal(seen.length, 3)
    if (direction === 'listener') {
      assert.equal(callbacks, 0)
      assert.ok(
        partWrites >= 5,
        'expected two parts for the selected report and the authorized evidence files',
      )
    }
  }
}

test(
  'a recipient asks for evidence on its own turn and a concurrent supplement resumes only the original task',
  { timeout: 120000 },
  requestMaterial('dial'),
)
test(
  'a listening team requests missing handoff evidence and reads the selected editions in its original task',
  { timeout: 120000 },
  requestMaterial('listener'),
)

test(
  'withdrawing an issued handoff edition between parts keeps its incomplete file out of the receiving employee run',
  { timeout: 90000 },
  async (t) => {
    let phase = 'starting the database and platform'
    t.after(() => {
      if (phase) t.diagnostic('Handoff check ended while ' + phase)
    })
    const f = await protocolFixture(t, { pairAssistant: false })
    phase = 'preparing the sender and receiver'
    const sender = await recordTeam(f.json, '来源团队'),
      target = await recordTeam(f.json, '接收团队')
    const journal = new NodeJournal(':memory:')
    let senderPeer, targetPeer, node, listener, worker
    f.closePeers(async () => {
      await node?.stop()
      await listener?.close()
      await senderPeer?.stop()
      await targetPeer?.stop()
      await worker?.close()
      journal.close()
    })
    senderPeer = (await activateTeamEmployee(f.json, sender, f.endpoint)).peer
    const enabled = await activateTeamEmployee(f.json, target, f.endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'fixture',
      url: 'http://127.0.0.1:9/v1',
      secret: { mode: 'none' },
    })
    targetPeer = enabled.peer
    await targetPeer.stop()
    phase = 'publishing the report and preparing the handoff'
    const report = await sourceReport(f.ctx, f.json, sender, '份'.repeat(61000), '量'.repeat(30000))
    const handoff = await report.send(report.sourceTask + '/handoffs', {
      employeeId: target.employees[0].id,
      title: '按所选内容复核',
      goal: '核对共享的一版报告',
      criteria: '交回核对结果',
      share: {
        factId: report.fact.id,
        fields: ['summary'],
        report: { id: report.submitted.reportId, version: 1, includeBody: true },
      },
    })
    const path = '/api/handoffs/' + handoff.id
    const before = await f.json('GET', path)
    const edition = before.materials[0].id
    const fetchFromPlatform = globalThis.fetch,
      delivered = []
    let calls = 0,
      withdrawn = false
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      const { origin, pathname } = new URL(url)
      if (origin === f.base && pathname.startsWith('/node/turns/')) throw Error('No return route')
      const response = await fetchFromPlatform(url, init)
      if (init?.method === 'PUT' && pathname.startsWith('/node/file-parts/')) {
        delivered.push(Buffer.byteLength(init.body))
        if (delivered.length === 1) {
          assert.equal(response.status, 204)
          phase = 'withdrawing the edition after receiving the first part'
          await report.send(path + '/changes', {
            expectedRevision: before.handoff.revision,
            reason: '收回这版报告',
            action: { kind: 'withdraw-edition', editionId: edition },
          })
          withdrawn = true
          phase = 'waiting for the receiving turn to reject the withdrawn edition'
        }
      }
      return response
    })
    node = new TeloaNode(journal, enabled.pairing, async () => {
      calls++
      throw Error('A revoked edition reached the employee')
    })
    phase = 'connecting the receiving Node and starting the Worker'
    listener = await listenForWork(f.json, node, enabled.pairing.binding.nodeId)
    worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    const task = '/api/teams/' + target.id + '/assignments/' + handoff.childTask
    if (!delivered.length) phase = 'waiting for the first transfer part'
    await until(
      () => f.json('GET', task + '/runs'),
      (r) => withdrawn && r.turns.some((turn) => turn.reason !== null && turn.reason !== undefined),
      'original receiving turn records an unavailable shared edition',
      35000,
    )
    phase = 'checking the original task and handoff records'
    assert.deepEqual(delivered, [256 * 1024])
    assert.equal(calls, 0)
    assert.equal((await f.json('GET', task + '/delivery')).versions.length, 0)
    assert.deepEqual(
      (await f.json('GET', path)).materials.map((e) => e.id),
      [],
    )
    phase = ''
  },
)
