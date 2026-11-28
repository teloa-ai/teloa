import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'the original project roster verifies its own edit, removes a leader and rejoins an employee with a fresh membership',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const a = await f.staff('资料一组'),
      b = await f.staff('资料二组')
    const fields = { title: '整理夏季目录', goal: '核对合成目录', employeeIds: [] }
    const create = () => f.json('POST', '/api/projects', { requestId: randomUUID(), fields })
    const project = await create(),
      other = await create()
    const root = '/api/projects/' + project.id,
      otherRoot = '/api/projects/' + other.id
    const roster = (version) => root + '/roster?revision=' + version
    const detail = () => f.json('GET', root)
    const membership = async () =>
      (
        await f.ctx.database.pool.query(
          'SELECT membership_id FROM project_members WHERE project_id=$1 AND employee_id=$2',
          [project.id, a.employee.id],
        )
      ).rows[0]?.membership_id
    assert.equal((await f.api('GET', roster(0), undefined, '')).status, 401)
    assert.equal((await f.api('GET', roster(0) + '&asEmployee=' + b.employee.id)).status, 403)
    assert.deepEqual((await f.json('GET', roster(0))).items, [])
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    const errors = [],
      writes = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === root + '/changes')
        writes.push(req.postDataJSON())
    })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#projects?project=' + project.id, { waitUntil: 'domcontentloaded' })
    const panel = page.getByRole('region', { name: '项目成员', exact: true })
    const button = (name) => panel.getByRole('button', { name, exact: true })
    const row = (person) => panel.locator('[data-project-member="' + person.id + '"]')
    await button('添加成员').click()
    await panel.getByRole('textbox', { name: '搜索员工' }).fill('一组')
    await panel.getByRole('checkbox', { name: /资料一组/ }).check()
    assert.equal(await panel.getByRole('checkbox', { name: /资料二组/ }).count(), 0)
    await panel.getByRole('textbox', { name: '搜索员工' }).fill('二组')
    await panel.getByRole('checkbox', { name: /资料二组/ }).check()
    assert.ok(await button('添加所选成员').isDisabled())
    await panel.getByRole('combobox', { name: '指定项目负责人' }).selectOption(a.employee.id)
    assert.deepEqual((await detail()).members, [])
    const committed = Promise.withResolvers()
    await page.route(
      '**' + root + '/changes',
      async (route) => {
        const result = await route.fetch()
        assert.equal(result.status(), 200)
        await route.fulfill({ status: 503, body: 'unconfirmed' })
        committed.resolve()
      },
      { times: 1 },
    )
    await button('添加所选成员').click()
    await committed.promise
    await page.reload({ waitUntil: 'domcontentloaded' })
    await button('核对原请求').waitFor()
    const receiptURL = '**/api/projects/requests/' + writes[0].requestId
    await page.route(
      receiptURL,
      async (route) => {
        const reply = await route.fetch()
        await route.fulfill({ response: reply, json: { ...(await reply.json()), id: other.id } })
      },
      { times: 1 },
    )
    await button('核对原请求').click()
    await panel.getByRole('alert').waitFor()
    await button('核对原请求').click()
    await button('核对原请求').waitFor({ state: 'hidden' })
    assert.equal(writes.length, 1)
    assert.equal((await detail()).leaderId, a.employee.id)
    const joined = await membership()
    assert.ok(joined)
    const first = await f.json('GET', roster(1) + '&limit=1')
    const second = await f.json('GET', roster(1) + '&limit=1&cursor=' + first.next)
    assert.deepEqual(
      [...first.items, ...second.items].map((m) => m.id).sort(),
      [a.employee.id, b.employee.id].sort(),
    )
    assert.equal(second.next, null)
    assert.equal(
      (await f.api('GET', otherRoot + '/roster?revision=0&cursor=' + first.next)).status,
      400,
    )

    await row(a.employee).getByRole('button', { name: '移出', exact: true }).click()
    await row(a.employee).getByRole('button', { name: '重新添加' }).waitFor()
    assert.equal(await membership(), undefined)
    assert.equal((await detail()).needsLeader, true)
    assert.equal((await f.api('GET', roster(1) + '&cursor=' + first.next)).status, 409)
    assert.equal((await f.json('GET', otherRoot + '/roster?revision=0')).total, 0)
    assert.equal(await row(a.employee).getByRole('button', { name: /对话/ }).count(), 0)
    const removed = (await f.json('GET', roster(2))).items.find((m) => m.id === a.employee.id)
    assert.equal(removed.membership, 'removed')
    assert.equal(removed.canReceiveWork, false)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await panel.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-project-roster-desktop.png'),
      })
    }
    await page.setViewportSize({ width: 390, height: 844 })
    const rejoin = row(a.employee).getByRole('button', { name: '重新添加' })
    await rejoin.click({ trial: true })
    await rejoin.focus()
    if (process.env.TELOA_UI_EVIDENCE)
      await panel.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-project-roster-narrow.png'),
      })
    const reread = f.holdSuccessfulResponses('GET', roster(2))
    try {
      await create()
      assert.equal(await reread.received, 200)
      assert.ok(
        await rejoin.isEnabled(),
        'an unrelated change must keep the verified roster action usable',
      )
      assert.ok(
        await rejoin.evaluate((button) => button === button.ownerDocument.activeElement),
        'keyboard focus remains on the chosen employee',
      )
      const [saved] = await Promise.all([
        page.waitForResponse(
          (r) => r.url() === f.base + root + '/changes' && r.request().method() === 'POST',
        ),
        page.keyboard.press('Enter'),
      ])
      assert.equal(saved.status(), 200)
    } finally {
      reread.release()
    }
    await row(a.employee).getByRole('button', { name: '移出', exact: true }).waitFor()
    assert.ok(await membership())
    assert.notEqual(await membership(), joined)
    assert.equal((await detail()).leaderId, null)
    assert.equal((await f.json('GET', roster(3))).total, 2)
    assert.equal(writes.length, 3)
    // This time the edit never reaches the platform. Confirming its absence must not submit it.
    await page.route(
      '**' + root + '/changes',
      (route) => route.fulfill({ status: 503, body: 'not delivered' }),
      { times: 1 },
    )
    await row(a.employee).getByRole('button', { name: '移出', exact: true }).click()
    await button('核对原请求').click()
    await button('重新发送原操作').waitFor()
    assert.equal((await detail()).revision, 3)
    assert.equal(writes.length, 4)
    await f.json('POST', root + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 3,
      change: { kind: 'state', action: 'archive', reason: '保存本轮交接记录' },
    })
    await button('重新发送原操作').click()
    await button('核对原请求').waitFor({ state: 'hidden' })
    assert.deepEqual(writes[4], writes[3])
    assert.equal((await detail()).revision, 4)
    assert.equal((await detail()).members.length, 2)
    await panel.getByRole('alert').filter({ hasText: '项目已变更' }).waitFor()
    await panel
      .getByRole('button', { name: '移出', exact: true })
      .first()
      .waitFor({ state: 'hidden' })
    assert.equal(await panel.getByRole('button', { name: '移出', exact: true }).count(), 0)
    assert.deepEqual(errors, [])
  },
)
