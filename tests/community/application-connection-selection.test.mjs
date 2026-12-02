import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { inventoryPackage } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'

test(
  'employee turns and derived work bind only authorized connections in their participating project team',
  { timeout: 110000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const pack = JSON.parse(inventoryPackage().document)
    const employee = JSON.parse(
      schedulePackage('0 9 * * *', { source: pack.source }).document,
    ).resources.find((row) => row.kind === 'employee-template')
    pack.resources.push(employee)
    const source = { kind: 'file', document: JSON.stringify(pack) }
    async function setup(name) {
      const staff = await f.staff(name, { source })
      const root = `/api/teams/${staff.team.id}`
      const applicationId = staff.team.resources.find(
        (row) => row.resource.kind === 'application',
      ).id
      const { accounts } = await f.json('GET', root + '/accounts')
      const accountId = accounts.find((row) => row.kind === 'account').id
      const add = (suffix, port) =>
        f.json('POST', '/api/accounts', {
          teamId: staff.team.id,
          kind: 'connection',
          name: name + suffix,
          settings: { url: `http://127.0.0.1:${port}/`, secret: { mode: 'none' } },
        })
      const normal = await add('常用连接', 40451),
        alternate = await add('指定连接', 40452)
      await f.json('PUT', root + `/resources/${applicationId}/bindings`, {
        type: 'connection',
        reference: normal.id,
      })
      const grants = root + '/employees/' + staff.employee.id + '/grants'
      const grant = await f.json('POST', grants, { applicationId, accountId, tool: 'read' })
      const auth = (id) => grants + `/${grant.id}/connections/${id}`
      return { staff, applicationId, normal, alternate, auth, grants, grant }
    }
    const a = await setup('甲团队'),
      b = await setup('乙团队')
    const p = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: {
        title: '分团队验收',
        goal: '核对连接归属',
        employeeIds: [a.staff.employee.id, b.staff.employee.id],
        leaderId: a.staff.employee.id,
      },
    })
    const project = '/api/projects/' + p.id + '/application-connections'
    const first = await f.open(a.staff, p.id),
      second = await f.open(b.staff, p.id)
    const conversation = (chat) => '/conversations/' + chat.id
    const messages = (chat) => conversation(chat) + '/messages'
    const options = (chat) => f.json('GET', conversation(chat) + '/application-connections')
    const choice = (staff, connection) => ({
      applicationId: staff.applicationId,
      connectionId: connection.id,
    })
    assert.deepEqual(
      (await options(first)).options.map((row) => row.connectionId),
      [a.normal.id],
    )
    assert.equal((await f.api('PUT', a.auth(b.alternate.id), { allowed: true })).status, 403)
    const disallowed = {
      requestId: randomUUID(),
      text: 'illegal endpoint',
      applicationConnections: [choice(a, a.alternate)],
    }
    assert.equal((await f.api('POST', messages(first), disallowed)).status, 403)
    await f.json('PUT', a.auth(a.alternate.id), { allowed: true })
    await f.json('PUT', b.auth(b.alternate.id), { allowed: true })
    assert.equal(
      (
        await f.api(
          'GET',
          conversation(first) + '/application-connections?asEmployee=' + a.staff.employee.id,
        )
      ).status,
      403,
    )
    const update = (entry, connection, revision) => ({
      requestId: randomUUID(),
      expectedRevision: revision,
      teamId: entry.staff.team.id,
      ...choice(entry, connection),
    })
    assert.equal((await f.api('PUT', project, update(a, b.alternate, p.revision))).status, 403)
    const changed = await f.json('PUT', project, update(a, a.alternate, p.revision))
    await f.json('PUT', project, update(b, b.normal, changed.revision))
    const data = await f.json('GET', project)
    assert.deepEqual(
      new Map(data.teams.map((row) => [row.team.id, row.configured[0].connectionId])),
      new Map([
        [a.staff.team.id, a.alternate.id],
        [b.staff.team.id, b.normal.id],
      ]),
    )

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await openWorkbenchPage(page, f.base + '/#conversation=' + first.id, 'signed-in')
    const chooser = page
      .locator(`[data-conversation-session="${first.id}"] summary:visible`)
      .filter({ hasText: /^本轮应用连接$/ })
    await chooser.first().waitFor()
    await chooser.click()
    const select = page
      .locator(`[data-conversation-session="${first.id}"]`)
      .getByLabel('设备读取器', { exact: true })
      .filter({ visible: true })
    await select.selectOption(a.normal.id)
    await page.locator('[data-composer-input]').fill('Check this selected connection.')
    const [sent] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === f.base + messages(first) && r.request().method() === 'POST',
      ),
      page.getByRole('button', { name: '发送消息', exact: true }).click(),
    ])
    assert.ok(sent.ok(), await sent.text())
    const body = sent.request().postDataJSON()
    assert.deepEqual(body.applicationConnections, [choice(a, a.normal)])
    const run = await sent.json()
    const readReceipt = await f.json(
      'GET',
      conversation(first) + '/message-requests/' + body.requestId,
    )
    assert.deepEqual(readReceipt.applicationConnections, [choice(a, a.normal)])
    assert.equal(
      (
        await f.api('POST', messages(first), {
          ...body,
          applicationConnections: [choice(a, a.alternate)],
        })
      ).status,
      409,
    )
    await until(
      () => f.json('GET', messages(first)),
      (list) => list.messages.some((m) => m.id === run.replyMessageId),
      'employee reply',
    )
    const assign = (chat, message) =>
      f.json('POST', messages(chat) + '/' + message + '/tasks', {
        requestId: randomUUID(),
        title: '核对执行目标',
        goal: '检查所选连接',
        criteria: '确认承办团队',
      })
    const explicit = await assign(first, run.replyMessageId)
    const inherited = await f.send(second.id, 'Use the second team default.')
    const implicit = await assign(second, inherited.reply.id)
    const check = (task) =>
      f.ctx.database.pool
        .query('SELECT connection_id FROM assignment_application_connections WHERE task_id=$1', [
          task.taskId,
        ])
        .then(({ rows }) => rows.map((row) => row.connection_id))
    assert.deepEqual(await check(explicit), [a.normal.id])
    assert.deepEqual(await check(implicit), [b.normal.id])
    await f.json('PUT', a.auth(a.alternate.id), { allowed: false })
    assert.deepEqual(
      (await options(first)).options.map((r) => r.connectionId),
      [a.normal.id],
    )
    assert.deepEqual(
      (await options(second)).options.map((r) => r.connectionId).sort(),
      [b.normal.id, b.alternate.id].sort(),
    )
    assert.equal(
      (await f.api('POST', messages(first), { ...disallowed, requestId: randomUUID() })).status,
      403,
    )
    await page.goto(f.base + '/#projects?project=' + p.id)
    await page
      .locator('summary')
      .filter({ hasText: /^各团队的默认应用连接$/ })
      .click()
    const otherTeam = page.getByRole('group', { name: '乙团队', exact: true })
    await otherTeam.locator('select').selectOption(b.alternate.id)
    let saved = 0
    await page.route('**' + project, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      const original = await route.fetch()
      assert.ok(original.ok(), await original.text())
      saved++
      return route.fulfill({ status: 503, json: { error: 'lost_response' } })
    })
    await page.getByRole('button', { name: '保存团队默认连接' }).click()
    await page.getByRole('button', { name: '查找原保存结果' }).click()
    await until(
      () => f.json('GET', project),
      (data) =>
        data.teams.find((row) => row.team.id === b.staff.team.id).configured[0].connectionId ===
        b.alternate.id,
      'saved team default',
    )
    assert.equal(saved, 1)
    assert.deepEqual(await check(implicit), [b.normal.id])
  },
)
