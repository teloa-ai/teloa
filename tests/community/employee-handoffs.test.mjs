import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { answerMatchesTurn } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import {
  recordTeam,
  recordSource,
  publishRecords,
  activateTeamEmployee,
  officialTeam,
} from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { listenForWork } from './background/listening-worker.mjs'
import { until } from './compose-project.mjs'

async function runNode(env, team, driver, stops, direction) {
  const journal = new NodeJournal(':memory:'),
    abort = new AbortController()
  const member = await activateTeamEmployee(env.json, team, env.endpoint, journal.key, {
    provider: 'openai-compatible',
    model: 'synthetic',
    url: 'http://127.0.0.1:9/v1',
    secret: { mode: 'none' },
  })
  await member.peer.stop()
  const node = new TeloaNode(journal, member.pairing, async (turn) =>
    JSON.stringify(await driver(JSON.parse(turn.text.split('\nWork context: ')[1]))),
  )
  if (direction === 'listener') {
    const listener = await listenForWork(env.json, node, member.pairing.binding.nodeId)
    stops.push(async () => {
      await node.stop()
      await listener.close()
      journal.close()
    })
    assert.equal(env.ctx.nodes.supportsEmployeeHandoffs(member.pairing.binding.nodeId), true)
    return
  }
  const ready = Promise.withResolvers()
  const connected = node.connect(env.endpoint, ready.resolve, abort.signal)
  void connected.catch(() => {})
  stops.push(async () => {
    abort.abort()
    await connected.catch(() => {})
    await node.stop()
    journal.close()
  })
  await Promise.race([
    ready.promise,
    connected.then(() => {
      throw Error('team node closed before pairing')
    }),
  ])
}

function ref(resource) {
  const { source, kind, key, version } = resource
  return { source, kind, key, version }
}
const submit = (c, body) => ({
  action: 'submit',
  report: { title: c.work, body, basis: c.source.basis, evidence: [], gaps: [] },
})

