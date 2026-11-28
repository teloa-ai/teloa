import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'

test(
  'project edits preserve a retiring member until explicitly removed, without offering them new work',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const source = schedulePackage('0 9 * * *')
    const pack = JSON.parse(source.document)
    pack.resources = pack.resources.filter((resource) => resource.kind === 'employee-template')
    source.document = JSON.stringify(pack)
    const leaving = await f.staff('原轮值组', { source })
    const remaining = await f.staff('下一轮值组', { source })
    const former = leaving.employee.id
    const current = remaining.employee.id
    const ids = [former, current]
    const fields = { title: '轮值交接', goal: '整理值班记录', employeeIds: ids, leaderId: current }
    const { id } = await f.json('POST', '/api/projects', { requestId: randomUUID(), fields })
    const root = '/api/projects/' + id
    const membership = async () =>
      (
        await f.ctx.database.pool.query(
          'SELECT membership_id FROM project_members WHERE project_id=$1 AND employee_id=$2',
          [id, former],
        )
      ).rows[0]?.membership_id
    const originalMembership = await membership()
    assert.ok(originalMembership)
    const task = await f.json('POST', root + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: former,
      title: '汇总上周记录',
      goal: '汇总记录',
      criteria: '记录可回查',
    })
    const retirement = leaving.root.replace(/dialogues$/, 'retirement')
    const employee = await f.json('GET', retirement)
    const decision = await f.json('POST', retirement, {
      requestId: randomUUID(),
      expectedRevision: employee.revision,
      confirmName: employee.name,
      reason: '结束轮值',
    })
    assert.equal(decision.status, 'active')
    assert.equal(decision.retirement.completedAt, null)
    async function edit(updates) {
      const project = await f.json('GET', root)
      return f.api('POST', root + '/changes', {
        requestId: randomUUID(),
        expectedRevision: project.revision,
        change: { kind: 'settings', fields: { ...fields, ...updates } },
      })
    }
    assert.equal((await edit({ title: '交接期间的项目' })).status, 200)
    assert.equal((await edit({ leaderId: former })).status, 422)
    assert.equal(
      (await f.api('POST', '/api/projects', { requestId: randomUUID(), fields })).status,
      404,
    )
    const departing = (await f.json('GET', root)).members.find((member) => member.id === former)
    assert.equal(departing.canReceiveWork, false)
    assert.equal(await membership(), originalMembership)

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const releaseRoster = Promise.withResolvers()
    const rosterPath = (url) => url.pathname === root + '/roster'
    await page.route(rosterPath, async (route) => {
      await releaseRoster.promise
      await route.continue().catch(() => {})
    })
    await page.goto(f.base + '/#projects?project=' + id, { waitUntil: 'domcontentloaded' })
    const createTask = page.getByRole('button', { name: '创建任务', exact: true })
    try {
      const point = await pressMouseOn(page, createTask)
      releaseRoster.resolve()
      await page.locator('[data-project-member="' + current + '"]').waitFor()
      assert.equal(
        await createTask.evaluate(
          (button, { clientX, clientY }) =>
            button.contains(button.ownerDocument.elementFromPoint(clientX, clientY)),
          point,
        ),
        false,
        'the newly rendered project roster moves the task button away from the pointer',
      )
    } finally {
      releaseRoster.resolve()
      await page.mouse.up()
      await page.unroute(rosterPath)
    }
    const dialog = page.getByRole('dialog')
    const recipient = dialog.getByRole('combobox', { name: '负责人', exact: true })
    await recipient.locator('option[value="' + current + '"]').waitFor({
      state: 'attached',
      timeout: 12000,
    })
    assert.equal(await recipient.locator('option[value="' + former + '"]').count(), 0)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await pressMouseOn(page, createTask)
    await page.mouse.move(1, 1)
    await page.mouse.up()
    assert.equal(await dialog.count(), 0)
    await createTask.press('Enter')
    assert.equal(await recipient.inputValue(), current)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await page
      .getByRole('region', { name: '项目对话' })
      .getByRole('button', { name: '新建对话', exact: true })
      .click()
    const participant = dialog.getByRole('combobox', { name: '成员', exact: true })
    await participant.locator('option[value="' + current + '"]').waitFor({ state: 'attached' })
    assert.equal(await participant.locator('option[value="' + former + '"]').count(), 0)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })

    await f.json(
      'POST',
      '/api/teams/' + leaving.team.id + '/assignments/' + task.taskId + '/delivery/commands',
      {
        requestId: randomUUID(),
        action: 'take-over',
      },
    )
    const checked = await f.json(
      'POST',
      retirement + '/' + decision.retirement.requestId + '/check',
      {},
    )
    assert.equal(checked.status, 'retired')
    await page.getByRole('button', { name: '编辑项目', exact: true }).click()
    const row = dialog.getByRole('checkbox', { name: /原轮值组/ })
    assert.equal(await row.isChecked(), true)
    await dialog.getByRole('textbox', { name: '项目名称', exact: true }).fill('交接结束后的项目')
    await dialog.getByRole('button', { name: '保存项目', exact: true }).click()
    await page.getByRole('heading', { name: '交接结束后的项目', exact: true }).waitFor()
    assert.equal(await membership(), originalMembership)
    await page.getByRole('button', { name: '编辑项目', exact: true }).click()
    await row.uncheck()
    await dialog.getByRole('button', { name: '保存项目', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await membership(), undefined)
    assert.deepEqual(
      (await f.json('GET', root)).members.map((m) => m.id),
      [current],
    )
    assert.equal((await edit({ employeeIds: ids })).status, 404)
    assert.equal((await f.json('GET', root)).leaderId, current)
    assert.equal((await f.json('GET', '/api/work/tasks/' + task.taskId)).employeeId, former)
  },
)
