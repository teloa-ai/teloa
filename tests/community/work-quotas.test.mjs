import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, recordSource, publishRecords } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'

test(
  'assignment, plan and owner limits are effective before model issue and editable from the original workbench',
  { timeout: 150000 },
  async (t) => {
    const { ctx, json, api, base, endpoint, dir, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const clock = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const team = await recordTeam(json, '额度验收'),
      root = '/api/teams/' + team.id
    const employee = team.employees[0],
      plan = team.resources.find((r) => r.resource.kind === 'plan'),
      recordType = team.resources.find((r) => r.resource.kind === 'record-type')
    const journal = new NodeJournal(join(dir, 'quota-node.sqlite'))
    const pairing = await json('POST', '/api/nodes', {
      teamId: team.id,
      nodeKey: publicIdentity(journal.key),
    })
    const calls = []
    const node = new TeloaNode(journal, pairing, async (turn) => {
      const context = JSON.parse(turn.text.split('\nWork context: ')[1])
      calls.push(context.source.externalId)
      turn.onUsage({ input: 24, output: 11 })
      return JSON.stringify({
        action: 'submit',
        report: {
          title: 'Synthetic report',
          body: 'Reviewed one synthetic record.',
          basis: context.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    const started = Promise.withResolvers(),
      connection = node.connect(endpoint, started.resolve)
    let browser, intercept
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, opts) => {
      if (
        intercept &&
        new URL(typeof url === 'string' ? url : (url.url ?? url.toString())).pathname.match(
          /^\/node\/turns\/[^/]+\/input$/,
        )
      ) {
        const gate = intercept
        intercept = null
        gate.seen.resolve()
        await gate.release.promise
      }
      return originalFetch(url, opts)
    }
    const release = Promise.withResolvers()
    closePeers(async () => {
      release.resolve()
      globalThis.fetch = originalFetch
      await browser?.close()
      await node.stop()
      await connection
      journal.close()
      await clock.close()
    })
    await started.promise
    const account = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'account',
      name: 'Budget owner',
      settings: { principal: 'a', secret: { mode: 'none' } },
    })
    const model = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'model',
      name: 'Metered model',
      settings: {
        provider: 'openai-compatible',
        model: 'fixture',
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
    const source = await recordSource(json, team, 'Synthetic limits feed')
    await json('POST', root + '/employees/' + employee.id + '/record-grants', {
      recordTypeId: recordType.id,
      sourceId: source.id,
      evidence: true,
    })
    const [first, second, third, fourth] = await publishRecords(
      ctx,
      json,
      team,
      source,
      ['one', 'two', 'three', 'four'].map((externalId) => ({
        externalId,
        fields: { title: externalId, severity: 'high', status: 'open' },
      })),
    )
    const planPath = root + '/plans/' + plan.id + '/budget',
      tasks = root + '/assignments',
      planRead = () => json('GET', planPath)
    const ownerLimit = async (totalRounds) => {
      const { version, concurrent, perNode, queueLimit } = await json('GET', '/api/work-capacity')
      return json('PUT', '/api/work-capacity', {
        expectedVersion: version,
        totalRounds,
        concurrent,
        perNode,
        queueLimit,
      })
    }
    const setPlan = (version, rounds, autoCeiling, assignment) =>
      json('PUT', planPath, { expectedVersion: version, rounds, autoCeiling, assignment })
    const defaultWork = { rounds: 2, autoCeiling: null }
    assert.equal((await api('GET', planPath, undefined, '')).status, 401)
    await setPlan((await planRead()).version, 1, 2, defaultWork)
    const assign = (fact, extra = {}) =>
      json('POST', tasks, {
        requestId: randomUUID(),
        action: 'assign',
        factId: fact.id,
        planId: plan.id,
        ...extra,
      })
    const runs = (id) => json('GET', tasks + '/' + id + '/runs')
    const waiting = (id, scope) =>
      until(
        () => runs(id),
        (r) => r.turns.some((u) => u.quotaScope === scope),
        'await ' + scope + ' limit',
      )
    const done = (id) =>
      until(
        () => runs(id),
        (r) => r.turns.some((u) => u.status === 'done'),
        'one signed team answer',
      )

    browser = await launchLoopbackFirefox()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1340, height: 920 } })
    page.setDefaultTimeout(14000)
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
          type: recordType.id,
          record: first.recordId,
          version: first.recordVersionId,
          fact: first.id,
        }),
    )
    const actions = await json(
      'GET',
      root +
        '/records/' +
        first.recordId +
        '/versions/' +
        first.recordVersionId +
        '/assignment-actions?fact=' +
        first.id,
    )
    await page.getByRole('button', { name: actions.actions[0].title, exact: true }).click()
    const form = page.getByRole('region', { name: '创建调查任务' })
    await form.locator('textarea').fill('Keep this synthetic task on hold until I raise its limit.')
    await form.getByRole('combobox').selectOption(plan.id)
    const rounds = form.getByRole('spinbutton', { name: '累计轮次上限', exact: true })
    assert.equal(await rounds.inputValue(), '2')
    await rounds.fill('0')
    await form.getByRole('combobox', { name: '累计 token 上限限制方式' }).selectOption('finite')
    await form.getByRole('spinbutton', { name: '累计 token 上限', exact: true }).fill('9000')
    const accepted = page.waitForResponse(
      (r) => r.url().endsWith(tasks) && r.request().method() === 'POST',
    )
    await form.getByRole('button', { name: '创建调查任务' }).click()
    const one = await (await accepted).json(),
      before = await waiting(one.taskId, 'work')
    assert.deepEqual([before.issued, before.budget.rounds, calls.length], [0, 0, 0])
    assert.equal(before.budget.resources.maxTokens, 9000)
    await page.goto(base + '/#attention')
    await page
      .locator('[data-attention-id="' + before.turns[0].id + '"]')
      .getByRole('button')
      .click()
    const panel = page.getByRole('dialog')
    const limitScope = panel.getByRole('combobox', { name: '修改额度范围' })
    const firstWait = panel.locator('[data-quota-turn="' + before.turns[0].id + '"]')
    await firstWait.getByText('当前职责累计额度', { exact: true }).waitFor()
    assert.match(await firstWait.innerText(), /累计轮次上限/)
    await limitScope.selectOption('workspace')
    await firstWait.getByText('当前职责累计额度', { exact: true }).waitFor()
    assert.deepEqual(calls, [])
    await limitScope.selectOption('work')
    await panel.getByRole('spinbutton', { name: '累计轮次上限', exact: true }).fill('1')
    await panel.getByRole('checkbox').check()
    await panel.getByRole('button', { name: '确认保存工作额度' }).click()
    await done(one.taskId)
    assert.deepEqual(calls, ['one'])
    const two = await assign(second)
    assert.equal((await done(two.taskId)).budget.rounds, 2)
    const filled = await planRead()
    assert.deepEqual([filled.issued, filled.rounds, filled.autoCeiling], [2, 2, 2])
    const three = await assign(third)
    const planWait = await waiting(three.taskId, 'plan')
    await page.goto(base + '/#tasks?item=' + three.taskId)
    const budget = page.locator('details').filter({
      has: page.locator('summary', { hasText: /^工作额度$/ }),
    })
    await budget.locator('summary').click()
    const planNotice = budget.locator('[data-quota-turn="' + planWait.turns[0].id + '"]')
    await planNotice.getByText('本计划累计额度', { exact: true }).waitFor()
    assert.equal(await budget.getByRole('combobox', { name: '修改额度范围' }).inputValue(), 'plan')
    assert.deepEqual(calls, ['one', 'two'])
    const same = await assign(third, { budget: { rounds: 55, autoCeiling: null } })
    assert.equal(same.taskId, three.taskId)
    assert.equal((await runs(same.taskId)).budget.rounds, 2)
    await clock.stopWorker()
    await setPlan(filled.version, 3, null, { rounds: 1, autoCeiling: null })
    assert.equal(
      (
        await api('PUT', planPath, {
          expectedVersion: filled.version,
          rounds: 999,
          autoCeiling: null,
          assignment: defaultWork,
        })
      ).status,
      409,
    )
    assert.equal((await runs(three.taskId)).issued, 0)
    clock.startWorker()
    await done(three.taskId)
    await planNotice.waitFor({ state: 'detached' })
    const now = await planRead()
    await setPlan(now.version, null, null, now.assignment)
    const seen = Promise.withResolvers()
    intercept = { seen, release }
    const four = await assign(fourth)
    await seen.promise
    await ownerLimit(3)
    release.resolve()
    const ownerWait = await waiting(four.taskId, 'workspace')
    assert.equal(ownerWait.issued, 0)
    await page.goto(base + '/#attention')
    await page
      .locator('[data-attention-id="' + ownerWait.turns[0].id + '"]')
      .getByRole('button')
      .click()
    const ownerNotice = panel.locator('[data-quota-turn="' + ownerWait.turns[0].id + '"]')
    await ownerNotice.getByText('本人全部工作累计额度', { exact: true }).waitFor()
    assert.match(await ownerNotice.innerText(), /本轮正在等待可用额度（累计轮次上限）/)
    assert.equal(await limitScope.inputValue(), 'workspace')
    assert.deepEqual(calls, ['one', 'two', 'three'])
    await ownerLimit(4)
    assert.equal((await done(four.taskId)).budget.rounds, 1)
    const total = await json('GET', '/api/work-capacity')
    assert.deepEqual([total.issued, total.reserved, total.active], [4, 0, 0])
    assert.deepEqual(calls, ['one', 'two', 'three', 'four'])
  },
)
