import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { answerMatchesTurn } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

test(
  'a recipient asks for evidence on its own turn and a concurrent supplement resumes only the original task',
  { timeout: 120000 },
  async (t) => {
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
    let browser, worker, node, connected
    closePeers(async () => {
      secondCanAnswer.resolve()
      abort.abort()
      await connected?.catch(() => {})
      await browser?.close()
      await node?.stop()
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
    const { fact, sourceTask, send, main, privateFile } = await sourceReport(ctx, json, a)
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
    const ready = Promise.withResolvers()
    connected = node.connect(endpoint, ready.resolve, abort.signal)
    void connected.catch(() => {})
    await Promise.race([
      ready.promise,
      connected.then(() => {
        throw Error('Node closed before admission')
      }),
    ])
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
    browser = await firefox.launch()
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
      share: { factId: fact.id, evidence: [privateFile] },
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
    assert.deepEqual(seen[2], ['准许交接的材料', '原团队的其他材料'])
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
  },
)
