import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { test } from 'node:test'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import {
  answerMatchesTurn,
  publicIdentity,
  workAnswer,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { officialTeam, recordTeam } from './business-fixture.mjs'
import { collectAlerts } from './collection/alert-source.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { actionTarget } from './background/action-target.mjs'
import {
  proposeWhilePlanRevisits,
  repeatWhileSourceIsChanging,
} from './background/work-action-concurrency.mjs'
import { until } from './compose-project.mjs'
import { followUpAnswer, verifyEmployeeFollowUp } from './background/employee-follow-up.mjs'

test('a waiting receipt only names open gaps offered with this submission turn', () => {
  const gap = randomUUID()
  const answer = workAnswer.parse({ action: 'wait-for-evidence', gaps: [gap], reason: '缺少来源' })
  assert.equal(answerMatchesTurn(answer, 'submit', [gap]), true)
  assert.equal(answerMatchesTurn(answer, 'review', [gap]), false)
  assert.equal(answerMatchesTurn(answer, 'submit'), false)
  assert.equal(answerMatchesTurn(answer, 'submit', [randomUUID()]), false)
  assert.equal(workAnswer.safeParse({ ...answer, gaps: [gap, gap] }).success, false)
  assert.equal(workAnswer.safeParse({ ...answer, request: {} }).success, false)
})

test(
  'team employee proposes a scoped write; owner decisions and original-target read-back survive disconnection and rebinding',
  { timeout: 180000 },
  async (t) => {
    const { ctx, dir, api, json, endpoint, base, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const clock = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const token = randomUUID(),
      target = await actionTarget(join(dir, 'external.sqlite'), token)
    const journal = new NodeJournal(join(dir, 'team.sqlite'))
    let node, connection, browser
    closePeers(async () => {
      try {
        await node?.stop()
        await connection
      } finally {
        await browser?.close()
        journal.close()
        await target.close()
        await clock.close()
      }
    })
    const team = await recordTeam(json, '调查单联验团队', { ...officialTeam, version: '1.1.0' }),
      employee = team.employees[0],
      root = '/api/teams/' + team.id
    const pair = await json('POST', '/api/nodes', {
      teamId: team.id,
      nodeKey: publicIdentity(journal.key),
    })
    const connect = async () => {
      const driver = async (turn) => {
        const context = JSON.parse(turn.text.split('\nWork context: ')[1])
        if (context.followUp) {
          assert.ok(context.followUp.whenEvidenceIsMissing)
          turn.onUsage({ input: 12, output: 8 })
          return JSON.stringify(followUpAnswer(context))
        }
        const action = context.availableActions?.[0]
        return JSON.stringify({
          action: 'submit',
          report: {
            title: '合成调查记录',
            body: '仅使用所给来源。',
            basis: context.source.basis,
            evidence: [],
            gaps:
              context.source.externalId === 'disconnected'
                ? [
                    { key: 'timeline', title: '时间线' },
                    { key: 'duty-record', title: '值班记录' },
                  ]
                : [],
          },
          ...(action && context.source.externalId === 'disconnected'
            ? {
                request: {
                  actionId: action.id,
                  parameters: { subject: '复核合成告警', description: '仅用于应用回查验收。' },
                },
              }
            : {}),
        })
      }
      node = new TeloaNode(journal, pair, driver)
      const ready = Promise.withResolvers()
      connection = node.connect(endpoint, ready.resolve)
      await ready.promise
    }
    await connect()
    const none = { mode: 'none' },
      teamId = team.id
    const create = (kind, name, settings) =>
      json('POST', '/api/accounts', { teamId, kind, name, settings })
    const credential = await json('POST', '/api/credentials', {
      teamId,
      name: '合成工单认证',
      value: token,
    })
    const account = await create('account', '验收员工账号', {
      principal: 'analyst',
      secret: { mode: 'platform', credentialId: credential.id },
    })
    const model = await create('model', '合成回复', {
      provider: 'openai-compatible',
      model: 'synthetic',
      url: 'http://127.0.0.1:9/v1',
      secret: none,
    })
    const app = team.resources.find((r) => r.resource.key === 'investigation-tickets')
    const action = team.resources.find((r) => r.resource.key === 'request-ticket')
    const plan = team.resources.find((r) => r.resource.kind === 'plan')
    const resource = (id, type, reference) =>
      json('PUT', root + '/resources/' + id + '/bindings', { type, reference })
    for (const [type, id] of [
      ['account', account.id],
      ['model', model.id],
    ])
      await resource(employee.resourceId, type, id)
    await json('PUT', root + '/resources/' + employee.resourceId + '/enabled', { enabled: true })
    const { source, facts, getFact } = await collectAlerts(t, json, team, [
      'disconnected',
      'reject',
      'expire',
      'unknown',
      'no-connection',
      'withdraw-lookup',
      'explicit-extra-connection',
      'revoked-extra-connection',
    ])
    const [lost, reject, expire, unseen, missing, changed, routed, withdrawnRoute] = facts
    await json('POST', root + '/employees/' + employee.id + '/record-grants', {
      recordTypeId: lost.recordTypeId,
      sourceId: source.id,
      evidence: true,
    })
    const grants = root + '/employees/' + employee.id + '/grants'
    const addGrant = (tool) =>
      json('POST', grants, { applicationId: app.id, accountId: account.id, tool })
    const assign = async (fact) => {
      const task = await json('POST', root + '/assignments', {
        requestId: randomUUID(),
        action: 'assign',
        planId: plan.id,
        factId: fact.id,
      })
      return root + '/assignments/' + task.taskId
    }
    const without = await assign(missing)
    await until(
      () => json('GET', without + '/delivery'),
      (d) => d.versions.length === 1,
      'report without ticket connection',
    )
    assert.equal((await json('GET', without + '/actions')).actions[0].available, false)
    const original = await create('connection', '原调查系统', {
      url: target.url('original'),
      secret: none,
    })
    const alternate = await create('connection', '替换后的系统', {
      url: target.url('replacement'),
      secret: none,
    })
    await resource(app.id, 'connection', original.id)
    const write = await addGrant('create-ticket')
    const ticket = {
      requestId: randomUUID(),
      actionId: action.id,
      parameters: { subject: '合成记录', description: '核对本次合成记录。' },
    }
    assert.notEqual((await api('POST', without + '/actions', ticket)).status, 200)
    const lookup = await addGrant('find-ticket')
    const fields = (await json('GET', without + '/actions')).actions[0].parameters
    assert.deepEqual(
      fields.map((f) => [f.key, f.required]),
      [
        ['subject', true],
        ['description', true],
      ],
    )
    for (const parameters of [
      { subject: '缺少内容' },
      { subject: 'x', description: ' ' },
      { subject: 'x', description: 2 },
      { ...ticket.parameters, extra: 'unapproved' },
    ])
      assert.equal(
        (
          await api('POST', without + '/actions', {
            ...ticket,
            requestId: randomUUID(),
            parameters,
          })
        ).status,
        422,
      )
    const task = await assign(lost)
    const entry = (
      await until(
        () => json('GET', task + '/actions'),
        (a) => a.calls.length === 1,
        'employee requests approval',
      ).catch(async (error) => {
        const state = await json('GET', task + '/actions')
        const turns = (
          await ctx.database.pool.query('SELECT status,reason FROM work_turns WHERE task_id=$1', [
            task.split('/').at(-1),
          ])
        ).rows
        throw new Error(
          error.message +
            ' ' +
            JSON.stringify({
              availability: state.actions.map((a) => [a.available, a.reason]),
              turns,
            }),
        )
      })
    ).calls[0]
    const decision = (record, choice, digest = record.digest) =>
      api('POST', '/api/approvals/' + record.approvalId + '/decisions', {
        decision: choice,
        digest,
      })
    const read = async (path, id) =>
      (await json('GET', path + '/actions')).calls.find((x) => x.operationId === id)
    assert.equal(entry.approval, 'pending')
    assert.equal(
      (await json('GET', '/api/approvals/' + entry.approvalId + '/delegation')).eligible,
      false,
    )
    assert.equal(
      (
        await api('POST', '/api/approvals/' + entry.approvalId + '/delegation', {
          requestId: randomUUID(),
          digest: entry.digest,
          criteria: '本人专批事项',
          scope: 'record',
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
        })
      ).status,
      403,
    )
    assert.equal(entry.source.connection, original.name)
    assert.equal(entry.source.recordVersionId, lost.recordVersionId)
    assert.equal(entry.parameters.source.externalId, lost.externalId)
    assert.equal(entry.parameters.content.subject, '复核合成告警')
    assert.equal(JSON.stringify(entry).includes(token), false)
    assert.equal((await decision(entry, 'approved', '0'.repeat(64))).status, 409)
    assert.equal(
      (await api('POST', '/node/operations/' + entry.operationId + '/access', {})).status,
      403,
    )
    assert.deepEqual(target.calls(entry.operationId), [])
    const request = async (fact) => {
      const path = await assign(fact),
        body = { ...ticket, requestId: randomUUID() }
      const [record, retried] = await Promise.all([
        json('POST', path + '/actions', body),
        json('POST', path + '/actions', body),
      ])
      assert.equal(retried.operationId, record.operationId)
      assert.equal(
        (await api('POST', path + '/actions', { ...body, parameters: { subject: 'changed' } }))
          .status,
        409,
      )
      return { path, record }
    }
    const extraAccess = (grant) => grants + '/' + grant.id + '/connections/' + alternate.id
    const pinExtra = async (fact) => {
      const path = await assign(fact)
      await ctx.database.pool.query(
        'INSERT INTO assignment_application_connections(task_id,application_id,connection_id) VALUES($1,$2,$3)',
        [path.split('/').at(-1), app.id, alternate.id],
      )
      return path
    }
    const pinned = await pinExtra(routed)
    const proposal = () => ({ ...ticket, requestId: randomUUID() })
    assert.equal((await api('POST', pinned + '/actions', proposal())).status, 403)
    await json('PUT', extraAccess(write), { allowed: true })
    await json('PUT', extraAccess(lookup), { allowed: true })
    const withExtra = await json('POST', pinned + '/actions', proposal())
    assert.equal(withExtra.source.connection, alternate.name)
    assert.equal((await decision(withExtra, 'approved')).status, 200)
    await until(
      () => read(pinned, withExtra.operationId),
      (record) => Boolean(record?.receipt),
      'selected secondary destination',
    )
    assert.deepEqual(target.calls(withExtra.operationId), [
      { destination: 'replacement', method: 'POST' },
      { destination: 'replacement', method: 'GET' },
    ])
    const disabled = await pinExtra(withdrawnRoute)
    const waiting = await json('POST', disabled + '/actions', proposal())
    await clock.stopWorker()
    assert.equal((await decision(waiting, 'approved')).status, 200)
    await json('PUT', extraAccess(lookup), { allowed: false })
    clock.startWorker()
    await until(
      () => read(disabled, waiting.operationId),
      (record) => record?.state === 'cancelled',
      'selected connection authorization revoked',
    )
    assert.deepEqual(target.calls(waiting.operationId), [])
    browser = await firefox.launch()
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1360, height: 900 },
    })
    const page = await context.newPage(),
      pageErrors = []
    page.setDefaultTimeout(12000)
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page
      .getByRole('navigation', { name: '工作台', exact: true })
      .getByRole('button', { name: '需要你', exact: true })
      .click()
    const panel = page.getByRole('dialog')
    const open = async (record) => {
      await page
        .locator('[data-attention-id="' + record.approvalId + '"]')
        .getByRole('button')
        .click()
      await panel.getByRole('button', { name: '允许一次' }).waitFor()
      assert.ok((await panel.textContent()).includes(record.digest))
    }
    const declined = await request(reject)
    await open(declined.record)
    if (process.env.TELOA_UI_EVIDENCE)
      await page.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-tool-approval.png'),
      })
    const other = await page.context().newPage()
    other.setDefaultTimeout(12000)
    await other.goto(base + '/#attention')
    await other
      .locator('[data-attention-id="' + declined.record.approvalId + '"]')
      .getByRole('button')
      .click()
    const counterpart = other.getByRole('dialog')
    await counterpart.getByRole('button', { name: '允许一次' }).waitFor()
    await panel.getByRole('button', { name: '拒绝', exact: true }).click()
    await panel.getByText('已拒绝', { exact: true }).waitFor()
    await counterpart.getByText('已拒绝', { exact: true }).waitFor()
    assert.equal(await counterpart.getByRole('button', { name: '允许一次' }).count(), 0)
    await other.keyboard.press('Escape')
    const count = (tab) => tab.locator('aside nav button[aria-current="page"]').first().innerText()
    await until(
      async () => [await count(page), await count(other)],
      (rows) => rows[0] === rows[1] && /\d/.test(rows[0]),
      'shared attention badge',
    )
    await other.close()
    await page.keyboard.press('Escape')
    await until(
      () => read(declined.path, declined.record.operationId),
      (r) => r.state === 'cancelled',
      'reject',
    )
    assert.deepEqual(target.calls(declined.record.operationId), [])
    const expired = await request(expire)
    await open(expired.record)
    await ctx.database.transaction(async (client) => {
      await client.query(
        "UPDATE work_approvals SET expires_at=now()-interval '1 second' WHERE id=$1",
        [expired.record.approvalId],
      )
      await client.query(
        "INSERT INTO workflow_notifications(execution_id,kind) VALUES($1,'refresh')",
        [expired.record.executionId],
      )
    })
    assert.equal((await decision(expired.record, 'approved')).status, 409)
    await until(
      () => read(expired.path, expired.record.operationId),
      (r) => r.approval === 'expired',
      'expiry',
    )
    await panel.getByText('已过期', { exact: true }).waitFor()
    assert.equal(await panel.getByRole('button', { name: '允许一次' }).count(), 0)
    await page.keyboard.press('Escape')
    assert.deepEqual(target.calls(expired.record.operationId), [])
    const revoked = await request(changed)
    await clock.stopWorker()
    assert.equal((await decision(revoked.record, 'approved')).status, 200)
    await json('DELETE', grants + '/' + lookup.id)
    clock.startWorker()
    await until(
      () => read(revoked.path, revoked.record.operationId),
      (r) => r.state === 'cancelled',
      'lookup revoked after approval',
    )
    assert.deepEqual(target.calls(revoked.record.operationId), [])
    await addGrant('find-ticket')
    const unknownPath = await assign(unseen)
    const unknownInput = { ...ticket, requestId: randomUUID() }
    const record = await proposeWhilePlanRevisits({
      ctx,
      owner: await json('GET', '/api/session'),
      team: team.id,
      task: unknownPath.split('/').at(-1),
      input: unknownInput,
      revisit: () => assign(unseen),
      expectedPath: unknownPath,
    })
    const unknown = { path: unknownPath, record }
    target.fault(unknown.record.operationId, 'unknown')
    assert.equal((await decision(unknown.record, 'approved')).status, 200)
    await until(
      () => read(unknown.path, unknown.record.operationId),
      (r) => r.state === 'needs-review',
      'unverified external receipt',
    )
    assert.deepEqual(
      target.calls(unknown.record.operationId).map((c) => c.method),
      ['POST', 'GET'],
    )
    const actionPath = unknown.path + '/actions'
    const [duplicate, replay, changedRequest] = await repeatWhileSourceIsChanging(
      ctx,
      unknown.record,
      () =>
        Promise.all([
          api('POST', actionPath, { ...ticket, requestId: randomUUID() }),
          api('POST', actionPath, unknownInput),
          api('POST', actionPath, {
            ...unknownInput,
            parameters: { ...ticket.parameters, subject: '改动的合成标题' },
          }),
        ]),
      () => json('GET', actionPath),
    )
    assert.equal(replay.status, 200)
    const originalReceipt = await replay.json()
    assert.equal(originalReceipt.operationId, unknown.record.operationId)
    assert.equal(originalReceipt.state, 'needs-review')
    assert.equal(changedRequest.status, 409)
    assert.deepEqual(await changedRequest.json(), { error: 'work_action_request_changed' })
    assert.equal(duplicate.status, 409)
    assert.deepEqual(await duplicate.json(), { error: 'work_action_already_requested' })
    assert.deepEqual(
      target.calls(unknown.record.operationId).map((c) => c.method),
      ['POST', 'GET'],
    )
    target.fault(entry.operationId, 'hold')
    await open(entry)
    assert.ok((await panel.textContent()).includes('原调查系统'))
    assert.ok((await panel.textContent()).includes(employee.name))
    await panel.getByRole('button', { name: '允许一次' }).click()
    await until(() => target.record(entry.operationId), Boolean, 'external system committed')
    await node.stop()
    await connection
    await until(
      () => read(task, entry.operationId),
      (r) => r.state === 'needs-review',
      'unacknowledged external result',
    )
    await resource(app.id, 'connection', alternate.id)
    await json('DELETE', grants + '/' + write.id)
    await connect()
    const found = await until(
      () => read(task, entry.operationId),
      (r) => Boolean(r.receipt),
      'read back on original connection without new write rights',
    )
    assert.equal(found.receipt, target.record(entry.operationId).reference)
    assert.deepEqual(JSON.parse(target.record(entry.operationId).body), entry.parameters)
    assert.deepEqual(target.calls(entry.operationId), [
      { destination: 'original', method: 'POST' },
      { destination: 'original', method: 'GET' },
    ])
    assert.equal((await decision(entry, 'approved')).status, 200)
    const delivery = await json('GET', task + '/delivery')
    assert.equal(delivery.versions.length, 1)
    assert.equal(delivery.versions[0].status, 'submitted')
    await json('POST', task + '/delivery/commands', {
      requestId: randomUUID(),
      action: 'review',
      version: delivery.versions[0].version,
      reportId: delivery.versions[0].id,
      decision: 'accept',
      reason: '已核对本轮来源和独立工单回执。两项材料仍待补齐。',
    })
    const followUp = await json('GET', task + '/delivery/follow-up')
    assert.ok(followUp.taskId)
    assert.deepEqual(
      followUp.gaps.map((gap) => gap.status),
      ['open', 'open'],
    )
    assert.equal((await getFact(lost.id)).fields.status, 'open')
    assert.equal(target.calls(entry.operationId).length, 2)
    assert.equal(
      (await api('GET', '/api/approvals/' + entry.approvalId, undefined, '')).status,
      401,
    )
    await panel.getByRole('link').click()
    await page.waitForURL('**/#business?**')
    await page.getByText(lost.externalId, { exact: false }).first().waitFor()
    await verifyEmployeeFollowUp({
      json,
      team,
      parent: task,
      page,
      base,
      fact: lost,
      linked: followUp,
    })
    assert.equal(target.calls(entry.operationId).length, 2)
    assert.deepEqual(pageErrors, [])
  },
)
