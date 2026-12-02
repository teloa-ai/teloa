import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { openTeamPage } from './team-directory-actions.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'

test(
  'the team-filtered task directory creates one manual assignment and recovers its receipt after a lost response',
  { timeout: 95000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const team = await f.staff('手动交办组'),
      other = await f.staff('另一业务组')
    await f.setCoordinator(team)
    const teamId = team.team.id,
      employeeId = team.employee.id
    const tasks = '/api/work/tasks?team=' + teamId
    const endpoint = '/api/teams/' + teamId + '/assignments/manual'
    const source = {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId,
      title: '人工核对',
      goal: '核对两项数据',
      criteria: '写明两项结论',
    }
    assert.equal(
      (await f.api('POST', endpoint, { ...source, employeeId: other.employee.id })).status,
      409,
    )
    assert.equal((await f.api('POST', endpoint + '?asEmployee=' + employeeId, source)).status, 403)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#tasks?team=' + teamId, { waitUntil: 'domcontentloaded' })
    const dialog = page.getByRole('dialog')
    const button = (target, name) => target.getByRole('button', { name, exact: true })
    await button(page, '创建任务').click()
    await dialog.getByLabel('工作目标', { exact: true }).fill(source.goal)
    await dialog.getByLabel('验收标准', { exact: true }).fill(source.criteria)
    await dialog.getByText('更多选项', { exact: true }).click()
    assert.equal(await dialog.getByLabel('负责人', { exact: true }).inputValue(), employeeId)
    await button(dialog, '取消').click()
    assert.equal((await f.json('GET', tasks)).total, 0)
    await button(page, '创建任务').click()
    const writes = []
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === endpoint && req.method() === 'POST')
        writes.push(req.postDataJSON())
    })
    const held = f.holdNextResponse('POST', endpoint)
    try {
      await button(dialog, '创建任务').click()
      assert.equal(await held.received, 200)
      await page.reload({ waitUntil: 'domcontentloaded' })
    } finally {
      held.release()
    }
    await button(page, '核对未完成交办').click()
    await button(dialog, '核对未完成交办').click()
    await page.getByText(/手动交办$/u).waitFor()
    assert.equal(writes.length, 1)
    const receipt = await f.json('GET', endpoint + '/receipts/' + writes[0].requestId)
    assert.deepEqual(await f.json('POST', endpoint, writes[0]), receipt)
    assert.equal(
      (await f.api('POST', endpoint, { ...writes[0], title: '修改过的请求' })).status,
      409,
    )
    const { items, total } = await f.json('GET', tasks)
    assert.equal(total, 1)
    assert.equal(items[0].id, receipt.taskId)
    assert.equal(items[0].briefKind, 'manual')
    assert.equal(items[0].employeeId, employeeId)
    assert.equal(items[0].projectId, null)
    assert.equal(items[0].criteria, source.criteria)
  },
)