function delegateWork(direction) {
  return async (t) => {
    const env = await protocolFixture(t, { pairAssistant: false }),
      { ctx, json, api } = env
    let callbacks = 0
    if (direction === 'listener') {
      const fetchFromPlatform = globalThis.fetch
      t.mock.method(globalThis, 'fetch', (url, init) => {
        const { origin, pathname } = new URL(url)
        if (origin === env.base && pathname.startsWith('/node/turns/')) {
          callbacks++
          throw Error('Both teams are listening')
        }
        return fetchFromPlatform(url, init)
      })
    }
    const pack = { ...officialTeam, version: '1.1.0' },
      a = await recordTeam(json, '派出方', pack),
      b = await recordTeam(json, '接收方', pack)
    const stops = [],
      seenA = [],
      seenB = []
    let worker, browser
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    env.closePeers(async () => {
      await browser?.close()
      for (const stop of stops) await stop()
      await worker?.close()
    })
    const root = '/api/teams/' + a.id,
      rules = root + '/handoff-rules/review',
      send = (path, input) => json('POST', path, { requestId: randomUUID(), ...input })
    const privateTitle = '仅原任务的未共享内容',
      flight = Promise.withResolvers(),
      release = Promise.withResolvers()
    await runNode(
      env,
      a,
      async (c) => {
        seenA.push(c)
        if (c.purpose === 'review') {
          assert.equal(c.employeeId, a.employees[0].id)
          return {
            action: 'review',
            decision: c.previous.version === 1 ? 'return' : 'accept',
            reason: '已按本次提交版本核对',
          }
        }
        if (c.returnedHandoffs?.length)
          return submit(
            c,
            '原员工继续办理：' +
              (c.returnedHandoffs[0].report?.body ?? c.returnedHandoffs[0].status),
          )
        if (c.source.externalId === 'synthetic-5') {
          flight.resolve()
          await release.promise
        }
        const offer = c.teamHandoffs.rules.find((r) => r.key === 'review')
        return {
          action: 'request-team-handoff',
          taskId: c.teamHandoffs.taskId,
          target: offer
            ? { kind: 'rule', key: offer.key, revision: offer.revision }
            : {
                kind: 'request',
                recipient: '另一个复核团队',
                title: '规则外复核',
                goal: '由本人选择接收方',
                criteria: '说明结论',
              },
          share: {
            factId: c.source.basis.factId,
            fields: c.source.externalId === 'synthetic-3' ? ['severity', 'title'] : ['severity'],
          },
        }
      },
      stops,
      direction,
    )
    await runNode(
      env,
      b,
      async (c) => {
        seenB.push(c)
        if (c.purpose === 'review')
          return { action: 'review', decision: 'accept', reason: '在独立回合核对此版' }
        return submit(c, c.previous ? '返回第二版复核意见' : '返回第一版复核意见')
      },
      stops,
      direction,
    )
    const author = ref(a.resources.find((r) => r.id === a.employees[0].resourceId).resource)
    const resource = ref(a.resources.find((r) => r.resource.kind === 'record-type').resource)
    const recipient = ref(b.resources.find((r) => r.id === b.employees[0].resourceId).resource)
    const definition = {
      key: 'review',
      title: '固定交接标题',
      description: '只按勾选的材料核对',
      criteria: '说明核对依据',
      sender: author,
      target: { team: { source: pack.source, key: pack.key }, employee: recipient },
      when: {
        recordType: resource,
        conditions: [{ field: 'severity', operator: 'eq', value: 'high' }],
      },
      sharing: { fields: ['severity'], report: 'none', evidence: false },
      reviewer: 'sender',
    }
    await send(rules, { expectedRevision: 0, definition })
    await send(rules + '/binding', { expectedRevision: 1, employeeId: b.employees[0].id })
    const source = await recordSource(json, a, '合成来源'),
      [high, low, next, extra, noTarget, changed] = await publishRecords(
        ctx,
        json,
        a,
        source,
        ['high', 'low', 'high', 'high', 'high', 'high'].map((severity, i) => ({
          externalId: 'synthetic-' + i,
          fields: { severity, title: privateTitle, status: 'open' },
        })),
      )
    const grantPath = root + '/employees/' + a.employees[0].id + '/record-grants'
    const grant = await json('POST', grantPath, {
      recordTypeId: high.recordTypeId,
      sourceId: source.id,
      evidence: true,
    })
    const start = (fact) =>
      send(root + '/assignments', {
        action: 'assign',
        planId: a.resources.find((r) => r.resource.kind === 'plan').id,
        factId: fact.id,
      })
    const path = (id) => root + '/assignments/' + id
    const first = await start(high)
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    await until(
      () => json('GET', path(first.taskId)),
      (x) => x.state === 'awaiting-review',
      'returned work at original task',
    )
    const [h] = (await json('GET', path(first.taskId) + '/handoffs')).items
    assert.equal(h.senderId, a.employees[0].id)
    const child = '/api/teams/' + b.id + '/assignments/' + h.childTask
    assert.deepEqual((await json('GET', child)).reviewer, {
      kind: 'employee',
      employeeId: a.employees[0].id,
    })
    assert.equal((await json('GET', child + '/delivery/versions/2')).status, 'accepted')
    assert.equal(
      (await json('GET', path(first.taskId) + '/delivery/versions/1')).report.body,
      '原员工继续办理：返回第二版复核意见',
    )
    assert.deepEqual(
      seenA.map((c) => c.purpose),
      ['submit', 'review', 'review', 'submit'],
    )
    assert.deepEqual(
      seenB.map((c) => c.purpose),
      ['submit', 'submit'],
    )
    for (const c of seenB) {
      assert.equal(c.employeeId, b.employees[0].id)
      assert.deepEqual(c.handoff.editions[0].fields, { severity: 'high' })
      assert.ok(!JSON.stringify(c).includes(privateTitle))
    }
    assert.equal(
      (await json('GET', child + '/runs')).turns.filter(
        (run) => run.employeeId === a.employees[0].id,
      ).length,
      2,
    )
    const reviewPlace = (
      await ctx.database.pool.query(
        `SELECT w.environment_id, e.environment_id AS "senderEnvironment" FROM work_review_places w
           JOIN team_environments e ON e.team_id=w.team_id WHERE w.task_id=$1 AND w.team_id=$2`,
        [h.childTask, a.id],
      )
    ).rows[0]
    assert.ok(reviewPlace?.environment_id)
    assert.equal(reviewPlace.environment_id, reviewPlace.senderEnvironment)
    const outside = await start(low)
    const attention = await until(
      () => json('GET', '/workbench/attention'),
      (x) =>
        x.items.some((i) => i.taskId === outside.taskId && i.sourceKind === 'employee-handoff'),
      'owner one-time decision',
    )
    const intent = attention.items.find(
      (i) => i.taskId === outside.taskId && i.sourceKind === 'employee-handoff',
    )
    const pending = '/api/handoff-proposals/' + intent.sourceId
    assert.equal((await api('GET', pending, undefined, '')).status, 401)
    assert.equal((await json('GET', path(outside.taskId))).state, 'waiting')
    assert.equal((await json('GET', path(outside.taskId) + '/handoffs')).items.length, 0)
    if (direction === 'listener') {
      assert.equal(callbacks, 0)
      assert.equal((await json('GET', pending)).reason, 'outside_rule')
      return
    }
    const view = await json('GET', pending)
    assert.deepEqual(view.material.fields, { severity: 'low' })
    assert.equal(view.reason, 'outside_rule')
    assert.ok(!JSON.stringify(view).includes(privateTitle))
    await json('DELETE', grantPath + '/' + grant.id)
    assert.equal((await json('GET', pending)).unavailable, true)
    assert.equal(
      (
        await api('POST', pending + '/decision', {
          requestId: randomUUID(),
          reason: '核对材料',
          decision: { kind: 'assign', employeeId: b.employees[0].id },
        })
      ).status,
      404,
    )
    const restoredGrant = await json('POST', grantPath, {
      recordTypeId: high.recordTypeId,
      sourceId: source.id,
      evidence: true,
    })
    const decline = {
      requestId: randomUUID(),
      reason: '本次由原员工完成',
      decision: { kind: 'decline' },
    }
    assert.deepEqual(
      await json('POST', pending + '/decision', decline),
      await json('POST', pending + '/decision', decline),
    )
    await until(
      () => json('GET', path(outside.taskId)),
      (x) => x.state === 'awaiting-review',
      'declined original continues once',
    )
    assert.equal(
      (await json('GET', path(outside.taskId) + '/delivery/versions/1')).report.body,
      '原员工继续办理：declined',
    )
    await send(rules, { expectedRevision: 2, definition: { ...definition, reviewer: 'recipient' } })
    await send(rules + '/binding', { expectedRevision: 3, employeeId: b.employees[0].id })
    const self = await start(next)
    await until(
      () => json('GET', path(self.taskId)),
      (x) => x.state === 'awaiting-review',
      'explicit recipient self-review',
    )
    const [selfH] = (await json('GET', path(self.taskId) + '/handoffs')).items
    assert.deepEqual(
      (await json('GET', '/api/teams/' + b.id + '/assignments/' + selfH.childTask)).reviewer,
      { kind: 'employee', employeeId: b.employees[0].id },
    )
    assert.deepEqual(
      seenB.slice(-2).map((c) => c.purpose),
      ['submit', 'review'],
    )
    const exception = await start(extra)
    const waiting = async (task) => {
      const attention = await until(
        () => json('GET', '/workbench/attention'),
        (x) => x.items.some((i) => i.taskId === task.taskId && i.sourceKind === 'employee-handoff'),
        'one-time approval',
      )
      return attention.items.find(
        (i) => i.taskId === task.taskId && i.sourceKind === 'employee-handoff',
      )
    }
    const exceeds = await waiting(exception)
    assert.equal(
      (await json('GET', '/api/handoff-proposals/' + exceeds.sourceId)).reason,
      'sharing_exceeds_rule',
    )
    assert.equal((await json('GET', path(exception.taskId) + '/handoffs')).items.length, 0)
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(12000)
    await page.goto(env.base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.goto(env.base + '/#attention')
    const choose = async (item) => {
      await page.locator('[data-attention-id="' + item.id + '"] button[aria-expanded]').click()
      return page.getByRole('region', { name: '员工交接申请' })
    }
    let decision = await choose(exceeds)
    await decision.getByText(privateTitle, { exact: false }).waitFor()
    await json('DELETE', grantPath + '/' + restoredGrant.id)
    await decision.getByText('派出员工已无法读取本次材料。').waitFor()
    assert.equal(await decision.getByText(privateTitle, { exact: false }).count(), 0)
    await json('POST', grantPath, {
      recordTypeId: high.recordTypeId,
      sourceId: source.id,
      evidence: true,
    })
    await decision.getByText(privateTitle, { exact: false }).waitFor()
    assert.equal(await decision.getByRole('button', { name: '仅同意本次交接' }).isDisabled(), true)
    await decision.getByLabel('接手员工', { exact: true }).selectOption(b.employees[0].id)
    await decision.getByLabel('审批理由').fill('核对了本次申请显示的字段')
    await decision.getByRole('button', { name: '仅同意本次交接' }).click()
    await until(
      () => json('GET', path(exception.taskId)),
      (x) => x.state === 'awaiting-review',
      'explicitly approved outside fields',
    )
    assert.ok(seenB.some((c) => c.handoff.editions.some((e) => e.fields.title === privateTitle)))
    const outsideAfter = (await json('GET', root + '/handoff-rules')).items[0]
    assert.deepEqual(outsideAfter.definition.sharing.fields, ['severity'])
    await send(rules + '/binding', { expectedRevision: 4, employeeId: null })
    const ownerTask = await start(noTarget),
      unbound = await waiting(ownerTask)
    assert.equal(
      (await json('GET', '/api/handoff-proposals/' + unbound.sourceId)).reason,
      'recipient_unavailable',
    )
    decision = await choose(unbound)
    await decision.getByLabel('审批理由').fill('我直接办理原任务')
    await decision.getByRole('button', { name: '由我接手' }).click()
    await until(
      () => json('GET', path(ownerTask.taskId)),
      (x) => x.ownerHandles,
      'owner directly takes original',
    )
    assert.equal((await json('GET', path(ownerTask.taskId) + '/handoffs')).items.length, 0)
    await send(rules + '/binding', { expectedRevision: 5, employeeId: b.employees[0].id })
    const inflight = await start(changed)
    await flight.promise
    await send(rules + '/binding', { expectedRevision: 6, employeeId: null })
    release.resolve()
    const stale = await waiting(inflight)
    assert.equal(
      (await json('GET', '/api/handoff-proposals/' + stale.sourceId)).reason,
      'rule_changed',
    )
    assert.equal((await json('GET', path(inflight.taskId) + '/handoffs')).items.length, 0)
    await send(path(inflight.taskId) + '/control', { action: 'cancel', reason: '结束此次申请' })
    assert.equal(
      (await json('GET', '/api/handoff-proposals/' + stale.sourceId)).status,
      'cancelled',
    )
    assert.ok(!(await json('GET', '/workbench/attention')).items.some((row) => row.id === stale.id))
    const proposed = { action: 'request-team-handoff', taskId: self.taskId }
    assert.equal(answerMatchesTurn(proposed, 'review', null, null, self.taskId), false)
    assert.equal(answerMatchesTurn(proposed, 'submit', null, null, randomUUID()), false)
    assert.equal(answerMatchesTurn(proposed, 'submit', null, null, null), false)
  }
}
test(
  'a source employee delegates through a bound rule and reviews each returned version from its own Node; exceptions wait for the owner',
  { timeout: 170000 },
  delegateWork('dial'),
)
test(
  'two listening teams delegate under their own rule, review both reports and leave an exception with the owner',
  { timeout: 130000 },
  delegateWork('listener'),
)
