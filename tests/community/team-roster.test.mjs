import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { source } from './application-program-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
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

test(
  'both employee directories retain the focused second-page employee when the workbench refreshes',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const employees = Array.from({ length: 41 }, (_, index) => {
      const number = String(index + 1).padStart(2, '0')
      return {
        kind: 'employee-template',
        key: 'reader-' + number,
        source: 'program-fixtures',
        version: '1.0.0',
        title: '校对员 ' + number,
        description: '核对样本',
        dependencies: [],
        definition: {
          duties: '核对样本',
          scope: index === 40 ? '样票复核' : '本团队',
          needsModel: true,
        },
      }
    })
    const skill = {
      source: 'program-fixtures',
      key: 'compare-editions',
      version: '1.0.0',
      kind: 'skill',
      title: '版本比对',
      description: '比较两份稿件',
      dependencies: [],
      definition: { steps: ['找出修改的段落'] },
    }
    employees[39].dependencies.push({
      name: 'comparison',
      required: false,
      resource: { source: skill.source, kind: skill.kind, key: skill.key, version: skill.version },
    })
    const team = await recordTeam(f.json, '分页名册组', source([...employees, skill]))
    const last = team.employees.find((employee) => employee.name === '校对员 41')
    assert.ok(last)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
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
    for (const entry of ['teams?view=employees&team=', 'employees?team=']) {
      const initial = page.waitForResponse((response) => {
        const url = new URL(response.url())
        return (
          response.ok() &&
          url.pathname === '/api/work/team-directory' &&
          url.searchParams.get('team') === team.id &&
          url.searchParams.get('status') === 'all'
        )
      })
      await page.goto(f.base + '/#' + entry + team.id, { waitUntil: 'domcontentloaded' })
      const initialUrl = new URL((await initial).url())
      const rows = page.locator('[data-roster-id]')
      await rows.nth(39).waitFor()
      assert.equal(await rows.count(), 40)
      const teamRoster = entry.startsWith('employees?')
      if (teamRoster) await page.getByText('41 位', { exact: true }).waitFor()
      const more = page.getByRole('button', { name: '加载更多', exact: true })
      const refresh = () => page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await pressMouseOn(page, more)
      const held = f.holdSuccessfulResponses('GET', initialUrl.pathname + initialUrl.search)
      try {
        await refresh()
        await t.waitFor(() => assert.ok(held.count()), { timeout: 10000 })
        await page.mouse.up()
        assert.equal(await rows.count(), 40)
      } finally {
        held.release()
      }
      const person = page.locator('[data-roster-id="' + last.id + '"] button').first()
      await person.focus()
      assert.equal(await rows.count(), 41)
      const [lastPage] = await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url())
          return (
            response.ok() &&
            url.pathname === '/api/work/team-directory' &&
            url.searchParams.get('team') === team.id &&
            url.searchParams.has('cursor')
          )
        }),
        refresh(),
      ])
      assert.deepEqual(
        (await lastPage.json()).items.map((item) => item.id),
        [last.id],
      )
      assert.ok(await person.evaluate((el) => el === el.ownerDocument.activeElement))
      await page.getByRole('button', { name: '有待办', exact: true }).click()
      await rows.first().waitFor({ state: 'detached' })
      assert.equal(await rows.count(), 0)
      if (teamRoster) {
        await page.getByText('0 位', { exact: true }).waitFor()
        await page.getByRole('button', { name: '重置筛选', exact: true }).press('Enter')
        await page.getByText('41 位', { exact: true }).waitFor()
        assert.equal(await rows.count(), 40)
        assert.equal(
          new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('team'),
          team.id,
        )
        const search = page.getByRole('searchbox', { name: '搜名字、岗位，或它擅长的事' })
        await search.fill(skill.title)
        await page.getByText('1 位', { exact: true }).waitFor()
        await rows.getByText('校对员 40', { exact: true }).waitFor()
        await search.fill('样票复核')
        await page.getByText('1 位', { exact: true }).waitFor()
        assert.equal(await rows.count(), 1)
        await person.press('Enter')
        await page.waitForURL((url) => url.hash.includes('employee=' + last.id))
        assert.equal(
          new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q'),
          '样票复核',
        )
        await page.goBack()
        await person.waitFor()
        assert.equal(await search.inputValue(), '样票复核')
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.getByText('1 位', { exact: true }).waitFor()
        await search.fill('不存在的姓名')
        await page.getByRole('button', { name: '重置筛选', exact: true }).press('Enter')
        await page.getByText('41 位', { exact: true }).waitFor()
        assert.equal(await search.inputValue(), '')
        await page.getByRole('button', { name: '暂停', exact: true }).click()
        await search.fill('校对员 41')
        await page.getByRole('button', { name: '清空搜索', exact: true }).press('Enter')
        assert.equal(await search.inputValue(), '')
        assert.equal(
          await page
            .getByRole('button', { name: '暂停', exact: true })
            .getAttribute('aria-pressed'),
          'true',
        )
      }
    }
  },
)

