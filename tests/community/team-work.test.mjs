import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { publicIdentity, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordSource, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'

test(
  'owner budget, team Node and named reviewer deliver and revise one task across Worker restart',
  { timeout: 160000 },
  async (t) => {
    const { ctx, json, api, base, dir, endpoint, closePeers } = await protocolFixture(t)
    const clock = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const journal = new NodeJournal(join(dir, 'team.sqlite'))
    let node, connection
    const released = Promise.withResolvers(),
      holdSubmission = Promise.withResolvers()
    closePeers(async () => {
      released.resolve()
      holdSubmission.resolve()
      try {
        await node?.stop()
        await connection
      } finally {
        journal.close()
        await clock.close()
      }
    })
    const manifest = JSON.parse(
      await readFile('team-packages/teams/teloa/security-operations/1.0.0/team.json', 'utf8'),
    )
    const template = manifest.resources.find((r) => r.kind === 'employee-template')
    manifest.resources.find((r) => r.kind === 'task-template').definition.verification = {
      sourceVersion: true,
      minimumEvidence: 1,
    }
    manifest.source = 'synthetic-team-work'
    for (const item of manifest.resources) {
      item.source = manifest.source
      for (const link of item.dependencies) link.resource.source = manifest.source
    }
    manifest.resources.push({ ...template, key: 'designated-reader', title: 'Second employee' })
    const team = await recordTeam(json, 'Two employee workflow', {
      kind: 'file',
      document: JSON.stringify(manifest),
    })
    const root = '/api/teams/' + team.id,
      tasks = root + '/assignments',
      owner = await json('GET', '/api/session')
    const plan = team.resources.find((r) => r.resource.kind === 'plan'),
      type = team.resources.find((r) => r.resource.kind === 'record-type')
    const author = team.employees.find(
      (e) => e.resourceId === team.resources.find((r) => r.resource.key === 'alert-analyst').id,
    )
    const reviewer = team.employees.find((e) => e.id !== author.id)
    const pairing = await json('POST', '/api/nodes', {
      teamId: team.id,
      nodeKey: publicIdentity(journal.key),
    })
    const calls = [],
      modelIds = new Map(),
      tokens = new Map()
    let waitOnNextReview = false
    const driver = async (turn) => {
      const context = JSON.parse(turn.text.split('\nWork context: ')[1]),
        person = context.employeeId
      assert.equal(turn.model.secret.value, tokens.get(person))
      assert.equal(turn.model.name, person === author.id ? 'fixture-author' : 'fixture-reviewer')
      assert.equal(turn.nativeSessionId, undefined)
      calls.push({ id: turn.executionId, person })
      turn.onUsage({ input: 29, output: 11 })
      if (context.purpose === 'review') {
        if (context.source.externalId === 'refer-to-owner')
          return JSON.stringify({
            action: 'review',
            decision: 'refer',
            reason: 'The source does not resolve the uncertainty.',
          })
        if (waitOnNextReview) await released.promise
        const initial = context.previous.version === 1
        return JSON.stringify({
          action: 'review',
          decision: initial ? 'return' : 'accept',
          reason: initial ? 'Explain the gap' : 'Version two identifies the evidence.',
        })
      }
      if (context.source.externalId === 'pause-in-flight') await holdSubmission.promise
      if (context.source.externalId === 'sample-1')
        assert.equal(context.evidence[0].excerpt, 'Pinned synthetic evidence.')
      const evidence = context.evidence.map(({ id, digest, recordVersionId }) => ({
        id,
        digest,
        recordVersionId,
      }))
      return JSON.stringify({
        action: 'submit',
        report: {
          title: 'Synthetic assessment',
          body: context.previous ? 'Revised observation.' : 'Initial observation.',
          basis: context.source.basis,
          evidence,
          gaps: [],
        },
      })
    }
    const connect = async () => {
      node = new TeloaNode(journal, pairing, driver)
      const ready = Promise.withResolvers()
      connection = node.connect(endpoint, ready.resolve)
      await ready.promise
    }
    await connect()
    for (const person of [author, reviewer]) {
      const token = randomUUID()
      tokens.set(person.id, token)
      const credential = await json('POST', '/api/credentials', {
        name: 'Synthetic model grant',
        teamId: team.id,
        value: token,
      })
      const account = await json('POST', '/api/accounts', {
        teamId: team.id,
        kind: 'account',
        name: 'Operator',
        settings: { principal: person.id, secret: { mode: 'none' } },
      })
      const model = await json('POST', '/api/accounts', {
        teamId: team.id,
        kind: 'model',
        name: 'Restricted model',
        settings: {
          provider: 'openai-compatible',
          model: person === author ? 'fixture-author' : 'fixture-reviewer',
          url: 'http://127.0.0.1:9/v1',
          secret: { mode: 'platform', credentialId: credential.id },
        },
      })
      modelIds.set(person.id, model.id)
      for (const [type, reference] of [
        ['account', account.id],
        ['model', model.id],
      ])
        await json('PUT', root + '/resources/' + person.resourceId + '/bindings', {
          type,
          reference,
        })
      await json('PUT', root + '/resources/' + person.resourceId + '/enabled', { enabled: true })
      await json('POST', root + '/employees/' + person.id + '/record-grants', {
        recordTypeId: type.id,
        sourceId: null,
        evidence: true,
      })
    }
    const limits = await json('GET', '/api/work-capacity')
    const capacity = {
      expectedVersion: limits.version,
      totalRounds: 0,
      concurrent: 2,
      perNode: 1,
      queueLimit: 16,
    }
    await json('PUT', '/api/work-capacity', capacity)
    assert.equal((await api('PUT', '/api/work-capacity', capacity)).status, 409)
    assert.equal((await api('GET', '/api/work-capacity', undefined, '')).status, 401)
    const source = await recordSource(json, team, 'Team work source')
    await json('PUT', root + '/plans/' + plan.id + '/reviewer', {
      kind: 'employee',
      employeeId: reviewer.id,
    })
    await json('PUT', root + '/resources/' + plan.id + '/enabled', { enabled: true })
    let cursor = null
    const publish = async (externalId) => {
      const { factIds } = await ctx.businessRecords.commitPage(
        owner,
        team.id,
        source.id,
        source.ruleId,
        { kind: 'platform' },
        {
          batchKey: externalId,
          cursor,
          nextCursor: externalId,
          coverage: null,
          gaps: [],
          readings: [
            {
              eventKey: externalId,
              externalId,
              revision: '1',
              order: '1',
              occurredAt: new Date().toISOString(),
              withdrawn: false,
              fields: { title: 'Synthetic task', severity: 'high', status: 'open' },
            },
          ],
        },
      )
      cursor = externalId
      return json('GET', root + '/sources/' + source.id + '/facts/' + factIds[0])
    }
    const fact = await publish('sample-1')
    const text = 'Pinned synthetic evidence.'
    await json(
      'POST',
      root + '/records/' + fact.recordId + '/versions/' + fact.recordVersionId + '/evidence',
      {
        requestId: randomUUID(),
        title: 'Field note',
        digest: sha256(text),
        content: { kind: 'excerpt', text },
      },
    )
    const list = await until(
      () => json('GET', tasks),
      (r) => r.tasks.length === 1,
      'assigned task',
    )
    const taskId = list.tasks[0].taskId,
      path = tasks + '/' + taskId
    const runs = () => json('GET', path + '/runs'),
      delivery = () => json('GET', path + '/delivery')
    const waiting = await until(
      runs,
      (r) => r.turns.some((t) => t.reason === 'work_quota'),
      'running workflow waiting for budget',
    )
    assert.equal(waiting.issued, 0)
    assert.equal(calls.length, 0)
    const started = waiting.turns[0]
    assert.ok(started.workflowRunId)
    assert.equal(started.nodeId, pairing.binding.nodeId)
    assert.equal((await api('POST', '/node/turns/' + started.id + '/input', {})).status, 403)
    const paused = { requestId: randomUUID(), action: 'pause', reason: 'Check assigned budget.' }
    const pausedReceipt = await json('POST', path + '/control', paused)
    assert.deepEqual(await json('POST', path + '/control', paused), pausedReceipt)
    await node.stop()
    await connection
    await until(
      () => ctx.database.pool.query('SELECT node_online FROM work_turns WHERE id=$1', [started.id]),
      (r) => r.rows[0].node_online === false,
      'offline Node recorded',
    )
    await clock.stopWorker()
    await json('PUT', '/api/work-capacity', {
      ...capacity,
      expectedVersion: limits.version + 1,
      totalRounds: null,
    })
    clock.startWorker()
    await delay(500)
    assert.equal((await runs()).issued, 0)
    await json('POST', path + '/control', {
      requestId: randomUUID(),
      action: 'resume',
      reason: 'Continue the same task.',
    })
    await delay(350)
    assert.equal((await json('GET', '/api/work-capacity')).reserved, 0)
    assert.equal(calls.length, 0)
    await connect()
    const result = await until(
      delivery,
      (r) => r.task.state === 'completed',
      'designated reviewer accepted revision',
    )
    assert.deepEqual(
      result.versions.map((v) => [v.version, v.status]),
      [
        [2, 'accepted'],
        [1, 'returned'],
      ],
    )
    const [v1, v2] = await Promise.all(
      [1, 2].map((v) => json('GET', path + '/delivery/versions/' + v)),
    )
    assert.deepEqual(v1.author, { kind: 'employee', id: author.id })
    assert.deepEqual(v2.decisions[0].actor, { kind: 'employee', id: reviewer.id })
    const activity = (person, section) =>
      json('GET', root + '/employees/' + person.id + '/profile/activity?section=' + section)
    const authored = await activity(author, 'reports')
    assert.deepEqual(
      authored.items.map((row) => [row.id, row.taskId, row.version, row.status]),
      [
        [v2.id, taskId, 2, 'accepted'],
        [v1.id, taskId, 1, 'returned'],
      ],
    )
    assert.equal((await activity(reviewer, 'reports')).total, 0)
    const seePartner = async (person, partner) => {
      const page = await activity(person, 'coworkers')
      assert.deepEqual(
        page.items.map((row) => [row.id, row.sharedTasks]),
        [[partner.id, 1]],
      )
      assert.ok((await activity(person, 'tasks')).items.some((r) => r.id === taskId))
      assert.equal((await activity(person, 'running')).total, 0)
    }
    await seePartner(author, reviewer)
    await seePartner(reviewer, author)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await firefox.launch()
    try {
      const page = await browser.newPage({ locale: 'zh-CN' })
      await page.request.post(base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
      await page.goto(
        base +
          '/#employees?' +
          new URLSearchParams({ team: team.id, employee: author.id, profile: 'work' }),
      )
      const drawer = page.getByRole('dialog', { name: author.name, exact: true })
      const reports = drawer.getByRole('region', { name: '成果', exact: true })
      const first = reports.locator('a[href*="report=1"]')
      await first.click()
      await page.waitForURL((url) => url.hash.includes(taskId) && url.hash.includes('report=1'))
      await page.getByText('Initial observation.', { exact: true }).waitFor()
      await page.goBack()
      await reports.locator('a[href*="report=2"]').click()
      await page.getByText('Revised observation.', { exact: true }).waitFor()
    } finally {
      await browser.close()
    }

    assert.equal(v2.report.evidence.length, 1)
    const directoryRows = await json('GET', '/api/work/tasks?team=' + team.id + '&state=completed')
    assert.equal(
      directoryRows.items.find((item) => item.id === taskId).templateVersionId,
      result.task.templateVersionId,
    )
    const directoryRuns = await json('GET', '/api/work/tasks/' + taskId + '/executions')
    assert.equal(directoryRuns.items.length, 4)
    assert.deepEqual(
      directoryRuns.items.map((run) => [run.purpose, run.reportVersion, run.reportId]),
      [
        ['review', 2, v2.id],
        ['submit', 2, v2.id],
        ['review', 1, v1.id],
        ['submit', 1, v1.id],
      ],
    )
    assert.deepEqual(
      calls.map((r) => r.person),
      [author.id, reviewer.id, author.id, reviewer.id],
    )
    const receipts = await runs()
    assert.equal(receipts.issued, 4)
    assert.equal(receipts.unknownUsage, 0)
    for (const turn of receipts.turns) {
      assert.equal(turn.status, 'done')
      assert.equal(turn.modelId, modelIds.get(turn.employeeId))
      assert.deepEqual(turn.usage, { input: 29, output: 11 })
    }
    assert.equal(new Set(calls.map((c) => c.id)).size, 4)
    await until(
      () => clock.temporal(['workflow', 'describe', '--workflow-id', started.workflowId]),
      (r) => r.workflowExecutionInfo.status === 'WORKFLOW_EXECUTION_STATUS_COMPLETED',
      'closed turn',
    )
    const history = await clock.temporal([
      'workflow',
      'show',
      '--workflow-id',
      started.workflowId,
      '--run-id',
      started.workflowRunId,
    ])
    assert.ok(history.events.some((e) => e.eventType === 'EVENT_TYPE_WORKFLOW_EXECUTION_SIGNALED'))
    if (process.env.TELOA_TURN_HISTORY)
      await writeFile(
        process.env.TELOA_TURN_HISTORY,
        JSON.stringify(history, (key, v) =>
          key === 'identity' ? 'teloa-verification-worker' : v,
        ) + '\n',
        { mode: 0o600 },
      )
    const decision = { reportId: v2.id, version: 2, reason: 'Owner requests another review.' }
    await json('POST', path + '/delivery/commands', {
      ...decision,
      action: 'withdraw-review',
      requestId: randomUUID(),
    })
    await until(runs, (r) => r.turns.some((t) => t.reason === 'work_quota'), 'fifth turn withheld')
    assert.equal(
      (
        await api('POST', path + '/delivery/commands', {
          ...decision,
          action: 'review',
          decision: 'accept',
          requestId: randomUUID(),
        })
      ).status,
      403,
    )
    const budget = (await runs()).budget
    waitOnNextReview = true
    await json('PUT', path + '/budget', {
      expectedVersion: budget.version,
      rounds: 4,
      autoCeiling: 5,
    })
    await until(
      async () => calls.length,
      (v) => v === 5,
      'bounded automatic increase',
    )
    await json('POST', path + '/delivery/commands', {
      action: 'review-myself',
      requestId: randomUUID(),
    })
    released.resolve()
    await json('POST', path + '/delivery/commands', {
      ...decision,
      action: 'review',
      decision: 'accept',
      requestId: randomUUID(),
    })
    const reconciled = await until(
      runs,
      (r) => r.turns[0].status === 'cancelled' && r.turns[0].usage?.output === 11,
      'superseded turn accounted without a decision',
    )
    assert.equal(reconciled.budget.rounds, 5)
    assert.equal(reconciled.issued, 5)
    assert.equal(
      (await json('GET', path + '/delivery/versions/2')).decisions.at(-1).actor.kind,
      'owner',
    )
    const taskFor = async (fact) => {
      const list = await until(
        () => json('GET', tasks),
        (r) => r.tasks.some((task) => task.factId === fact.id),
        'fact-specific task',
      )
      return tasks + '/' + list.tasks.find((task) => task.factId === fact.id).taskId
    }
    await json('PUT', root + '/plans/' + plan.id + '/reviewer', { kind: 'automatic' })
    const exception = await taskFor(await publish('no-evidence'))
    const needsOwner = await until(
      () => json('GET', exception + '/delivery'),
      (r) => r.latestVersion === 1,
      'unchecked evidence rule',
    )
    assert.equal(needsOwner.task.state, 'awaiting-review')
    assert.equal((await json('GET', exception + '/runs')).issued, 1)
    // Two jobs on one Node: hold the first response, pause it, and let a second queued job proceed.
    const heldFact = await publish('pause-in-flight')
    const held = await taskFor(heldFact)
    await until(
      () => json('GET', held + '/runs'),
      (r) => r.turns[0].status === 'running',
      'held model call',
    )
    const nextFact = await publish('with-evidence')
    const nextTask = await taskFor(nextFact)
    await json(
      'POST',
      root +
        '/records/' +
        nextFact.recordId +
        '/versions/' +
        nextFact.recordVersionId +
        '/evidence',
      {
        requestId: randomUUID(),
        title: 'Second note',
        digest: sha256(text),
        content: { kind: 'excerpt', text },
      },
    )
    await until(
      () => json('GET', nextTask + '/runs'),
      (r) => r.turns[0].status === 'queued',
      'Node capacity queue',
    )
    assert.equal((await json('GET', nextTask + '/runs')).issued, 0)
    await json('POST', held + '/control', {
      requestId: randomUUID(),
      action: 'pause',
      reason: 'Wait before applying the return.',
    })
    holdSubmission.resolve()
    await until(
      () => json('GET', held + '/runs'),
      (r) => r.turns[0].status === 'received',
      'paused result retained',
    )
    assert.equal((await json('GET', held + '/delivery')).latestVersion, 0)
    const verified = await until(
      () => json('GET', nextTask + '/delivery'),
      (r) => r.task.state === 'completed',
      'objective package rule',
    )
    assert.equal(verified.latestVersion, 1)
    const automatic = await json('GET', nextTask + '/delivery/versions/1')
    assert.deepEqual(automatic.decisions[0].actor, { kind: 'automatic', id: null })
    assert.equal(
      JSON.parse(automatic.decisions[0].reason).recordVersionId,
      nextFact.recordVersionId,
    )
    await json('POST', held + '/control', {
      requestId: randomUUID(),
      action: 'resume',
      reason: 'Use the received result.',
    })
    await until(
      () => json('GET', held + '/delivery'),
      (r) => r.latestVersion === 1,
      'resumed existing result',
    )
    assert.equal((await json('GET', held + '/runs')).issued, 1)
    await json('PUT', root + '/plans/' + plan.id + '/reviewer', {
      kind: 'employee',
      employeeId: author.id,
    })
    const referred = await taskFor(await publish('refer-to-owner'))
    const open = await until(
      () => json('GET', referred + '/delivery'),
      (r) => r.task.reviewer.kind === 'owner',
      'explicit employee self-review returned to owner',
    )
    assert.equal(open.task.state, 'awaiting-review')
    assert.equal(open.versions[0].status, 'submitted')
    const undecided = await json('GET', referred + '/delivery/versions/1')
    assert.deepEqual(
      undecided.decisions.map((d) => [d.decision, d.actor]),
      [['refer', { kind: 'employee', id: author.id }]],
    )
    assert.equal((await json('GET', referred + '/runs')).issued, 2)
  },
)
