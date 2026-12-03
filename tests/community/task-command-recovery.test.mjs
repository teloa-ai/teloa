import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { openWorkbenchAccount } from './open-workbench-page.mjs'

async function recoveryFixture(t) {
  const f = await employeeDialogueFixture(t),
    a = await f.staff('交付核对组')
  const p = await f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: { title: '确认工作进度', goal: '核对', employeeIds: [a.employee.id] },
  })
  async function create(title) {
    return f.json('POST', '/api/projects/' + p.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: a.employee.id,
      title,
      goal: '核对',
      criteria: '提交说明',
    })
  }
  const task = await create('暂停与取消的原任务'),
    other = await create('另一个任务')
  const root = '/api/teams/' + a.team.id + '/assignments/' + task.taskId
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  assert.equal(
    (
      await page.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).status(),
    200,
  )
  const open = (id) => page.goto(f.base + '/#tasks?item=' + id + '&team=' + a.team.id)
  const detail = page.locator('[data-teloa-pane="detail"]')
  return { f, task, other, root, page, open, detail }
}

test('the work detail only offers actions on the selected object and can reread it in place', async (t) => {
  const { f, task, other, page, open, detail } = await recoveryFixture(t)
  const taskPath = '/api/work/tasks/' + task.taskId
  const wrongTask = await f.json('GET', '/api/work/tasks/' + other.taskId)
  const { items: plans } = await f.json('GET', '/api/work/plans?team=' + wrongTask.teamId)
  const plan = await f.json('GET', '/api/work/plans/' + plans[0].id)
  let wrong = wrongTask
  const reads = []
  await page.route(f.base + taskPath, (route) => {
    reads.push(route.request().method())
    return wrong ? route.fulfill({ json: wrong }) : route.continue()
  })
  await open(task.taskId)
  await detail.locator('h2, [role="alert"]').first().waitFor()
  assert.equal(await detail.getByRole('heading', { name: wrongTask.title }).count(), 0)
  assert.equal(await detail.getByRole('button', { name: '暂停任务' }).count(), 0)
  const retry = detail.getByRole('button', { name: '重试', exact: true })
  await retry.waitFor()
  wrong = { ...plan, id: task.taskId }
  const mismatched = page.waitForResponse((r) => r.url() === f.base + taskPath && r.ok())
  await retry.press('Enter')
  await mismatched
  await detail.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' }).waitFor()
  assert.equal(await detail.getByRole('heading', { name: plan.title }).count(), 0)
  wrong = null
  await retry.press('Enter')
  await detail.getByRole('heading', { name: '暂停与取消的原任务' }).waitFor()
  await detail.getByRole('button', { name: '暂停任务' }).waitFor()
  assert.ok(reads.length >= 3 && reads.every((method) => method === 'GET'))

  const planPath = '/api/work/plans/' + plan.id
  await page.route(f.base + planPath, (route) =>
    route.fulfill({ json: { ...wrongTask, id: plan.id } }),
  )
  await page.goto(f.base + '/#plans?item=' + plan.id, { waitUntil: 'commit' })
  await detail.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' }).waitFor()
  assert.equal(await detail.getByRole('heading', { name: wrongTask.title }).count(), 0)
  await page.unroute(f.base + planPath)
  await retry.press('Enter')
  await detail.getByRole('heading', { name: plan.title, exact: true }).waitFor()
})

async function loseInitialReceipts(page, backend, dropBeforeWrite) {
  const bodies = []
  await page.route('**' + backend, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const input = route.request().postDataJSON()
    const previous = bodies.filter((row) => row.requestId === input.requestId).length
    bodies.push(input)
    if (previous === 0 && input.action === dropBeforeWrite)
      return route.fulfill({ status: 503, json: { error: 'request_did_not_arrive' } })
    const response = await route.fetch()
    assert.ok(response.ok())
    if (previous === (input.action === dropBeforeWrite ? 1 : 0))
      return route.fulfill({ status: 503, json: { error: 'response_was_lost' } })
    return route.fulfill({ response })
  })
  return bodies
}

