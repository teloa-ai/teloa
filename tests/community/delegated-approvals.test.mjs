import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import {
  readAssessments,
  installAssessments,
} from '../../packages/teloa/platform/lib/domains/delegated-approvals/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { recordSource, recordTeam, publishRecords } from './business-fixture.mjs'
import { localReviewModel, reviewedNotes } from './background/reviewed-notes.mjs'
import {
  readPendingApprovalWhileLocked,
  rollBackFirstInput,
} from './background/approval-concurrency.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

test(
  'only a scoped employee request can receive the private assistant decision; revocation reopens an unsent operation',
  { timeout: 190000 },
  async (t) => {
    const notes = await reviewedNotes(t)
    const f = await protocolFixture(t, {
      toolAssessmentFile: notes.file,
      catalog: { publicKey: notes.publicKey },
    })
    const { ctx, json, api, endpoint, base } = f
    const reviewModel = await localReviewModel(t),
      dsh = createDshDriver({
        workspace: f.dir,
        home: join(f.dir, 'review-driver'),
        modelKey: async () => '',
      })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const teamJournal = new NodeJournal(join(f.dir, 'employee.sqlite')),
      peers = [],
      questions = [],
      held = new Map(),
      seen = new Map()
    let browser
    f.closePeers(async () => {
      for (const gate of held.values()) gate.resolve()
      for (const { node, connection } of peers) {
        await node.stop()
        await connection
      }
      teamJournal.close()
      await browser?.close()
      await worker.close()
    })
    async function connect(node) {
      const ready = Promise.withResolvers(),
        connection = node.connect(endpoint, ready.resolve)
      peers.push({ node, connection })
      await ready.promise
    }
    const assistant = async () => {
      throw Error('The primary chat must not run for a delegated review')
    }
    assistant.answerQuestion = async (turn) => {
      assert.equal(turn.materials, undefined)
      assert.equal(turn.workspace, undefined)
      assert.equal(turn.nativeSessionId, undefined)
      assert.equal(turn.model.name, 'private-review')
      assert.equal(turn.model.url, reviewModel.url)
      const data = JSON.parse(turn.text.split('\n').at(-1)),
        op = data.operation,
        key = op.parameters.source.externalId
      assert.equal(data.ownerCriteria, '仅批准设备内部备注')
      assert.ok(op.requestedBy.id)
      questions.push(key)
      seen.get(key)?.resolve()
      await held.get(key)?.promise
      if (key === 'first') return dsh.answerQuestion(turn)
      if (key === 'large') assert.ok(op.parameters.content.note.endsWith('完整参数末尾'))
      if (key === 'malformed') return 'unstructured response'
      return JSON.stringify({
        digest: key === 'wrong' ? '0'.repeat(64) : op.digest,
        decision: key === 'reject' ? 'reject' : key === 'unsure' ? 'refer' : 'approve',
        reason: '已按内部备注条件核对',
      })
    }
    await connect(new TeloaNode(f.journal, f.pairing, assistant))
    const team = await recordTeam(json, '设备值班', notes.source),
      employee = team.employees[0],
      root = '/api/teams/' + team.id
    const pair = await json('POST', '/api/nodes', {
      teamId: team.id,
      nodeKey: publicIdentity(teamJournal.key),
    })
    const employeeCalls = new Map()
    const driver = async (turn) => {
      const data = JSON.parse(turn.text.split('\nWork context: ')[1]),
        action = data.availableActions?.[0]
      employeeCalls.set(
        data.source.externalId,
        (employeeCalls.get(data.source.externalId) ?? 0) + 1,
      )
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '本轮读数',
          body: '已经核对设备编号。',
          basis: data.source.basis,
          evidence: [],
          gaps: [],
        },
        ...(data.source.externalId !== 'owner' && action
          ? {
              request: {
                actionId: action.id,
                parameters: {
                  note:
                    data.source.externalId === 'large'
                      ? '备注'.repeat(14000) + '完整参数末尾'
                      : '设备备注 ' + data.source.externalId,
                },
              },
            }
          : {}),
      })
    }
    await connect(new TeloaNode(teamJournal, pair, driver))
    const app = team.resources.find((r) => r.resource.key === 'private-notes'),
      action = team.resources.find((r) => r.resource.key === 'add-note'),
      plan = team.resources.find((r) => r.resource.kind === 'plan')
    const account = (kind, name, settings) =>
      json('POST', '/api/accounts', { teamId: team.id, kind, name, settings })
    const secret = { mode: 'none' },
      actor = await account('account', '记录员账号', { principal: 'clerk', secret })
    const model = await account('model', '合成模型', {
      provider: 'openai-compatible',
      model: 'synthetic',
      url: 'http://127.0.0.1:9/v1',
      secret,
    })
    const target = await account('connection', '设备备注册', { url: notes.endpoint, secret })
    const bind = (resource, type, reference) =>
      json('PUT', root + '/resources/' + resource + '/bindings', { type, reference })
    await bind(employee.resourceId, 'account', actor.id)
    await bind(employee.resourceId, 'model', model.id)
    await bind(app.id, 'connection', target.id)
    await json('PUT', root + '/resources/' + employee.resourceId + '/enabled', { enabled: true })
    for (const tool of ['note', 'find'])
      await json('POST', root + '/employees/' + employee.id + '/grants', {
        applicationId: app.id,
        accountId: actor.id,
        tool,
      })
    const items = [
      'first',
      'large',
      'reject',
      'unsure',
      'wrong',
      'malformed',
      'owner',
      'race',
      'held',
      'expired',
      'sibling',
    ]
    const source = await recordSource(json, team, '本地设备来源'),
      other = await recordSource(json, team, '另一设备来源')
    async function facts(s, keys) {
      return publishRecords(
        ctx,
        json,
        team,
        s,
        keys.map((k) => ({ externalId: k, fields: { temperature: 25, code: k } })),
      )
    }
    const all = [...(await facts(source, items)), ...(await facts(other, ['outside']))]
    await json('POST', root + '/employees/' + employee.id + '/record-grants', {
      recordTypeId: all[0].recordTypeId,
      sourceId: null,
      evidence: true,
    })
    const approvals = '/api/approvals/'
    const detail = (op) => json('GET', approvals + op.approvalId + '/delegation')
    const state = (op) => json('GET', approvals + op.approvalId)
    const decision = (op, choice) =>
      json('POST', approvals + op.approvalId + '/decisions', {
        decision: choice,
        digest: op.digest,
      })
    const pending = () => json('GET', '/workbench/attention')
    async function request(key) {
      const fact = all.find((f) => f.externalId === key)
      const task = await json('POST', root + '/assignments', {
        requestId: randomUUID(),
        action: 'assign',
        planId: plan.id,
        factId: fact.id,
      })
      const path = root + '/assignments/' + task.taskId + '/actions'
      if (key === 'owner')
        return json('POST', path, {
          requestId: randomUUID(),
          actionId: action.id,
          parameters: { note: '本人申请' },
        })
      return (
        await until(
          () => json('GET', path),
          (r) => r.calls.length === 1,
          'employee request ' + key,
        )
      ).calls[0]
    }
    function hold(key) {
      held.set(key, Promise.withResolvers())
      seen.set(key, Promise.withResolvers())
    }
    function ruleInput(op) {
      return {
        requestId: randomUUID(),
        digest: op.digest,
        scope: 'source',
        criteria: '仅批准设备内部备注',
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      }
    }
    await rollBackFirstInput(ctx.database.pool)
    const first = await request('first')
    assert.equal(employeeCalls.get('first'), 1)
    assert.equal(
      (await ctx.database.pool.query('SELECT last_value FROM input_admission_attempt')).rows[0]
        .last_value,
      '2',
    )
    await readPendingApprovalWhileLocked(ctx.database, first.approvalId, () => detail(first))
    const shared = await json('POST', '/api/accounts', {
      kind: 'model',
      teamId: null,
      name: '私人审核',
      settings: {
        provider: 'openai-compatible',
        model: 'private-review',
        url: reviewModel.url,
        secret,
      },
    })
    const settings = await json('GET', '/api/settings/models')
    await json('PUT', '/api/settings/models', {
      expectedRevision: settings.revision,
      preferences: { ...settings.preferences, primaryId: shared.id },
    })
    assert.equal((await detail(first)).eligible, true)
    assert.equal(notes.writes(first.operationId), 0)
    assert.equal(
      (
        await api('POST', approvals + first.approvalId + '/decisions', {
          decision: 'approved',
          digest: first.digest,
          actor: 'assistant',
        })
      ).status,
      400,
    )
    assert.equal(
      (
        await api('POST', approvals + first.approvalId + '/delegation', {
          ...ruleInput(first),
          digest: '0'.repeat(64),
        })
      ).status,
      409,
    )
    assert.equal(
      (await api('POST', approvals + first.approvalId + '/delegation', ruleInput(first), ''))
        .status,
      401,
    )
    assert.equal(
      (await api('GET', '/api/approval-delegations?asEmployee=' + employee.id)).status,
      403,
    )
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } })
    page.setDefaultTimeout(12000)
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await openWorkbenchPage(page, base + '/#attention', 'signed-in')
    await page
      .locator('[data-attention-id="' + first.approvalId + '"]')
      .getByRole('button')
      .click()
    const panel = page.getByRole('dialog')
    await panel.locator('summary').filter({ hasText: '完整参数' }).focus()
    await page.keyboard.press('Enter')
    assert.equal((await state(first)).approval, 'pending')
    await panel.locator('summary').filter({ hasText: '委托私人助手审批' }).click()
    await panel.getByLabel('适用范围').selectOption('source')
    await panel.getByLabel('批准条件').fill('仅批准设备内部备注')
    const localExpiry = await page.evaluate(() => {
      const date = new Date(Date.now() + 7 * 86400000)
      return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    })
    await panel.getByLabel('委托有效至').fill(localExpiry)
    if (process.env.TELOA_UI_EVIDENCE)
      await page.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-delegation-form.png'),
      })
    hold('first')
    await panel.getByRole('button', { name: '委托私人助手审批' }).click()
    await seen.get('first').promise
    assert.equal(
      (await pending()).items.some((r) => r.id === first.approvalId),
      false,
    )
    const d = await detail(first),
      rid = d.rule.id
    assert.equal(d.rule.scope, 'source')
    assert.equal(d.rule.objectId, source.id)
    assert.equal(d.rule.objectName, '本地设备来源')
    assert.equal((await state(first)).approval, 'pending')
    assert.equal(notes.writes(first.operationId), 0)
    held.get('first').resolve()
    const done = await until(
      () => state(first),
      (r) => !!r.receipt,
      'external note receipt',
    )
    assert.equal(done.decidedBy, 'assistant')
    assert.equal(done.receipt, notes.receipt(done.operationId))
    assert.equal(notes.writes(done.operationId), 1)
    await panel.getByText('助手已代批', { exact: false }).first().waitFor()
    assert.equal(new URL(page.url()).hash, '#attention?item=' + first.approvalId)
    await page.reload()
    await panel.getByText(done.receipt, { exact: false }).first().waitFor()
    assert.ok((await json('GET', '/workbench/attention/' + first.approvalId)).resolvedAt)
    assert.equal(notes.writes(done.operationId), 1)
    if (process.env.TELOA_UI_EVIDENCE)
      await page.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-delegation-approved.png'),
      })
    assert.equal(
      (await pending()).items.some((r) => r.id === first.approvalId),
      false,
    )
    const review = await detail(first)
    assert.ok(review.review.executionId)
    assert.equal(review.review.state, 'approved')
    assert.deepEqual(reviewModel.requests, [
      { model: 'private-review', toolCount: 0, digest: first.digest },
    ])
    const attempts = await ctx.database.pool.query(
      'SELECT requested_model,status,usage FROM agent_model_attempts WHERE execution_id=$1',
      [review.review.executionId],
    )
    assert.equal(attempts.rowCount, 1)
    assert.equal(attempts.rows[0].requested_model, 'private-review')
    assert.equal(attempts.rows[0].status, 'completed')
    assert.equal(attempts.rows[0].usage.input, 24)
    assert.equal(attempts.rows[0].usage.output, 17)
    const big = await request('large'),
      bigResult = await until(
        () => state(big),
        (r) => !!r.receipt,
        'complete oversized approved parameters',
      )
    assert.equal(notes.writes(big.operationId), 1)
    assert.equal(bigResult.decidedBy, 'assistant')
    assert.ok(
      (
        await ctx.database.pool.query(
          "SELECT 1 FROM execution_files WHERE id=$1 AND complete AND purpose->>'kind'='parameters'",
          [big.operationId],
        )
      ).rowCount,
    )
    for (const key of ['reject', 'unsure', 'malformed', 'wrong']) {
      const entry = await request(key)
      await until(
        () => detail(entry),
        (r) => r.review?.state === (key === 'reject' ? 'rejected' : 'referred'),
        key + ' decision',
      )
      const result = await state(entry)
      assert.equal(result.approval, key === 'reject' ? 'rejected' : 'pending')
      assert.equal(notes.writes(entry.operationId), 0)
      assert.equal(
        (await pending()).items.some((r) => r.id === entry.approvalId),
        key !== 'reject',
      )
    }
    const outside = await request('outside')
    assert.equal((await detail(outside)).review, null)
    assert.equal((await state(outside)).approval, 'pending')
    const own = await request('owner')
    assert.equal((await detail(own)).eligible, false)
    assert.equal(
      (await api('POST', approvals + own.approvalId + '/delegation', ruleInput(own))).status,
      403,
    )
    hold('race')
    const race = await request('race')
    await seen.get('race').promise
    await decision(race, 'rejected')
    held.get('race').resolve()
    assert.equal((await detail(race)).review.state, 'superseded')
    assert.equal((await state(race)).decidedBy, 'owner')
    assert.equal(notes.writes(race.operationId), 0)

    async function background(action) {
      const s = await json('GET', '/api/background-control')
      return json('POST', '/api/background-control', {
        requestId: randomUUID(),
        action,
        expectedVersion: s.version,
        reason: '验证委托撤回',
      })
    }
    hold('held')
    const stopped = await request('held')
    await seen.get('held').promise
    await background('pause')
    held.get('held').resolve()
    await until(
      () => state(stopped),
      (r) => r.approval === 'approved',
      'decision recorded during pause',
    )
    assert.equal(notes.writes(stopped.operationId), 0)
    await json('DELETE', '/api/approval-delegations/' + rid)
    await until(
      () => state(stopped),
      (r) => r.approval === 'pending',
      'owner can reconsider unsent operation',
    )
    await background('resume')
    assert.equal(notes.writes(stopped.operationId), 0)
    assert.ok((await pending()).items.some((r) => r.id === stopped.approvalId))
    await decision(stopped, 'approved')
    assert.equal(
      (
        await until(
          () => state(stopped),
          (r) => !!r.receipt,
          'explicit owner approval',
        )
      ).decidedBy,
      'owner',
    )
    assert.equal(notes.writes(stopped.operationId), 1)
    const actors = await ctx.database.pool.query(
      `SELECT d.actor_id,d.delegated_rule,a.owner_id FROM approval_decisions d
       JOIN work_approvals a ON a.id=d.approval_id WHERE a.id=$1`,
      [stopped.approvalId],
    )
    assert.equal(actors.rowCount, 2)
    assert.ok(actors.rows.some((r) => r.delegated_rule === rid && r.actor_id === null))
    assert.ok(actors.rows.some((r) => r.delegated_rule === null && r.actor_id === r.owner_id))
    // The clock can move backwards between the delegated decision and the owner's reconsideration.
    await ctx.database.pool.query(
      `UPDATE approval_decisions SET created_at=(
        SELECT created_at - interval '1 second' FROM approval_decisions WHERE approval_id=$1 AND delegated_rule=$2
      ) WHERE approval_id=$1 AND actor_id IS NOT NULL`,
      [stopped.approvalId, rid],
    )
    assert.deepEqual(
      (await detail(stopped)).decisions.map((d) => [d.by, d.decision, d.digest]),
      [
        ['assistant', 'approved', stopped.digest],
        ['owner', 'approved', stopped.digest],
      ],
    )
    assert.equal(
      (await api('POST', approvals + stopped.approvalId + '/delegation', ruleInput(stopped)))
        .status,
      409,
    )
    hold('expired')
    const expires = await request('expired')
    const mandate = { ...ruleInput(expires), scope: 'record' },
      grant = await json('POST', approvals + expires.approvalId + '/delegation', mandate)
    assert.deepEqual(
      await json('POST', approvals + expires.approvalId + '/delegation', mandate),
      grant,
    )
    assert.equal(
      (
        await api('POST', approvals + expires.approvalId + '/delegation', {
          ...mandate,
          scope: 'source',
        })
      ).status,
      409,
    )
    await seen.get('expired').promise
    const sibling = await request('sibling')
    assert.equal((await detail(sibling)).rule, null)
    assert.equal((await detail(sibling)).review, null)
    assert.equal((await state(sibling)).approval, 'pending')
    assert.equal(notes.writes(sibling.operationId), 0)
    assert.equal(
      (await api('POST', approvals + sibling.approvalId + '/delegation', ruleInput(sibling)))
        .status,
      409,
    )
    // Expire this grant while its review is held, after the active scope checks.
    const expiration = await ctx.database.pool.query(
      `UPDATE approval_delegations SET expires_at=clock_timestamp()-interval '1 second'
       WHERE id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
      [grant.id],
    )
    assert.equal(expiration.rowCount, 1)
    held.get('expired').resolve()
    await until(
      () => detail(expires),
      (r) => r.review?.state === 'referred',
      'mandate expires during model run',
    )
    assert.equal((await state(expires)).approval, 'pending')
    assert.equal(notes.writes(expires.operationId), 0)
    assert.deepEqual(
      questions.sort(),
      [
        'first',
        'large',
        'reject',
        'unsure',
        'wrong',
        'malformed',
        'race',
        'held',
        'expired',
      ].sort(),
    )
    const scopedRows = await ctx.database.pool.query(
      'SELECT j.conversation_id,e.node_id,p.environment_id FROM delegated_tool_reviews j JOIN executions e ON e.conversation_id=j.conversation_id JOIN node_bindings p ON p.node_id=e.node_id',
    )
    for (const r of scopedRows.rows) {
      assert.equal(r.node_id, f.pairing.binding.nodeId)
      assert.equal(
        (await api('GET', '/conversations/' + r.conversation_id + '/messages')).ok,
        false,
      )
    }
    const invalid = await notes.signed(2, [], join(f.dir, 'invalid.json'))
    await writeFile(invalid, '{}')
    await assert.rejects(readAssessments(invalid, notes.publicKey))
    const apply = async (file) => {
      const doc = await readAssessments(file, notes.publicKey)
      await ctx.database.transaction((c) => installAssessments(c, doc))
    }
    const withdrawn = await notes.signed(2, [], join(f.dir, 'empty.json'))
    await apply(withdrawn)
    await assert.rejects(apply(notes.file), /revision conflict/)
    assert.equal((await detail(outside)).eligible, false)
  },
)
