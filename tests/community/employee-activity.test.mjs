import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { firefox } from 'playwright'
import { pressMouseOn } from './pointer-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'

test(
  'the original employee tabs use actual groups, exact tasks and current material access and survive navigation and a lost invitation receipt',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await recordTeam(f.json, '合成版本甲组'),
      b = await recordTeam(f.json, '合成版本乙组')
    const active = await activateTeamEmployee(f.json, a, f.endpoint)
    f.closePeers(() => active.peer.stop())
    const person = a.employees[0],
      other = b.employees[0]
    const activity = '/api/teams/' + a.id + '/employees/' + person.id + '/profile/activity'
    const list = (filters) => f.json('GET', activity + '?' + new URLSearchParams(filters))
    const group = (name, ids) =>
      f.json('POST', '/api/groups', {
        requestId: randomUUID(),
        name,
        employeeIds: ids,
        coordinatorId: ids[0],
      })
    const member = await group('合成已参加群', [person.id, other.id]),
      target = await group('合成待加入群', [other.id])
    const extra = await group('合成另一个群', [other.id])
    assert.equal((await f.api('GET', activity + '?section=groups', undefined, '')).status, 401)
    assert.equal(
      (await f.api('GET', activity + '?section=groups&asEmployee=' + person.id)).status,
      403,
    )
    assert.equal((await f.api('GET', activity.replace(a.id, b.id) + '?section=groups')).status, 404)
    assert.deepEqual(
      (await list({ section: 'groups' })).items.map((x) => x.id),
      [member.id],
    )
    assert.equal((await list({ section: 'coworkers' })).total, 0)
    const first = await list({ section: 'invitations', limit: '1' })
    assert.equal(first.total, 2)
    const next = await list({ section: 'invitations', cursor: first.next, limit: '1' })
    assert.deepEqual(new Set([first.items[0].id, next.items[0].id]), new Set([target.id, extra.id]))
    for (const query of [{ section: 'groups' }, { section: 'invitations', q: '不存在' }])
      assert.equal(
        (await f.api('GET', activity + '?' + new URLSearchParams({ ...query, cursor: first.next })))
          .status,
        400,
      )
    const foreign = activity.replace(a.id, b.id).replace(person.id, other.id)
    assert.equal(
      (
        await f.api(
          'GET',
          foreign + '?' + new URLSearchParams({ section: 'invitations', cursor: first.next }),
        )
      ).status,
      400,
    )
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '合成归属项目', goal: '核对资料归属', employeeIds: [person.id] },
    })
    const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: person.id,
      title: '核对三处来源',
      goal: '核对合成资料',
      criteria: '标明依据',
    })
    assert.deepEqual(
      (await list({ section: 'tasks' })).items.map((item) => item.id),
      [task.taskId],
    )
    const outstanding =
      '/api/work/tasks?' +
      new URLSearchParams({ team: a.id, employee: person.id, assignment: 'outstanding' })
    assert.deepEqual(
      (await f.json('GET', outstanding)).items.map((row) => row.id),
      [task.taskId],
    )
    assert.equal((await f.api('GET', outstanding, undefined, '')).status, 401)
    assert.equal((await f.api('GET', '/api/work/tasks?assignment=outstanding')).status, 400)
    assert.equal((await f.api('GET', outstanding.replace('/tasks?', '/plans?'))).status, 400)
    assert.equal((await f.json('GET', outstanding.replace(a.id, b.id))).total, 0)
    const root = '/api/teams/' + a.id + '/materials'
    const makeDoc = async (title) => {
      const receipt = await f.json('POST', '/api/materials', {
        requestId: randomUUID(),
        title,
        format: 'markdown',
        body: '合成只读资料',
        source: { kind: 'authored' },
      })
      await f.json('PUT', root + '/' + receipt.documentId + '/use', {
        expectedRevision: 0,
        use: { mode: 'follow', searchable: true },
      })
      return receipt
    }
    const readable = await makeDoc('获准参考的资料'),
      hidden = await makeDoc('只在团队资料库中')
    assert.notEqual(readable.documentId, hidden.documentId)
    const materialGrant = root + '/' + readable.documentId + '/employees/' + person.id
    await f.json('PUT', materialGrant, { expectedRevision: 0, access: 'read' })
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await context.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (value) => {
            globalThis.copiedEmployeeLink = value
          },
        },
      }),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const locationFor = (team, employee, view) =>
      f.base +
      '/#employees?' +
      new URLSearchParams({ team: team.id, employee: employee.id, profile: view })
    await page.goto(locationFor(a, person, 'work'))
    const drawer = page.getByRole('dialog', { name: person.name, exact: true })
    const tab = (name) => drawer.getByRole('tab', { name, exact: true })
    await tab('工作').waitFor()
    await drawer
      .getByRole('tabpanel', { name: '工作' })
      .getByRole('link', { name: /核对三处来源/ })
      .click()
    await page.waitForURL((url) => url.hash.includes(task.taskId))
    await page.goBack()
    await drawer
      .getByRole('tabpanel', { name: '工作' })
      .getByRole('link', { name: /核对三处来源/ })
      .waitFor()
    await tab('工作').press('ArrowRight')
    assert.equal(await tab('协作').getAttribute('aria-selected'), 'true')
    assert.ok(await tab('协作').evaluate((el) => el === el.ownerDocument.activeElement))
    await drawer.getByRole('link', { name: /合成已参加群/ }).waitFor()
    await drawer.getByRole('button', { name: '复制链接', exact: true }).click()
    await drawer.getByRole('button', { name: '已复制链接', exact: true }).waitFor()
    assert.equal(
      await page.evaluate(() => globalThis.copiedEmployeeLink),
      locationFor(a, person, 'collaboration'),
    )
    assert.ok(await drawer.getByRole('button', { name: '通话', exact: true }).isDisabled())

    await drawer.getByText('当前任务中还没有共同处理记录', { exact: true }).waitFor()
    await drawer.getByRole('button', { name: '邀请加入协作群' }).click()
    const invitation = page.getByRole('dialog', { name: '邀请加入协作群', exact: true })
    await invitation.getByRole('searchbox').fill('待加入')
    await invitation.getByRole('radio', { name: target.name ?? '合成待加入群' }).check()
    let writes = 0
    await page.route('**/api/groups/' + target.id + '/changes', async (route) => {
      writes++
      const upstream = await route.fetch()
      assert.equal(upstream.status(), 200)
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'receipt_lost' }),
      })
    })
    await invitation.getByRole('button', { name: '加入协作群', exact: true }).click()
    await invitation.waitFor({ state: 'detached' })
    await drawer.getByRole('link', { name: /合成待加入群/ }).waitFor()
    assert.equal(writes, 1)
    const joined = await f.json('GET', '/api/groups/' + target.id)
    assert.ok(joined.members.some((m) => m.id === person.id))
    await drawer.getByRole('link', { name: /合成待加入群/ }).click()
    await page.waitForURL((url) => url.hash.includes(target.id))
    await page.goBack()
    await tab('协作').waitFor()
    await tab('协作').press('End')
    assert.equal(await tab('工作日志').getAttribute('aria-selected'), 'true')
    await tab('工作日志').press('ArrowLeft')
    await tab('能力').waitFor()
    const visible = drawer.getByRole('link', { name: /获准参考的资料/ })
    await visible.waitFor()
    assert.ok((await visible.getAttribute('href')).includes(readable.documentId))
    assert.equal(await drawer.getByText('只在团队资料库中', { exact: true }).count(), 0)
    await pressMouseOn(page, visible)
    // Keep successful reads pending while the pointer is held, including a superseding refresh.
    const held = f.holdSuccessfulResponses('GET', root + '?asEmployee=' + person.id)
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      assert.equal(await held.received, 200)
      await visible.waitFor({ state: 'hidden' })
      const beforeRefresh = held.count()
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await until(held.count, (count) => count > beforeRefresh, 'overlapping material access read')
      assert.equal(await drawer.getByText('获准参考的资料', { exact: false }).count(), 0)
      held.release()
      await visible.waitFor()
    } finally {
      held.release()
      await page.mouse.up()
    }
    await page.waitForURL(
      (url) => url.hash.includes('version=1') && url.hash.includes('employee=' + person.id),
    )
    await page.goBack()
    await visible.waitFor()
    await pressMouseOn(page, visible)
    try {
      await f.json('PUT', materialGrant, { expectedRevision: 1, access: 'none' })
      await drawer.getByText('还没有可读资料', { exact: true }).waitFor()
    } finally {
      await page.mouse.up()
    }
    await visible.waitFor({ state: 'detached' })
    assert.ok(page.url().includes('#employees?'))
    assert.equal(await drawer.locator('a[href*="' + readable.documentId + '"]').count(), 0)
    await f.json('POST', '/api/groups/' + target.id + '/changes', {
      requestId: randomUUID(),
      expectedRevision: joined.revision,
      change: { kind: 'member', employeeId: person.id, active: false },
    })
    await tab('能力').press('ArrowLeft')
    await drawer.getByRole('link', { name: /合成已参加群/ }).waitFor()
    await drawer.getByRole('link', { name: /合成待加入群/ }).waitFor({ state: 'detached' })
    for (const [width, height, size] of [
      [1366, 900, 'desktop'],
      [390, 844, 'narrow'],
    ]) {
      await page.setViewportSize({ width, height })
      await page.reload()
      await drawer.getByRole('link', { name: /合成已参加群/ }).waitFor()
      assert.equal(await tab('协作').getAttribute('aria-selected'), 'true')
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await drawer.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-employee-tabs-' + size + '.png'),
          animations: 'disabled',
        })
      }
    }
    await page.goto(locationFor(b, other, 'work'))
    await drawer.getByText('没有正在运行的工作', { exact: true }).waitFor()
    assert.equal(await drawer.getByRole('link', { name: /核对三处来源/ }).count(), 0)
    const employeeUrl =
      f.base + '/#employees?' + new URLSearchParams({ team: a.id, employee: person.id })
    await page.goto(employeeUrl)
    const check = page.locator('summary').filter({ hasText: '查看待交接的工作' })
    await check.click()
    const outstandingTasks = page.locator('[data-responsibility-kind="tasks"]')
    const assignedPlans = page.locator('[data-responsibility-kind="plans"]')
    const assignedTask = outstandingTasks.getByRole('link', { name: '核对三处来源', exact: true })
    await assignedTask.waitFor()
    const plan = a.resources.find((entry) => entry.resource.kind === 'plan')
    const planLink = assignedPlans.getByRole('link', { name: plan.resource.title, exact: true })
    assert.equal(
      new URLSearchParams((await planLink.getAttribute('href')).split('?')[1]).get('item'),
      plan.id,
    )
    if (process.env.TELOA_UI_EVIDENCE) {
      const checklist = page.locator('details').filter({ has: check })
      for (const [width, height, label] of [
        [1366, 900, 'desktop'],
        [390, 844, 'narrow'],
      ]) {
        await page.setViewportSize({ width, height })
        await checklist.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-employee-responsibilities-' + label + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await planLink.click()
    await page
      .locator('article[data-teloa-pane="detail"]')
      .getByRole('heading', { name: plan.resource.title, exact: true })
      .waitFor()
    await page.goBack()
    await assignedTask.click()
    await page
      .locator('article[data-teloa-pane="detail"]')
      .getByRole('heading', { name: '核对三处来源', exact: true })
      .waitFor()
    await f.json(
      'POST',
      '/api/teams/' + a.id + '/assignments/' + task.taskId + '/delivery/commands',
      { requestId: randomUUID(), action: 'take-over' },
    )
    await page.goBack()
    await outstandingTasks.getByText(/未完成工作.*0/).waitFor()
    assert.equal(await assignedTask.count(), 0)
    await planLink.waitFor()
    assert.deepEqual(
      (await list({ section: 'tasks' })).items.map((row) => row.id),
      [task.taskId],
    )
    const planRead = (url) =>
      url.pathname === '/api/work/plans' && url.searchParams.get('employee') === person.id
    const holding = Promise.withResolvers(),
      release = Promise.withResolvers()
    await page.route(planRead, async (route) => {
      holding.resolve()
      await release.promise
      await route.continue().catch(() => {})
    })
    try {
      await page.reload()
      await holding.promise
      await outstandingTasks.getByText(/未完成工作.*0/).waitFor()
      assert.equal(await assignedPlans.count(), 0)
    } finally {
      release.resolve()
      await page.unroute(planRead)
    }
    await planLink.waitFor()
    assert.deepEqual(
      await assignedPlans
        .getByRole('link')
        .evaluateAll((links) =>
          links.map((link) => new URLSearchParams(link.hash.split('?')[1]).get('item')),
        ),
      [plan.id],
    )
    await f.ctx.database.pool.query(
      'UPDATE work_turns SET issued_at=clock_timestamp() WHERE task_id=$1 AND employee_id=$2',
      [task.taskId, person.id],
    )
    await page.goto(locationFor(a, person, 'log'), { waitUntil: 'domcontentloaded' })
    const log = drawer.getByRole('region', { name: '工作日志' })
    await log.getByRole('link', { name: /核对三处来源.*办理任务/u }).waitFor()
    await log.getByLabel('日志日期').fill('2001-01-01')
    await log.getByText('当天没有工作记录', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  },
)

test('employee activity retries the requested page and keeps its original rows through a refresh', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const team = await recordTeam(f.json, '合成分页团队')
  const person = team.employees[0]
  const groups = []
  for (let index = 1; index <= 21; ++index) {
    groups.push(
      await f.json('POST', '/api/groups', {
        requestId: randomUUID(),
        name: `合成协作群 ${String(index).padStart(2, '0')}`,
        employeeIds: [person.id],
        coordinatorId: person.id,
      }),
    )
  }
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
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const activity = `/api/teams/${team.id}/employees/${person.id}/profile/activity`
  const secondPage = (url) =>
    url.pathname === activity &&
    url.searchParams.get('section') === 'groups' &&
    url.searchParams.has('cursor')
  let reject = true
  await page.route(secondPage, async (route) => {
    if (reject) await route.fulfill({ status: 503, json: { error: 'temporary_read_error' } })
    else await route.continue()
  })
  await page.goto(
    f.base +
      '/#employees?' +
      new URLSearchParams({ team: team.id, employee: person.id, profile: 'collaboration' }),
  )
  const section = page.getByRole('region', { name: '所在协作群', exact: true })
  const last = section.getByRole('link', { name: /合成协作群 21/ })
  await section.getByRole('button', { name: '加载更多', exact: true }).press('Enter')
  const retry = section.getByRole('alert').getByRole('button', { name: '重试', exact: true })
  await retry.waitFor()
  assert.equal(await section.getByRole('link').count(), 20)
  assert.equal(await last.count(), 0)
  reject = false
  await retry.press('Enter')
  await last.waitFor()
  assert.ok(await section.evaluate((el) => el.ownerDocument.activeElement === el))
  assert.equal(await section.getByRole('link').count(), 21)
  assert.ok((await last.getAttribute('href')).includes(groups[20].id))

  await last.focus()
  const refreshed = page.waitForResponse(
    (response) => secondPage(new URL(response.url())) && response.ok(),
  )
  await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
  await refreshed
  assert.ok(await last.evaluate((el) => el.ownerDocument.activeElement === el))
  await last.press('Enter')
  await page.waitForURL((url) => url.hash.includes(groups[20].id))
})