test(
  'the owner can reconcile a committed task pause and cancellation after refresh, only on the original task',
  { timeout: 85000 },
  async (t) => {
    const { f, task, other, root, page, open, detail } = await recoveryFixture(t)
    const backend = root + '/control'
    const recover = detail.getByRole('button', { name: '核对未完成请求', exact: true })
    const bodies = await loseInitialReceipts(page, backend, 'cancel')
    const receiptLookups = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith(backend + '/requests/')) {
        assert.equal(request.method(), 'GET')
        receiptLookups.push(request.url())
      }
    })
    await open(task.taskId)
    for (const [label, action, state] of [
      ['暂停任务', 'pause', 'paused'],
      ['取消任务', 'cancel', 'cancelled'],
    ]) {
      const message = '核对后' + label
      await detail.getByRole('button', { name: label, exact: true }).click()
      const reason = detail.getByRole('textbox', { name: '操作原因' })
      await reason.fill(message)
      const posted = page.waitForResponse(
        (r) => r.url().endsWith(backend) && r.request().method() === 'POST' && r.status() === 503,
      )
      await detail
        .locator('form')
        .filter({ has: page.getByRole('textbox', { name: '操作原因' }) })
        .getByRole('button', { name: label, exact: true })
        .click()
      await posted
      if (action === 'cancel') {
        const cancelled = () => bodies.filter((r) => r.action === 'cancel')
        const resend = detail.getByRole('button', { name: '重新提交原请求' })
        await page.route(
          '**' + backend + '/requests/**',
          async (route) => {
            const actual = await (await route.fetch()).json()
            return route.fulfill({ json: { ...actual, requestId: randomUUID() } })
          },
          { times: 1 },
        )
        await recover.click()
        await detail.getByRole('alert').filter({ hasText: '核对失败' }).waitFor()
        assert.equal(await resend.count(), 0)
        await recover.click()
        await resend.waitFor({ timeout: 6000 })
        assert.equal((await f.json('GET', '/api/work/tasks/' + task.taskId)).state, 'paused')
        assert.equal(cancelled().length, 1)
        const lost = page.waitForResponse((r) => r.url().endsWith(backend) && r.status() === 503)
        await resend.click()
        await lost
        assert.deepEqual(cancelled(), [cancelled()[0], cancelled()[0]])
      }
      assert.equal((await f.json('GET', '/api/work/tasks/' + task.taskId)).state, state)
      await page.reload()
      await open(other.taskId)
      await detail.getByRole('heading', { name: '另一个任务' }).waitFor()
      assert.equal(await recover.count(), 0)
      const responsibility = '**' + root + '/responsibility'
      const waiting = Promise.withResolvers()
      const release = Promise.withResolvers()
      const delayed = async (route) => {
        waiting.resolve()
        await release.promise
        return route.continue().catch(() => {})
      }
      await page.route(responsibility, delayed)
      await open(task.taskId)
      try {
        await waiting.promise
        await detail.getByRole('heading', { name: '暂停与取消的原任务' }).waitFor()
        await recover.waitFor()
        assert.ok((await detail.innerText()).includes(message))
        await recover.scrollIntoViewIfNeeded()
        const button = await recover.boundingBox()
        await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2)
        await page.mouse.down()
        const checked = page.waitForResponse(
          (r) => r.url().endsWith(root + '/responsibility') && r.ok(),
        )
        release.resolve()
        await checked
        await page.evaluate(
          () =>
            new Promise((done) =>
              globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done)),
            ),
        )
        await page.mouse.up()
      } finally {
        release.resolve()
        await page.unroute(responsibility, delayed)
      }
      await recover.waitFor({ state: 'detached' })
      const attempts = bodies.filter((row) => row.action === action)
      assert.equal(attempts.length, action === 'cancel' ? 2 : 1)
      const saved = await f.ctx.database.pool.query(
        'SELECT count(*)::int AS count FROM work_delivery_requests WHERE task_id=$1 AND command=$2 AND note=$3',
        [task.taskId, action, message],
      )
      assert.equal(saved.rows[0].count, 1)
      const url = new URL(receiptLookups.at(-1))
      const lookup = url.pathname + url.search
      const read = await f.json('GET', lookup)
      assert.equal(read.state, 'received')
      assert.equal(read.result.taskId, task.taskId)
      assert.equal(read.result.state, state)
      assert.equal(read.requestId, attempts[0].requestId)
      assert.equal((await f.api('GET', lookup, undefined, '')).status, 401)
      assert.equal((await f.api('GET', lookup + '&asEmployee=' + randomUUID())).status, 403)
      assert.equal((await f.api('GET', url.pathname + '?proof=' + '0'.repeat(64))).status, 409)
      assert.equal(
        (await f.json('GET', lookup.replace(task.taskId, other.taskId))).state,
        'missing',
      )
      assert.equal(
        (await f.json('GET', lookup.replace('/control/', '/delivery/commands/'))).state,
        'missing',
      )
    }
    assert.equal((await f.json('GET', '/api/work/tasks/' + other.taskId)).state, 'pending')
  },
)