test(
  'the team roster can find retired employees and keeps only the selected retired profile visible by default',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const employees = ['在册甲', '在册乙', '原校对甲', '原校对乙'].map((title, index) => ({
      kind: 'employee-template',
      source: 'program-fixtures',
      key: 'staff-' + index,
      version: '1.0.0',
      title,
      description: '核对合成材料',
      dependencies: [],
      definition: { duties: '校对', scope: '本团队', needsModel: false },
    }))
    const team = await recordTeam(f.json, '校对处', source(employees))
    const retired = team.employees.filter((person) => person.name.startsWith('原校对'))
    assert.equal(retired.length, 2)
    for (const person of retired) {
      const path = '/api/teams/' + team.id + '/employees/' + person.id + '/retirement'
      const current = await f.json('GET', path)
      const result = await f.json('POST', path, {
        requestId: randomUUID(),
        expectedRevision: current.revision,
        confirmName: person.name,
        reason: '结束合成轮值',
      })
      assert.equal(result.status, 'retired')
    }
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(10000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const base = f.base + '/#employees?team=' + team.id
    await page.goto(base, { waitUntil: 'domcontentloaded' })
    const roster = page.getByRole('region', { name: '按员工列', exact: true })
    const rows = roster.locator('[data-roster-id]')
    const count = (n) => roster.getByText(n + ' 位', { exact: true }).waitFor()
    await count(2)
    const toggle = roster.locator('[data-roster-retired-toggle]')
    await toggle.press('Enter')
    await count(4)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await count(4)
    await toggle.press('Enter')
    await count(2)
    const search = roster.getByRole('searchbox')
    await search.fill('原校对')
    await rows.getByText(retired[0].name, { exact: true }).waitFor()
    assert.equal(await rows.count(), 2)
    await roster.getByRole('button', { name: '清空搜索' }).press('Enter')
    await rows.getByText(retired[0].name, { exact: true }).waitFor({ state: 'detached' })
    await page.goto(base + '&employee=' + retired[0].id)
    await page.locator('summary').filter({ hasText: '团队名册与准备' }).click()
    await count(3)
    await rows.getByText(retired[0].name, { exact: true }).waitFor()
    assert.equal(await rows.getByText(retired[1].name, { exact: true }).count(), 0)
    const query = '/api/work/team-directory?view=employees&team=' + team.id + '&limit=1'
    const first = await f.json('GET', query)
    assert.equal(first.total, 4)
    const next = await f.json(
      'GET',
      query + '&hideRetired=false&cursor=' + encodeURIComponent(first.next),
    )
    assert.equal(next.total, 4)
    assert.notEqual(next.items[0].id, first.items[0].id)
    assert.equal((await f.api('GET', '/api/work/team-directory?hideRetired=true')).status, 400)
    assert.equal((await f.api('GET', query + '&selected=' + retired[0].id)).status, 400)

    assert.equal(
      (await f.api('GET', query + '&hideRetired=true&cursor=' + encodeURIComponent(first.next)))
        .status,
      400,
    )
    const filtered = await f.json('GET', query + '&hideRetired=true')
    assert.equal(filtered.total, 2)
    assert.equal(
      (
        await f.api(
          'GET',
          query +
            '&hideRetired=true&selected=' +
            retired[0].id +
            '&cursor=' +
            encodeURIComponent(filtered.next),
        )
      ).status,
      400,
    )
  },
)

