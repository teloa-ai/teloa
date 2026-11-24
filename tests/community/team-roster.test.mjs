import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

async function createRoster(t) {
  const f = await protocolFixture(t, { pairAssistant: false })
  const a = await recordTeam(f.json, '合成名册甲组')
  const b = await recordTeam(f.json, '合成名册乙组')
  for (const team of [a, b]) {
    const active = await activateTeamEmployee(f.json, team, f.endpoint)
    f.closePeers(() => active.peer.stop())
  }
  const project = await f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: {
      title: '合成跨团队项目',
      goal: '核对任务经办人',
      employeeIds: [a.employees[0].id, b.employees[0].id],
      leaderId: b.employees[0].id,
    },
  })
  const assign = (team, title) =>
    f.json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: team.employees[0].id,
      title,
      goal: '核对合成材料',
      criteria: '写下核对结果',
    })
  const one = await assign(a, '第一份待核对资料')
  const two = await assign(a, '第二份待核对资料')
  const other = await assign(b, '乙组待核对资料')
  const takeover = (team, item) =>
    f.json('POST', '/api/teams/' + team.id + '/assignments/' + item.taskId + '/delivery/commands', {
      requestId: randomUUID(),
      action: 'take-over',
    })
  const lookup = (options) =>
    '/api/work/team-directory?' + new URLSearchParams({ view: 'employees', ...options })
  const list = (options) => f.json('GET', lookup(options))
  return { ...f, a, b, one, two, other, takeover, lookup, list }
}

test('roster filters count current assignees before pagination and distinguish paused employees, team archive and owner takeovers', async (t) => {
  const { a, b, one, two, other, takeover, lookup, list, api, json } = await createRoster(t)
  const first = await list({ status: 'busy', limit: '1' })
  assert.equal(first.total, 2)
  assert.ok(first.next)
  const second = await list({ status: 'busy', limit: '1', cursor: first.next })
  assert.equal(second.next, null)
  assert.deepEqual(
    new Set([first.items[0].id, second.items[0].id]),
    new Set([a.employees[0].id, b.employees[0].id]),
  )
  for (const filters of [{ status: 'all' }, { status: 'paused' }, { team: b.id, status: 'busy' }]) {
    assert.equal((await api('GET', lookup({ ...filters, cursor: first.next }))).status, 400)
  }
  assert.equal((await api('GET', lookup({ status: 'online' }))).status, 400)
  assert.equal((await api('GET', lookup({ view: 'teams', status: 'busy' }))).status, 400)
  assert.equal((await api('GET', lookup({ status: 'busy' }), undefined, '')).status, 401)
  const current = async (team, status) => (await list({ team: team.id, status })).items
  assert.equal((await current(a, 'busy'))[0].task.id, two.taskId)
  assert.equal((await current(b, 'busy'))[0].task.id, other.taskId)
  assert.equal((await list({ status: 'busy', q: a.name })).total, 1)
  await json('PUT', '/api/teams/' + a.id + '/resources/' + a.employees[0].resourceId + '/enabled', {
    enabled: false,
  })
  assert.ok((await current(a, 'paused')).some((entry) => entry.id === a.employees[0].id))
  assert.deepEqual(
    (await current(a, 'busy')).map((entry) => [entry.id, entry.status]),
    [[a.employees[0].id, 'paused']],
  )
  await takeover(a, two)
  assert.equal((await current(a, 'busy'))[0].task.id, one.taskId)
  await takeover(a, one)
  assert.deepEqual(await current(a, 'busy'), [])
  assert.equal(
    (await current(a, 'paused')).find((entry) => entry.id === a.employees[0].id).task,
    null,
  )
  await json('POST', '/api/teams/' + b.id + '/lifecycle', {
    requestId: randomUUID(),
    expectedRevision: 0,
    action: 'archive',
  })
  assert.equal((await list({ status: 'busy' })).total, 0)
  const archived = await list({ status: 'busy', state: 'archived', team: b.id })
  assert.deepEqual(
    archived.items.map((row) => [row.id, row.task.id]),
    [[b.employees[0].id, other.taskId]],
  )
})

test(
  'Firefox restores the selected roster status across the team directory, a team roster, an employee profile and task navigation',
  { timeout: 110000 },
  async (t) => {
    const f = await createRoster(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 900 },
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(11000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const staff = (team) => page.locator('[data-roster-id="' + team.employees[0].id + '"]')
    const filters = page.getByRole('group', { name: '员工状态', exact: true })
    const busy = filters.getByRole('button', { name: '有待办', exact: true })
    const paused = filters.getByRole('button', { name: '暂停', exact: true })
    await page.goto(f.base + '/#teams?view=employees')
    await busy.press('Enter')
    await staff(f.a).waitFor()
    await staff(f.b).waitFor()
    await page.getByRole('combobox', { name: '团队', exact: true }).selectOption(f.a.id)
    await staff(f.b).waitFor({ state: 'detached' })
    await staff(f.a).getByRole('link', { name: '第二份待核对资料' }).click()
    await page.waitForURL((url) => url.hash.includes(f.two.taskId))
    await page.goBack()
    await staff(f.a).waitFor()
    assert.equal(await busy.getAttribute('aria-pressed'), 'true')
    await paused.press('Space')
    await staff(f.a).waitFor({ state: 'detached' })
    await page.reload()
    assert.equal(await paused.getAttribute('aria-pressed'), 'true')
    await page.goto(f.base + '/#employees?team=' + f.a.id + '&status=busy')
    await staff(f.a).waitFor()
    const rosterPanel = page.getByRole('region', { name: '按员工列', exact: true })
    async function capture(size) {
      if (!process.env.TELOA_UI_EVIDENCE) return
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await rosterPanel.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-roster-filter-' + size + '.png'),
        animations: 'disabled',
      })
    }
    await capture('desktop')
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('narrow')
    const clipped = await filters.evaluate((element) => {
      const box = element.getBoundingClientRect()
      return box.left < 0 || box.right > element.ownerDocument.defaultView.innerWidth
    })
    assert.equal(clipped, false)
    await staff(f.a).getByRole('button').first().press('Enter')
    await page.getByRole('heading', { name: f.a.employees[0].name, exact: true }).waitFor()
    await page.goBack()
    await staff(f.a).waitFor()
    assert.equal(await busy.getAttribute('aria-pressed'), 'true')
    await f.takeover(f.a, f.two)
    await staff(f.a).getByRole('link', { name: '第一份待核对资料' }).waitFor()
    await f.takeover(f.a, f.one)
    await staff(f.a).waitFor({ state: 'detached' })
    await page.getByRole('combobox', { name: '业务团队', exact: true }).selectOption(f.b.id)
    await staff(f.b).getByRole('link', { name: '乙组待核对资料' }).waitFor()
    assert.equal(await busy.getAttribute('aria-pressed'), 'true')
    assert.deepEqual(errors, [])
  },
)