test(
  'report submission and acceptance each recover the reviewed version after a lost reply and refresh',
  { timeout: 85000 },
  async (t) => {
    const { f, task, other, root, page, open } = await recoveryFixture(t)
    const backend = root + '/delivery/commands'
    await f.json('POST', backend, { requestId: randomUUID(), action: 'take-over' })
    const attempts = await loseInitialReceipts(page, backend, 'review')
    const panel = page.locator('[data-work-delivery="' + task.taskId + '"]')
    const retry = panel.getByRole('button', { name: '核对上次提交', exact: true })
    await open(task.taskId)
    const actions = [
      ['提交报告', 'submit'],
      ['验收通过', 'review'],
    ]
    let reportId
    for (const [label, action] of actions) {
      if (action === 'submit') {
        await panel.getByRole('textbox', { name: '报告标题' }).fill('原版值班小结')
        await panel.getByRole('textbox', { name: '报告正文' }).fill('这是仅发给原任务的合成报告。')
      } else {
        await panel.getByRole('textbox', { name: '结项说明' }).fill('已核对第一版')
      }
      const lost = page.waitForResponse(
        (r) => r.url().endsWith(backend) && r.request().method() === 'POST' && r.status() === 503,
      )
      await panel.getByRole('button', { name: label, exact: true }).click()
      await lost
      await page.reload()
      await open(other.taskId)
      const foreign = page.locator('[data-work-delivery="' + other.taskId + '"]')
      await foreign.getByRole('heading').first().waitFor()
      assert.equal(await foreign.getByRole('button', { name: '核对上次提交' }).count(), 0)
      await open(task.taskId)
      await retry.waitFor()
      await retry.click()
      if (action === 'review') {
        const resend = panel.getByRole('button', { name: '重新提交原请求' })
        await resend.waitFor()
        const unreviewed = await f.json('GET', root + '/delivery/versions/1')
        assert.equal(unreviewed.status, 'submitted')
        assert.equal(unreviewed.decisions.length, 0)
        assert.equal(attempts.filter((r) => r.action === action).length, 1)
        const lostReceipt = page.waitForResponse(
          (r) => r.url().endsWith(backend) && r.status() === 503,
        )
        await resend.click()
        await lostReceipt
        await retry.click()
      }
      await retry.waitFor({ state: 'detached' })
      const same = attempts.filter((row) => row.action === action)
      assert.equal(same.length, action === 'review' ? 2 : 1)
      if (action === 'review') assert.deepEqual(same[0], same[1])
      const live = await f.json('GET', root + '/delivery/versions/1')
      reportId ??= live.id
      assert.equal(live.id, reportId)
      assert.equal(live.report.body, '这是仅发给原任务的合成报告。')
      assert.equal(live.status, action === 'submit' ? 'submitted' : 'accepted')
      assert.equal(
        live.decisions.filter((d) => d.decision === 'accept').length,
        action === 'review' ? 1 : 0,
      )
      if (action === 'review') {
        assert.equal(same[0].reportId, reportId)
        assert.equal(same[0].version, 1)
      }
    }
    assert.equal((await f.json('GET', root + '/delivery')).versions.length, 1)
    assert.deepEqual(
      await page.evaluate(() =>
        Object.keys(sessionStorage).filter((key) => key.startsWith('teloa:pending-work-delivery:')),
      ),
      [],
    )
    const current = await (await page.request.get(f.base + '/api/session')).json()
    await page.evaluate((session) => {
      sessionStorage.setItem(
        'teloa:pending-work-delivery:' + session + ':unconfirmed',
        'private draft',
      )
      sessionStorage.setItem('unrelated preference', 'keep')
    }, current.sessionId)
    await openWorkbenchAccount(page)
    await page.getByRole('dialog').getByRole('button', { name: '退出登录', exact: true }).click()
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).waitFor()
    assert.deepEqual(
      await page.evaluate(() =>
        Object.keys(sessionStorage).filter((key) => key.startsWith('teloa:pending-work-delivery:')),
      ),
      [],
    )
    assert.equal(await page.evaluate(() => sessionStorage.getItem('unrelated preference')), 'keep')
  },
)