test(
  'a project-filtered task directory retains the reviewed recipient and reconciles a lost receipt without dispatching again',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const first = await f.staff('交付一组'),
      other = await f.staff('交付二组')
    await f.setCoordinator(first)
    const fields = {
      title: '秋季交付',
      goal: '交接项目资料',
      employeeIds: [first.employee.id, other.employee.id],
      leaderId: other.employee.id,
    }
    const add = (title) =>
      f.json('POST', '/api/projects', { requestId: randomUUID(), fields: { ...fields, title } })
    const project = await add(fields.title),
      next = await add('另一份交付')
    const root = '/api/projects/' + project.id,
      tasks = root + '/tasks'
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base)
    await openTeamPage(page, first.team.id, 'staff')
    await page.getByRole('link', { name: '参与的项目' }).click()
    await page.locator('[data-project-card="' + project.id + '"]').click()
    const otherProject = await f.json('GET', '/api/projects/' + next.id)
    const detailUrl = f.base + root
    const wrongProject = (route) => route.fulfill({ json: otherProject })
    await page.route(detailUrl, wrongProject)
    await page.getByRole('link', { name: '查看项目任务' }).click()
    const directory = page.url()
    const dlg = page.getByRole('dialog'),
      button = (target, name) => target.getByRole('button', { name, exact: true })
    const create = () => button(page, '创建任务').click()
    const projectConflict = page.getByRole('alert').filter({
      hasText: '收到的记录与当前选择不一致，请重试。',
    })
    const createButton = button(page, '创建任务')
    await projectConflict.or(createButton).first().waitFor()
    assert.equal(await createButton.count(), 0, 'Another project enabled the task form')
    await page.unroute(detailUrl, wrongProject)
    await button(page, '重试').click()
    await createButton.waitFor()
    assert.equal(page.url(), directory)

    await page.route(detailUrl, wrongProject, { times: 1 })
    await create()
    await projectConflict.or(dlg).first().waitFor()
    assert.ok(await projectConflict.isVisible(), 'An unrelated fresh read opened the task form')
    assert.equal(await dlg.count(), 0)
    assert.equal((await f.json('GET', '/api/work/tasks?project=' + next.id)).total, 0)

    const goal = dlg.getByLabel('工作目标', { exact: true }),
      criteria = dlg.getByLabel('验收标准', { exact: true })
    const title = dlg.getByLabel('任务名称', { exact: true }),
      member = dlg.getByLabel('负责人', { exact: true })
    const options = () => dlg.getByText('更多选项', { exact: true }).click()
    await create()
    assert.ok(await goal.evaluate((e) => e === e.ownerDocument.activeElement))
    await button(dlg, '创建任务').click()
    assert.ok(await goal.evaluate((e) => e === e.ownerDocument.activeElement))
    assert.equal(await goal.getAttribute('aria-invalid'), 'true')
    assert.equal((await f.json('GET', '/api/work/tasks?project=' + project.id)).total, 0)
    await goal.fill('核对交接单\n逐项检查归档版')
    await criteria.fill('附上各项结论')
    await options()
    assert.equal(await title.inputValue(), '核对交接单')
    assert.deepEqual(
      await member.locator('option').evaluateAll((options) => options.map((o) => o.value)),
      [first.employee.id],
    )
    assert.equal(await member.inputValue(), first.employee.id)
    await title.fill('交接核对')
    await goal.fill('核对修订版交接单')
    assert.equal(await title.inputValue(), '交接核对')
    await button(dlg, '取消').click()
    assert.equal((await f.json('GET', '/api/work/tasks?project=' + project.id)).total, 0)
    await page.evaluate((id) => {
      globalThis.location.hash = 'tasks?project=' + id
    }, next.id)
    await create()
    assert.equal(await goal.inputValue(), '')
    await button(dlg, '取消').click()
    await page.goBack()
    await create()
    assert.equal(await goal.inputValue(), '核对修订版交接单')
    await options()
    assert.equal(await title.inputValue(), '交接核对')
    await f.json('POST', root + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'settings', fields: { ...fields, goal: '项目范围已修订' } },
    })
    const rebase = button(dlg, '以最新版本继续编辑')
    await rebase.waitFor()
    assert.ok(await button(dlg, '创建任务').isDisabled())
    await rebase.click()
    assert.equal(await criteria.inputValue(), '附上各项结论')
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await options()
      for (const [name, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await dlg.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-project-task-' + name + '.png'),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    const writes = [],
      reads = []
    page.on('request', (req) => {
      const url = new URL(req.url())
      if (url.pathname === tasks && req.method() === 'POST') writes.push(req.postDataJSON())
      if (url.pathname.startsWith(tasks + '/receipts/')) reads.push(url.pathname)
    })
    const held = f.holdNextResponse('POST', tasks)
    try {
      await button(dlg, '创建任务').click()
      assert.equal(await held.received, 200)
      await page.reload({ waitUntil: 'domcontentloaded' })
    } finally {
      held.release()
    }
    await button(page, '核对未完成交办').click()
    assert.equal(await title.inputValue(), '交接核对')
    assert.deepEqual([writes.length, reads.length], [1, 0])
    await button(dlg, '核对未完成交办').click()
    await page.getByRole('heading', { name: '交接核对', exact: true }).waitFor()
    const list = await f.json('GET', '/api/work/tasks?project=' + project.id)
    assert.equal(list.total, 1)
    assert.deepEqual(
      [list.items[0].teamId, list.items[0].employeeId],
      [first.team.id, first.employee.id],
    )
    assert.deepEqual(reads, [tasks + '/receipts/' + writes[0].requestId])
    assert.equal(writes.length, 1)
    const query = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1])
    assert.deepEqual(
      [query().get('item'), query().get('project'), query().get('team')],
      [list.items[0].id, project.id, first.team.id],
    )
    await page.goBack()
    assert.equal(page.url(), directory)
    // A request lost before reaching the server has no receipt and needs an explicit resend.
    await create()
    assert.equal(await goal.inputValue(), '')
    await goal.fill('第二份交接单')
    await criteria.fill('逐项比较')
    await page.route(f.base + tasks, (route) => route.abort(), { times: 1 })
    await button(dlg, '创建任务').click()
    await dlg.getByRole('alert').waitFor()
    const otherReceipt = await f.json('GET', reads[0])
    const checkPath = tasks + '/receipts/' + writes[1].requestId
    await page.route(f.base + checkPath, (route) => route.fulfill({ json: otherReceipt }), {
      times: 1,
    })
    const mismatch = page.waitForResponse((rsp) => new URL(rsp.url()).pathname === checkPath)
    await button(dlg, '核对未完成交办').click()
    await mismatch
    const conflict = dlg.getByText('内容已发生变化，请刷新后重试。', { exact: true })
    const unrelatedTask = page.getByRole('heading', { name: '交接核对', exact: true })
    await conflict.or(unrelatedTask).first().waitFor()
    assert.ok(await conflict.isVisible(), 'A different request receipt opened the earlier task')
    assert.equal(await goal.inputValue(), '第二份交接单')
    assert.equal(await button(dlg, '重新发送原交办').count(), 0)
    assert.equal(page.url(), directory)
    assert.equal(writes.length, 2)

    await button(dlg, '核对未完成交办').click()
    await button(dlg, '重新发送原交办').waitFor()
    assert.equal((await f.json('GET', '/api/work/tasks?project=' + project.id)).total, 1)
    assert.deepEqual([writes.length, reads.length], [2, 3])
    await button(dlg, '重新发送原交办').click()
    await page.getByRole('heading', { name: '第二份交接单', exact: true }).waitFor()
    assert.deepEqual(writes[1], writes[2])
    assert.notEqual(writes[0].requestId, writes[2].requestId)
    assert.equal((await f.json('GET', '/api/work/tasks?project=' + project.id)).total, 2)
    await f.setCoordinator(first, null)
    assert.ok(!(await f.json('GET', root)).members.some((m) => m.isTeamCoordinator))
    await page.goto(directory)
    await create()
    assert.equal(await member.inputValue(), '')
    assert.ok(await button(dlg, '创建任务').isDisabled())
    await member.selectOption(first.employee.id)
    await button(dlg, '取消').click()
    await page.goto(f.base + '/#tasks?project=' + project.id)
    await create()
    await options()
    assert.equal(await member.inputValue(), other.employee.id)
    await button(dlg, '取消').click()
    assert.equal((await f.json('GET', '/api/work/tasks?project=' + project.id)).total, 2)

    const capacity = '/api/work-capacity'
    async function setQueueLimit(queueLimit) {
      const { version, concurrent, perNode, totalRounds } = await f.json('GET', capacity)
      await f.json('PUT', capacity, {
        expectedVersion: version,
        concurrent,
        perNode,
        totalRounds,
        queueLimit,
      })
    }
    await setQueueLimit(1)
    await create()
    await goal.fill('满载时暂存的交接单')
    await criteria.fill('核对当前版本')
    const rejected = page.waitForResponse(
      (rsp) => new URL(rsp.url()).pathname === tasks && rsp.request().method() === 'POST',
    )
    await button(dlg, '创建任务').click()
    const overflow = await rejected
    assert.equal(overflow.status(), 429)
    assert.equal((await overflow.json()).error, 'work_queue_full')
    await dlg.getByText('工作队列已满。请等有空位后再提交。', { exact: true }).waitFor()
    assert.equal(await goal.inputValue(), '满载时暂存的交接单')
    assert.equal(await criteria.inputValue(), '核对当前版本')
    assert.equal(await member.inputValue(), other.employee.id)
    assert.equal(await button(dlg, '核对未完成交办').count(), 0)
    assert.equal((await f.json('GET', '/api/work/tasks?project=' + project.id)).total, 2)
    await goal.fill('腾出空位后交办')
    await setQueueLimit(256)
    await button(dlg, '创建任务').click()
    await page.getByRole('heading', { name: '腾出空位后交办', exact: true }).waitFor()
    assert.equal((await f.json('GET', '/api/work/tasks?project=' + project.id)).total, 3)
    assert.equal(reads.length, 3)
    assert.deepEqual(errors, [])
  },
)
