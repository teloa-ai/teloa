import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import { test } from 'node:test'
import { TeloaNode, NodeJournal } from '../../packages/teloa/node/lib/index.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { unlimitedResources } from '../../packages/teloa/protocol/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, recordSource, publishRecords } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

test(
  'work and owner limits reserve real model inputs, settle distinct cost evidence and free rolling time',
  { timeout: 125000 },
  async (t) => {
    const { ctx, dir, endpoint, json, api, closePeers } = await protocolFixture(t)
    const team = await recordTeam(json, 'Measured work'),
      root = '/api/teams/' + team.id,
      tasks = root + '/assignments'
    const plan = team.resources.find((r) => r.resource.kind === 'plan'),
      person = team.employees[0],
      planBudget = root + '/plans/' + plan.id + '/budget'
    const journal = new NodeJournal(join(dir, 'meter-node.sqlite'))
    const paired = await json('POST', '/api/nodes', {
      teamId: team.id,
      nodeKey: publicIdentity(journal.key),
    })
    const clock = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const calls = [],
      release = Promise.withResolvers(),
      started = Promise.withResolvers()
    const node = new TeloaNode(journal, paired, async (turn) => {
      const c = JSON.parse(turn.text.split('\nWork context: ')[1]),
        key = c.source.externalId
      calls.push({ key, output: turn.maxOutputTokens })
      if (key === 'second') await release.promise
      if (key === 'deadline') {
        await once(turn.signal, 'abort')
        throw Error('synthetic deadline')
      }
      if (key !== 'missing') turn.onUsage({ input: 100, output: 50 })
      if (key === 'first') turn.onBilled({ currency: 'USD', micros: 149 })
      return JSON.stringify({
        action: 'submit',
        report: {
          title: 'Synthetic observation',
          body: 'Checked the selected source.',
          basis: c.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    const connection = node.connect(endpoint, started.resolve)
    closePeers(async () => {
      release.resolve()
      await node.stop()
      await connection
      journal.close()
      await clock.close()
    })
    await started.promise
    const add = async (kind, settings) =>
      (
        await json('POST', '/api/accounts', {
          teamId: team.id,
          kind,
          name: 'Fixture ' + kind,
          settings: { secret: { mode: 'none' }, ...settings },
        })
      ).id
    const bind = (type, reference) =>
      json('PUT', root + '/resources/' + person.resourceId + '/bindings', { type, reference })
    await bind('account', await add('account', { principal: 'fixture' }))
    const model = { provider: 'openai-compatible', model: 'fixture', url: 'http://127.0.0.1:9/v1' }
    await bind(
      'model',
      await add('model', {
        ...model,
        price: { currency: 'USD', inputMicrosPerMillion: 1000000, outputMicrosPerMillion: 2000000 },
      }),
    )
    await json('PUT', root + '/resources/' + person.resourceId + '/enabled', { enabled: true })
    const source = await recordSource(json, team, 'Test measurements')
    await json('POST', root + '/employees/' + person.id + '/record-grants', {
      recordTypeId: team.resources.find((r) => r.resource.kind === 'record-type').id,
      sourceId: source.id,
      evidence: true,
    })
    const keys = ['first', 'second', 'third', 'deadline', 'missing', 'unpriced']
    const facts = await publishRecords(
      ctx,
      json,
      team,
      source,
      keys.map((externalId) => ({
        externalId,
        fields: { title: externalId, severity: 'high', status: 'open' },
      })),
    )
    const assign = async (key, resources) =>
      (
        await json('POST', tasks, {
          requestId: randomUUID(),
          action: 'assign',
          planId: plan.id,
          factId: facts[keys.indexOf(key)].id,
          budget: {
            rounds: 2,
            autoCeiling: null,
            resources: { ...unlimitedResources, ...resources },
          },
        })
      ).taskId
    const runs = (id) => json('GET', tasks + '/' + id + '/runs')
    const wait = (id, test, why) => until(() => runs(id), test, why)
    const measured = (id) => wait(id, (r) => r.turns[0]?.status === 'done', 'model settlement')
    const held = (id, scope, measure) =>
      wait(
        id,
        (r) => r.turns[0]?.quotaScope === scope && r.turns[0]?.quotaMeasure === measure,
        'held by ' + measure,
      )
    const total = async (resources) => {
      const c = await json('GET', '/api/work-capacity')
      return json('PUT', '/api/work-capacity', {
        expectedVersion: c.version,
        totalRounds: null,
        concurrent: 3,
        perNode: 3,
        queueLimit: c.queueLimit,
        resources: { ...unlimitedResources, ...resources },
      })
    }
    const setPlan = async (resources) => {
      const p = await json('GET', planBudget)
      return json('PUT', planBudget, {
        expectedVersion: p.version,
        rounds: null,
        autoCeiling: null,
        assignment: p.assignment,
        resources: { ...unlimitedResources, ...resources },
      })
    }
    await total({})
    const first = await assign('first', { maxTokens: 1 })
    const blocked = await held(first, 'work', 'tokens')
    assert.equal(calls.length, 0)
    const finite = {
      ...unlimitedResources,
      maxTokens: 12000,
      money: { currency: 'USD', micros: 4400 },
    }
    await json('PUT', tasks + '/' + first + '/budget', {
      expectedVersion: blocked.budget.version,
      rounds: 2,
      autoCeiling: null,
      resources: finite,
    })
    const firstRun = await measured(first)
    assert.ok(calls[0].output > 0 && calls[0].output < 2200)
    assert.deepEqual(firstRun.meter.billed, [{ currency: 'USD', micros: 149 }])
    assert.deepEqual(firstRun.meter.estimated, [{ currency: 'USD', micros: 200 }])
    assert.equal(firstRun.meter.inputTokens, 100)
    assert.equal(firstRun.meter.outputTokens, 50)
    const frame = (
      await ctx.database.pool.query(
        "SELECT payload FROM execution_events WHERE execution_id=$1 AND payload->'data'->>'kind'='workAnswer'",
        [firstRun.turns[0].id],
      )
    ).rows[0].payload
    await ctx.executions.record(paired.binding, frame)
    assert.deepEqual((await runs(first)).meter, firstRun.meter)
    // An old caller changing only rounds cannot silently erase a finite resource policy.
    await json('PUT', tasks + '/' + first + '/budget', {
      expectedVersion: firstRun.budget.version,
      rounds: 3,
      autoCeiling: null,
    })
    assert.deepEqual((await runs(first)).budget.resources, finite)
    await setPlan({ maxConcurrent: 1 })
    await total({ money: { currency: 'EUR', micros: 100000 } })
    const second = await assign('second', {})
    await held(second, 'workspace', 'price_unknown')
    await total({ money: { currency: 'USD', micros: 149 } })
    await held(second, 'workspace', 'cost')
    assert.equal(calls.length, 1)
    await total({ money: { currency: 'USD', micros: 50000 } })
    await until(() => calls.some((c) => c.key === 'second'), Boolean, 'first plan slot')
    const third = await assign('third', {
      maxTokens: 1,
      automatic: { ...unlimitedResources, maxTokens: 12000 },
    })
    await held(third, 'plan', 'concurrency')
    assert.deepEqual(
      calls.map((c) => c.key),
      ['first', 'second'],
    )
    release.resolve()
    await measured(second)
    const three = await measured(third)
    assert.equal(three.budget.resources.maxTokens, 12000)
    assert.deepEqual(
      calls.map((c) => c.key),
      ['first', 'second', 'third'],
    )
    assert.deepEqual((await json('GET', planBudget)).meter.estimated, [
      { currency: 'USD', micros: 600 },
    ])
    const deadline = await assign('deadline', { maxElapsedMs: 80 })
    const timed = await wait(
      deadline,
      (r) => r.turns[0]?.reason === 'model_duration_limit',
      'interrupt an active model at its deadline',
    )
    assert.equal(timed.turns[0].usage, null)
    assert.equal(timed.meter.unknownTokens, 1)
    assert.equal(timed.meter.unknownCost, 1)
    assert.ok(timed.meter.elapsedMs24h > 0)
    await ctx.database.pool.query(
      "UPDATE work_turns SET issued_at=issued_at-interval '25 hours',finished_at=finished_at-interval '25 hours' WHERE task_id=$1",
      [deadline],
    )
    assert.equal((await runs(deadline)).meter.elapsedMs24h, 0)
    const missing = await assign('missing', {})
    const silent = await measured(missing)
    assert.equal(silent.meter.unknownTokens, 1)
    assert.equal(silent.meter.unknownCost, 1)
    assert.deepEqual(silent.meter.estimated, [])
    await total({})
    await bind('model', await add('model', model))
    const unpriced = await assign('unpriced', { money: { currency: 'USD', micros: 5000 } })
    await held(unpriced, 'work', 'price_unknown')
    assert.equal(calls.filter((c) => c.key === 'unpriced').length, 0)
    assert.equal((await api('GET', tasks + '/' + first + '/runs', undefined, '')).status, 401)
  },
)
