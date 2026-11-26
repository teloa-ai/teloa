import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'the source chat and task show the same held turn and clear it when the existing quotas allow a single run',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    let workCalls = 0
    const team = await f.staff('资料校对组', {
      driver: async (turn) => {
        const raw = turn.text.split('\nWork context: ')[1]
        if (!raw) return '可以交办的消息'
        workCalls++
        return JSON.stringify({
          action: 'submit',
          report: {
            title: '校对结果',
            body: '两项均已核对。',
            basis: JSON.parse(raw).source.basis,
            gaps: [],
            evidence: [],
          },
        })
      },
    })
    const chat = await f.open(team)
    const source = (await f.send(chat.id, '核对编号')).reply
    const { taskId } = await f.json(
      'POST',
      '/conversations/' + chat.id + '/messages/' + source.id + '/tasks',
      {
        requestId: randomUUID(),
        title: '校对两个编号',
        goal: '核对原编号',
        criteria: '给出差异',
        budget: { rounds: 0, autoCeiling: null },
      },
    )
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    t.after(() => worker.close())
    const cards =
      '/conversations/' +
      chat.id +
      '/task-cards?from=' +
      source.cursor +
      '&through=' +
      source.cursor
    const extract = () =>
      f.json('GET', cards).then((r) => r.items.find((item) => item.id === taskId))
    const first = await until(
      extract,
      (r) => r?.quotaWait?.scope === 'work',
      'work quota on the original message',
    )
    const held = first.quotaWait.turnId
    assert.deepEqual(first.quotaWait, { turnId: held, scope: 'work', measure: 'rounds' })
    assert.equal(
      (await f.json('GET', '/api/work/tasks/' + taskId + '/executions')).items.find(
        (r) => r.id === held,
      ).quotaWait.turnId,
      held,
    )
    assert.equal((await f.api('GET', cards + '&asEmployee=' + team.employee.id)).status, 403)
    const root = '/api/teams/' + team.team.id + '/assignments/' + taskId
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const sourcePage = await context.newPage()
    const taskPage = await browser.newPage({ locale: 'fr', viewport: { width: 1366, height: 844 } })
    assert.ok(
      (
        await taskPage.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const card = sourcePage.locator('[data-object-id="' + taskId + '"]')
    const notice = '[data-quota-turn="' + held + '"]'
    await sourcePage.goto(f.base + '/#conversation=' + chat.id, { waitUntil: 'domcontentloaded' })
    const fromSource = card.locator(notice)
    await fromSource.getByText('当前职责累计额度', { exact: true }).waitFor()
    assert.equal(await fromSource.getByRole('button').count(), 0)
    await taskPage.goto(f.base + '/#tasks?item=' + taskId + '&section=executions', {
      waitUntil: 'domcontentloaded',
    })
    await taskPage.locator('[data-execution-id="' + held + '"]').click()
    const fromTask = taskPage.locator('[data-execution-detail="' + held + '"]').locator(notice)
    await fromTask.getByText('Quota cumulé de ce travail', { exact: true }).waitFor()
    assert.match(await fromTask.innerText(), /Nombre maximal de tours/)
    const capacity = '/api/work-capacity'
    async function setTotal(totalRounds) {
      const { version, concurrent, perNode, queueLimit } = await f.json('GET', capacity)
      await f.json('PUT', capacity, {
        expectedVersion: version,
        totalRounds,
        concurrent,
        perNode,
        queueLimit,
      })
    }
    await setTotal(0)
    await until(
      extract,
      (r) => r?.quotaWait?.scope === 'workspace',
      'same turn now waits on the owner quota',
    )
    await fromSource.getByText('本人全部工作累计额度', { exact: true }).waitFor()
    await fromTask.getByText('Quota total de tous mes travaux', { exact: true }).waitFor()
    const { budget } = await f.json('GET', root + '/runs')
    await f.json('PUT', root + '/budget', {
      expectedVersion: budget.version,
      rounds: 1,
      autoCeiling: null,
    })
    assert.equal((await extract()).quotaWait.scope, 'workspace')
    assert.equal(workCalls, 0)
    await setTotal(1)
    await until(
      () => f.json('GET', root),
      (r) => r.state === 'awaiting-review',
      'admitted turn finished once',
    )
    await fromSource.waitFor({ state: 'detached' })
    await fromTask.waitFor({ state: 'detached' })
    assert.equal((await extract()).quotaWait, undefined)
    assert.equal((await f.json('GET', '/api/work/tasks/' + taskId + '/executions')).items.length, 1)
    assert.equal(workCalls, 1)
  },
)