test(
  'rosters order names and duties across pages using the selected language',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const names = ['朱', '阿', '校对员 10', '校对员 2', 'Åke', 'ake', '阿']
    const roles = names.map((title, index) => ({
      kind: 'employee-template',
      source: 'program-fixtures',
      key: 'reader-' + index,
      version: '1.0.0',
      title,
      description: '核对合成资料',
      dependencies: [],
      definition: { duties: index % 2 ? '岗 10' : '岗 2', scope: '本团队', needsModel: false },
    }))
    const team = await recordTeam(f.json, '名册排序组', source(roles))
    const query = (sort, locale, cursor) =>
      '/api/work/team-directory?' +
      new URLSearchParams({
        view: 'employees',
        team: team.id,
        sort,
        locale,
        limit: '2',
        ...(cursor && { cursor }),
      })
    const expected = (sort, locale) => {
      const { compare } = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
      return [...team.employees]
        .sort(
          (a, b) =>
            (sort === 'duty' ? compare(a.duties, b.duties) : 0) ||
            compare(a.name, b.name) ||
            compare(a.id, b.id),
        )
        .map((row) => row.id)
    }
    for (const locale of [
      'zh-CN',
      'zh-Hant',
      'en',
      'ja',
      'ko',
      'vi',
      'es',
      'fr',
      'de',
      'pt',
      'zh-TW',
      'zh-HK',
    ]) {
      for (const sort of ['name', 'duty']) {
        let cursor
        const ids = []
        do {
          const page = await f.json('GET', query(sort, locale, cursor))
          assert.equal(page.total, names.length)
          ids.push(...page.items.map((row) => row.id))
          cursor = page.next
          assert.ok(ids.length <= names.length)
        } while (cursor)
        assert.deepEqual(ids, expected(sort, locale))
      }
    }
    const first = await f.json('GET', query('duty', 'zh-CN'))
    assert.equal((await f.api('GET', query('name', 'zh-CN', first.next))).status, 400)
    assert.equal((await f.api('GET', query('duty', 'zh-TW', first.next))).status, 400)
    assert.equal((await f.api('GET', query('duty', 'unsupported'))).status, 400)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const rows = page.locator('[data-roster-id]')
    const expectRows = (sort, locale) =>
      t.waitFor(
        async () => {
          const ids = await rows.evaluateAll((els) => els.map((el) => el.dataset.rosterId))
          assert.deepEqual(ids, expected(sort, locale))
        },
        { timeout: 10000 },
      )
    for (const entry of ['teams?view=employees&team=', 'employees?team=']) {
      await page.goto(f.base + '/#' + entry + team.id, { waitUntil: 'domcontentloaded' })
      const order = page.getByRole('combobox', { name: '排序', exact: true })
      await expectRows('name', 'zh-CN')
      await order.selectOption('duty')
      await expectRows('duty', 'zh-CN')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expectRows('duty', 'zh-CN')
      assert.equal(await order.inputValue(), 'duty')
      await rows.first().getByRole('button').first().click()
      await page.waitForURL((url) => url.hash.includes('employee='))
      await page.goBack()
      await expectRows('duty', 'zh-CN')
      assert.equal(await order.inputValue(), 'duty')
    }
    const region = page.getByRole('region', { name: '按员工列', exact: true })
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 })
      const order = region.getByRole('combobox', { name: '排序', exact: true })
      await order.scrollIntoViewIfNeeded()
      assert.ok(
        await order.evaluate((el) => {
          const rect = el.getBoundingClientRect()
          return (
            rect.left >= 0 &&
            rect.right <= el.ownerDocument.defaultView.innerWidth &&
            el.contains(
              el.ownerDocument.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
            )
          )
        }),
      )
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await region.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'team-roster-order-' + width + '.png'),
          animations: 'disabled',
        })
      }
    }
    const appearance = '/api/settings/display'
    const display = await f.json('GET', appearance)
    await f.json('PUT', appearance, {
      expectedRevision: display.revision,
      requestId: randomUUID(),
      preferences: { ...display.preferences, language: 'en' },
    })
    await page.getByRole('combobox', { name: 'Sort', exact: true }).waitFor()
    await expectRows('duty', 'en')
    const anchor = first.items.at(-1)
    const profile = '/api/teams/' + team.id + '/employees/' + anchor.id + '/profile'
    const { name, scope, avatarKey, revision } = await f.json('GET', profile)
    await f.json('PUT', profile, {
      name,
      scope,
      avatarKey,
      expectedRevision: revision,
      requestId: randomUUID(),
      duties: '0'.repeat(32000),
    })
    assert.equal((await f.api('GET', query('duty', 'zh-CN', first.next))).status, 400)
    const single = query('duty', 'zh-CN').replace('limit=2', 'limit=1')
    const changed = await f.json('GET', single)
    assert.equal(changed.items[0].id, anchor.id)
    assert.ok(changed.next.length < 256)
    const following = await f.json('GET', single + '&cursor=' + encodeURIComponent(changed.next))
    assert.notEqual(following.items[0].id, anchor.id)
  },
)
