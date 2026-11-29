import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { officialTeam, recordTeam, recordSource } from './business-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'source activation, manual assignment and plan triggers share a fixed investigation round',
  { timeout: 90000 },
  async (t) => {
    const { ctx, base, json, api, endpoint, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, 'Synthetic assignment team', {
        ...officialTeam,
        version: '1.1.0',
      }),
      owner = await json('GET', '/api/session'),
      root = '/api/teams/' + team.id
    const key = generateKeyPairSync('ed25519').privateKey,
      pair = await json('POST', '/api/nodes', { teamId: team.id, nodeKey: publicIdentity(key) })
    const peer = await openPeer(endpoint, pair, key)
    let browser
    closePeers(async () => {
      try {
        await browser?.close()
      } finally {
        await peer.stop()
      }
    })
    const employee = team.employees[0],
      plan = team.resources.find((r) => r.resource.kind === 'plan'),
      type = team.resources.find((r) => r.resource.kind === 'record-type')
    const planUrl = root + '/plans/' + plan.id,
      tasks = root + '/assignments'
    const account = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'account',
      name: 'Synthetic analyst',
      settings: { principal: 'analyst', secret: { mode: 'none' } },
    })
    const model = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'model',
      name: 'Offline acceptance',
      settings: {
        provider: 'dsh-default',
        model: 'default',
        secret: { mode: 'environment', variable: 'SYNTHETIC_MODEL_TOKEN' },
      },
    })
    for (const [kind, reference] of [
      ['account', account.id],
      ['model', model.id],
    ])
      await json('PUT', root + '/resources/' + employee.resourceId + '/bindings', {
        type: kind,
        reference,
      })
    await json('PUT', root + '/resources/' + employee.resourceId + '/enabled', { enabled: true })
    const grantPath = root + '/employees/' + employee.id + '/record-grants'
    const permit = await json('POST', grantPath, {
      recordTypeId: type.id,
      sourceId: null,
      evidence: false,
    })
    const enable = (enabled) =>
      json('PUT', root + '/resources/' + plan.id + '/enabled', { enabled })
    await json('PUT', planUrl + '/reviewer', { kind: 'employee', employeeId: employee.id })
    const a = await recordSource(json, team, 'A')
    const publish = async (source, items) => {
      const path = root + '/sources/' + source.id + '/rules/' + source.ruleId
      const { rule } = await json('GET', path + '/progress')
      const next = randomUUID()
      const receipt = await ctx.businessRecords.commitPage(
        owner,
        team.id,
        source.id,
        source.ruleId,
        { kind: 'platform' },
        {
          batchKey: next,
          cursor: rule.cursor,
          nextCursor: next,
          coverage: null,
          gaps: [],
          readings: items,
        },
      )
      return Promise.all(
        receipt.factIds.map((id) => json('GET', root + '/sources/' + source.id + '/facts/' + id)),
      )
    }
    const sample = (id, n, occurredAt, status = 'open', severity = 'high') => ({
      eventKey: id + '-' + n,
      externalId: id,
      revision: 'v' + n,
      order: String(n),
      occurredAt,
      withdrawn: false,
      fields: { title: id, severity, status },
    })
    const send = (fact, mode = 'assign', id = randomUUID()) => ({
      requestId: id,
      planId: plan.id,
      factId: fact.id,
      action: mode,
    })
    const inputs = () => json('GET', planUrl + '/activity')
    const outcome = async (fact) =>
      (
        await until(
          inputs,
          (r) => r.inputs.some((i) => i.factId === fact.id),
          'processed source fact',
          15000,
        )
      ).inputs.find((i) => i.factId === fact.id)
    // The synthetic source must date its events on the same timeline as plan and source activation.
    async function sourceTime() {
      const { rows } = await ctx.database.pool.query('SELECT clock_timestamp() AS instant')
      return rows[0].instant.toISOString()
    }
    const old = new Date(Date.parse(a.effectiveAt) - 86400000).toISOString()
    const [early] = await publish(a, [sample('historical', 1, old)])
    await enable(true)
    assert.equal((await outcome(early)).outcome, 'optional')
    assert.equal((await json('GET', tasks)).tasks.length, 0)
    const [autoFirst] = await publish(a, [sample('auto first', 1, await sourceTime())])
    assert.ok(autoFirst.occurredAt >= a.effectiveAt, 'the new event follows source activation')
    const automatic = await outcome(autoFirst)
    assert.equal(automatic.outcome, 'assigned', automatic.reason)
    assert.deepEqual((await json('GET', tasks + '/' + automatic.taskId)).reviewer, {
      kind: 'employee',
      employeeId: employee.id,
    })
    const originalRequest = send(autoFirst)
    const explicit = await json('POST', tasks, originalRequest)
    assert.equal(explicit.taskId, automatic.taskId)
    assert.deepEqual(explicit.reviewer, { kind: 'owner' })
    assert.equal((await json('POST', tasks, originalRequest)).taskId, explicit.taskId)
    assert.equal((await api('POST', tasks, { ...originalRequest, action: 'recheck' })).status, 409)
    const manualFirst = await ctx.database.transaction(async (client) => {
      // Hold off the background consumer while the independent web transaction takes the first turn.
      await client.query('SELECT id FROM team_resources WHERE id=$1 FOR KEY SHARE', [plan.id])
      const [fact] = await publish(a, [sample('manual first', 1, await sourceTime())])
      return { fact, task: await json('POST', tasks, send(fact)) }
    })
    assert.equal((await outcome(manualFirst.fact)).taskId, manualFirst.task.taskId)
    assert.equal((await json('GET', tasks)).tasks.length, 2)
    const [note] = await publish(a, [sample('manual first', 2, await sourceTime())])
    assert.equal((await outcome(note)).reason, 'condition_unchanged')
    const beforeB = await sourceTime()
    const b = await recordSource(json, team, 'B')
    const when = await sourceTime()
    assert.ok(beforeB >= autoFirst.occurredAt && beforeB < b.effectiveAt)
    assert.ok(when >= b.effectiveAt)
    const [oldB, unknown, newB, anotherOld] = await publish(b, [
      sample('B older', 1, beforeB),
      sample('undated', 1, null),
      sample('new B', 1, when),
      sample('another historical record', 1, old),
    ])
    assert.equal((await outcome(oldB)).reason, 'before_source_activation')
    assert.equal((await outcome(unknown)).reason, 'source_time_unknown')
    const newDecision = await outcome(newB)
    assert.equal(newDecision.outcome, 'assigned')
    const autoTask = tasks + '/' + newDecision.taskId
    assert.deepEqual((await json('GET', autoTask)).reviewer, {
      kind: 'employee',
      employeeId: employee.id,
    })
    await json('POST', autoTask + '/delivery/commands', {
      requestId: randomUUID(),
      action: 'take-over',
    })
    const taken = await json('GET', autoTask)
    assert.equal(taken.ownerHandles, true)
    assert.deepEqual(taken.reviewer, { kind: 'owner' })
    const selection = send(oldB, 'backfill')
    assert.equal((await outcome(anotherOld)).reason, 'before_source_activation')
    const budgetPath = planUrl + '/budget'
    const original = await json('GET', budgetPath)
    const planBudget = (base, assignment) =>
      json('PUT', budgetPath, {
        expectedVersion: base.version,
        rounds: base.rounds,
        autoCeiling: base.autoCeiling,
        assignment,
      })
    const restricted = await planBudget(original, { rounds: 0, autoCeiling: null })
    const capacity = await json('GET', '/api/work-capacity')
    const attempted = await api('POST', tasks, {
      ...selection,
      budget: { rounds: 100, autoCeiling: null },
    })
    assert.equal(attempted.status, 422)
    assert.equal((await attempted.json()).error, 'backfill_uses_existing_budget')
    const selected = await Promise.all(
      [selection, send(anotherOld, 'backfill')].map((entry) => json('POST', tasks, entry)),
    )
    assert.notEqual(selected[0].taskId, selected[1].taskId)
    for (const one of selected) {
      const run = await json('GET', tasks + '/' + one.taskId + '/runs')
      assert.equal(run.budget.rounds, 0)
      assert.equal(run.issued, 0)
    }
    assert.equal((await json('POST', tasks, selection)).taskId, selected[0].taskId)
    assert.equal((await json('GET', budgetPath)).version, restricted.version)
    assert.equal((await json('GET', '/api/work-capacity')).version, capacity.version)
    await planBudget(restricted, original.assignment)
    await enable(false)
    const [paused] = await publish(b, [sample('during pause', 1, await sourceTime())])
    await delay(30)
    assert.ok(!(await inputs()).inputs.some((i) => i.factId === paused.id))
    const pausedTask = await json('POST', tasks, send(paused))
    await enable(true)
    assert.equal((await outcome(paused)).reason, 'plan_was_paused')
    const newer = await json('POST', tasks, send(autoFirst, 'recheck'))
    assert.equal(newer.previousTaskId, explicit.taskId)
    assert.equal(newer.round, 2)
    const [closed] = await publish(b, [sample('during pause', 2, await sourceTime(), 'closed')])
    assert.equal((await outcome(closed)).reason, 'current_condition_false')
    assert.equal((await json('GET', tasks + '/' + pausedTask.taskId)).state, 'pending')

    // This fixture isolates round selection from report acceptance, which has its own end-to-end test.
    await ctx.database.pool.query("UPDATE work_tasks SET state='completed' WHERE id=$1", [
      manualFirst.task.taskId,
    ])
    const [low] = await publish(a, [sample('manual first', 3, await sourceTime(), 'open', 'low')])
    assert.equal((await outcome(low)).outcome, 'skipped')
    const [high] = await publish(a, [sample('manual first', 4, await sourceTime())])
    assert.equal((await outcome(high)).taskId, manualFirst.task.taskId)
    const [done] = await publish(a, [sample('manual first', 5, await sourceTime(), 'closed')])
    assert.equal((await outcome(done)).outcome, 'skipped')
    const reopened = await ctx.database.transaction(async (client) => {
      await client.query('SELECT id FROM team_resources WHERE id=$1 FOR KEY SHARE', [plan.id])
      const [fact] = await publish(a, [sample('manual first', 6, await sourceTime())])
      return { fact, task: await json('POST', tasks, send(fact)) }
    })
    assert.equal(reopened.task.previousTaskId, manualFirst.task.taskId)
    assert.equal(reopened.task.round, 2)
    assert.equal((await outcome(reopened.fact)).taskId, reopened.task.taskId)
    const url =
      root +
      '/records/' +
      early.recordId +
      '/versions/' +
      early.recordVersionId +
      '/assignment-actions?fact=' +
      early.id
    const { actions } = await json('GET', url)
    assert.equal(actions.length, 1)
    const chosen = actions[0]
    assert.equal(chosen.assignees[0].available, true)
    const via = {
      actionId: chosen.id,
      actionVersionId: chosen.versionId,
      employeeId: employee.id,
      recordVersionId: early.recordVersionId,
    }
    assert.equal(
      (await api('POST', tasks, { ...send(early), via: { ...via, actionVersionId: randomUUID() } }))
        .status,
      409,
    )
    const initialCount = (await json('GET', tasks)).tasks.length
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN' })
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.goto(
      base +
        '/#business?' +
        new URLSearchParams({
          team: team.id,
          section: 'data',
          type: type.id,
          record: early.recordId,
          version: early.recordVersionId,
          fact: early.id,
        }),
    )
    await page.getByRole('button', { name: chosen.title, exact: true }).click()
    const form = page.getByRole('region', { name: '创建调查任务' })
    const goal = '请交付此固定版本的初判并列出待核对项。'
    await form.locator('textarea').fill(goal)
    await form.getByRole('combobox').selectOption(plan.id)
    let accepted
    await page.route('**' + tasks, async (route) => {
      if (route.request().method() === 'POST' && !accepted) {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        accepted = await response.json()
        return route.abort('connectionreset')
      }
      return route.continue()
    })
    await form.getByRole('button', { name: '创建调查任务' }).click()
    await page.getByRole('alert').filter({ hasText: '创建调查任务失败' }).waitFor()
    await page.reload()
    await page.getByRole('button', { name: '恢复上次创建' }).click()
    await page.locator('[data-assignment="' + accepted.taskId + '"]').waitFor()
    assert.equal((await json('GET', tasks)).tasks.length, initialCount + 1)
    const submission = await ctx.database.pool.query(
      'SELECT goal,action_version FROM work_assignment_requests WHERE task_id=$1',
      [accepted.taskId],
    )
    assert.deepEqual(submission.rows, [{ goal, action_version: chosen.versionId }])
    assert.equal(accepted.factId, early.id)
    assert.equal(accepted.recordVersionId, early.recordVersionId)
    await json('DELETE', grantPath + '/' + permit.id)
    assert.equal((await json('GET', url)).actions[0].assignees[0].available, false)
    const [denied] = await publish(a, [sample('revoked', 1, await sourceTime())])
    assert.equal((await outcome(denied)).reason, 'record_not_visible')
    assert.equal((await api('POST', tasks, send(denied))).status, 404)
    assert.equal((await api('GET', tasks, undefined, '')).status, 401)
  },
)
