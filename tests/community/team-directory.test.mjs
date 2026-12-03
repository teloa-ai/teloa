import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam, recordSource } from './business-fixture.mjs'

async function fixture(t) {
  const f = await protocolFixture(t, { pairAssistant: false }),
    a = await recordTeam(f.json, '合成核对甲组'),
    b = await recordTeam(f.json, '合成核对乙组')
  return { ...f, a, b }
}
test('team cards count adopted employees and configured sources; employees and archived teams retain their exact identity', async (t) => {
  const f = await fixture(t)
  const list = (filters) =>
    f.json('GET', '/api/work/team-directory?' + new URLSearchParams(filters))
  assert.equal((await f.api('GET', '/api/work/team-directory', undefined, '')).status, 401)
  assert.equal(
    (await f.api('GET', '/api/work/team-directory?asEmployee=' + f.a.employees[0].id)).status,
    403,
  )
  const source = await recordSource(f.json, f.a, 'Synthetic source for team A')
  const teams = await list({ q: '合成核对', limit: '1' })
  assert.equal(teams.total, 2)
  assert.ok(teams.next)
  const second = await list({ q: '合成核对', limit: '1', cursor: teams.next })
  const entries = [...teams.items, ...second.items]
  const a = entries.find((row) => row.id === f.a.id),
    b = entries.find((row) => row.id === f.b.id)
  assert.equal(a.sources, 1)
  assert.equal(b.sources, 0)
  assert.equal(a.employeeCount, f.a.employees.length)
  assert.ok(!JSON.stringify(entries).includes(source.id))
  assert.equal(
    (
      await f.api(
        'GET',
        '/api/work/team-directory?' +
          new URLSearchParams({ view: 'employees', cursor: teams.next }),
      )
    ).status,
    400,
  )
  const roles = await list({ view: 'employees', q: f.a.employees[0].name })
  assert.deepEqual(
    new Set(
      roles.items.filter((row) => [f.a.id, f.b.id].includes(row.teamId)).map((row) => row.id),
    ),
    new Set([f.a.employees[0].id, f.b.employees[0].id]),
  )
  const only = await list({ view: 'employees', team: f.b.id })
  assert.ok(only.items.every((row) => row.teamId === f.b.id))
  await f.json('POST', '/api/teams/' + f.a.id + '/lifecycle', {
    requestId: randomUUID(),
    expectedRevision: 0,
    action: 'archive',
  })
  assert.deepEqual(
    (await list({ q: '合成核对' })).items.map((row) => row.id),
    [f.b.id],
  )
  assert.deepEqual(
    (await list({ state: 'archived', q: '合成核对' })).items.map((row) => row.id),
    [f.a.id],
  )
  assert.ok(
    (await list({ view: 'employees', state: 'archived', team: f.a.id })).items.some(
      (row) => row.id === f.a.employees[0].id,
    ),
  )
})
test(
  'the six navigation entries open both original team views; back and narrow windows retain the selected team and employee filter',
  { timeout: 110000 },
  async (t) => {
    const f = await fixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      colorScheme: 'light',
      reducedMotion: 'reduce',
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
    await page.goto(f.base + '/#home')
    const nav = page.getByRole('navigation', { name: '主导航', exact: true })
    const entry = nav.getByRole('button', { name: '团队', exact: true })
    await entry.waitFor()
    assert.equal(await nav.getByRole('button').count(), 6)
    await entry.click()
    const hub = page.locator('[data-team-directory]'),
      search = hub.getByRole('searchbox')
    await search.fill('合成核对')
    const a = hub.locator('[data-directory-team="' + f.a.id + '"]'),
      b = hub.locator('[data-directory-team="' + f.b.id + '"]')
    await a.waitFor()
    await b.waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await hub.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-team-directory.png'),
      })
    }
    await a.getByRole('button').first().click()
    await page.getByRole('heading', { name: f.a.name, exact: true }).waitFor()
    assert.equal(await entry.getAttribute('aria-current'), 'page')
    await page.goBack()
    await b.waitFor()
    assert.equal(await search.inputValue(), '合成核对')
    const bEntry = page.url()
    await b.locator('[data-team-staff]').click()
    const roster = page.locator('[data-roster-id="' + f.b.employees[0].id + '"]')
    await roster.waitFor()
    assert.equal(
      await page.getByRole('link', { name: '按团队列', exact: true }).getAttribute('href'),
      new URL(bEntry).hash,
    )
    const exportTeam = page.locator('summary').filter({ hasText: '导出模板' })
    const teamRules = page.locator('summary').filter({ hasText: '已登记的交接依赖' })
    await exportTeam.click()
    await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === '/api/teams/' + f.b.id && r.ok()),
      page.evaluate(() => globalThis.dispatchEvent(new Event('focus'))),
    ])
    await teamRules.waitFor()
    assert.equal(await exportTeam.count(), 1)
    assert.ok(await exportTeam.evaluate((summary) => summary.parentElement.open))
    assert.equal(await roster.count(), 1)
    assert.equal(await page.getByLabel('业务团队', { exact: true }).inputValue(), f.b.id)
    await page.goBack()
    await hub.getByRole('button', { name: '按员工列', exact: true }).click()
    const person = hub.locator('[data-directory-employee="' + f.b.employees[0].id + '"]')
    await person.waitFor()
    await search.fill(f.b.employees[0].name)
    await hub.getByRole('combobox', { name: '团队', exact: true }).selectOption(f.b.id)
    await page.waitForFunction(
      (id) =>
        globalThis.document.querySelectorAll('[data-directory-employee]').length === 1 &&
        !!globalThis.document.querySelector('[data-directory-employee="' + id + '"]'),
      f.b.employees[0].id,
    )
    await person.getByRole('button', { name: f.b.name, exact: true }).click()
    await page.getByRole('heading', { name: f.b.name, exact: true }).waitFor()
    await page.goBack()
    await person.waitFor()
    assert.equal(
      await hub.getByRole('combobox', { name: '团队', exact: true }).inputValue(),
      f.b.id,
    )
    assert.equal(await search.inputValue(), f.b.employees[0].name)
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(
      await hub.evaluate(
        (el) =>
          el.ownerDocument.documentElement.scrollWidth <= el.ownerDocument.defaultView.innerWidth,
      ),
    )
    if (process.env.TELOA_UI_EVIDENCE)
      await hub.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-team-directory-employees-mobile.png'),
      })
    await person.getByRole('button').first().press('Enter')
    await page.waitForURL((url) => url.hash.includes('employee=' + f.b.employees[0].id))
    const heading = page.getByRole('heading', {
      name: f.b.employees[0].name,
      level: 1,
      exact: true,
    })
    await heading.waitFor()
    const detail = page.locator('[data-team-staff]')
    const returnLink = detail.getByRole('link', { name: '按员工列', exact: true })
    assert.ok((await heading.boundingBox()).y < 260)
    await returnLink.click()
    await person.waitFor()
    assert.equal(await search.inputValue(), f.b.employees[0].name)
    assert.equal(
      await hub.getByRole('combobox', { name: '团队', exact: true }).inputValue(),
      f.b.id,
    )
    await person.getByRole('button').first().press('Enter')
    await page.reload()
    await heading.waitFor()
    assert.equal(await page.getByLabel('业务团队', { exact: true }).inputValue(), f.b.id)
    const { peer } = await activateTeamEmployee(f.json, f.b, f.endpoint)
    f.closePeers(() => peer.stop())
    await page.goBack()
    await person
      .getByRole('button', { name: '与' + f.b.employees[0].name + '对话', exact: true })
      .click()
    await page.waitForURL(/#conversation=/)
    const personalId = page.url().split('#conversation=')[1]
    const presentation = await f.json(
      'GET',
      '/api/work/conversations/' + personalId + '/presentation',
    )
    assert.equal(presentation.id, personalId)
    const choices = await f.json('GET', '/api/work/conversations?kind=employee')
    assert.ok(
      choices.items.some(
        (row) => row.id === personalId && row.employee?.id === f.b.employees[0].id,
      ),
    )
    assert.deepEqual(errors, [])
  },
)

test('sample employee rows fit their content and open a focused profile at desktop and narrow widths', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const { examples } = await f.json('GET', '/api/team-examples')
  const { teamId } = await f.json('POST', '/api/team-examples', {
    requestId: randomUUID(),
    package: examples[0].package,
  })
  const team = await f.json('GET', '/api/teams/' + teamId)
  const [person] = team.employees
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const context = await browser.newContext({ locale: 'zh-CN', reducedMotion: 'reduce' })
  assert.ok(
    (
      await context.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  for (const width of [1480, 390]) {
    const page = await context.newPage()
    await page.setViewportSize({ width, height: 844 })
    const query = new URLSearchParams({ view: 'employees', team: teamId, q: person.name })
    await openWorkbenchPage(page, f.base + '/#teams?' + query, 'signed-in')
    const row = page.locator('[data-roster-id="' + person.id + '"]')
    await row.waitFor()
    const table = page.getByRole('table', { name: '按员工列' })
    assert.equal(await table.locator('thead th').count(), 3)
    if (width > 900) {
      const gap = await table.evaluate((el) => el.parentElement.clientHeight - el.offsetHeight)
      assert.ok(Math.abs(gap) <= 2, 'the viewport fits the single row')
    }
    const fitsWindow = () =>
      page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    assert.ok(await fitsWindow())
    const sort = page.getByRole('combobox', { name: '排序' })
    assert.ok((await sort.boundingBox()).height >= (width < 760 ? 44 : 40))
    await sort.focus()
    await sort.press('End')
    await sort.press('Enter')
    await page.waitForURL(
      (url) => new URLSearchParams(url.hash.split('?')[1]).get('sort') === 'duty',
    )
    const list = new URL(page.url()).hash
    await row.locator('[data-teloa-entry]').press('Enter')
    const heading = page.getByRole('heading', { name: person.name, level: 1 })
    await heading.waitFor()
    const profile = page.getByRole('button', { name: '打开员工档案' })
    await profile.waitFor()
    assert.ok((await profile.boundingBox()).y < 844)
    assert.ok(await fitsWindow())
    const related = page.locator('summary', { hasText: '团队名册与准备' })
    assert.equal(await related.evaluate((el) => el.parentElement.open), false)
    assert.equal(await page.getByRole('region', { name: '员工记忆' }).count(), 0)
    assert.equal(await page.getByRole('alert').count(), 0)
    await profile.click()
    await page.getByRole('dialog').getByRole('tab', { name: '工作', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await related.press('Enter')
    await page.getByRole('heading', { name: '团队准备', exact: true }).waitFor()
    await page.getByRole('link', { name: '按员工列', exact: true }).click()
    await row.waitFor()
    assert.equal(new URL(page.url()).hash, list)
    await page.close()
  }
})

test(
  'two tabs can pin separate team pages concurrently and reopen the exact dashboard after a reload',
  { timeout: 100000 },
  async (t) => {
    const f = await fixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1300, height: 900 },
    })
    await context.addInitScript(() =>
      Object.defineProperty(globalThis.navigator, 'locks', { value: undefined }),
    )
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const a = await context.newPage(),
      b = await context.newPage()
    a.setDefaultTimeout(12000)
    b.setDefaultTimeout(12000)
    const board = f.a.resources.find((entry) => entry.resource.kind === 'dashboard')
    const aRoute =
        '#business?' +
        new URLSearchParams({ team: f.a.id, section: 'dashboards', board: board.id }),
      bRoute = '#employees?team=' + f.b.id
    await Promise.all([a.goto(f.base + '/' + aRoute), b.goto(f.base + '/' + bRoute)])
    await Promise.all(
      [a, b].map((page) => page.getByRole('button', { name: '固定到左栏', exact: true }).click()),
    )
    const pins = (page) => page.getByRole('region', { name: '已固定', exact: true })
    const aTitle = f.a.name + ' · ' + board.resource.title,
      bTitle = f.b.name + ' · 员工'
    await pins(a).getByRole('button', { name: bTitle, exact: true }).waitFor()
    await pins(b).getByRole('button', { name: aTitle, exact: true }).waitFor()
    const saved = await a.evaluate(() =>
      Object.entries(globalThis.localStorage)
        .filter(([key]) => key.startsWith('teloa:team-pages:'))
        .map(([, value]) => value)
        .join(''),
    )
    assert.ok(saved.includes(board.id))
    assert.ok(!saved.includes(f.a.name))
    assert.ok(!saved.includes(f.b.name))
    await a.goto(f.base + '/#home')
    await pins(a).getByRole('button', { name: aTitle, exact: true }).click()
    await a.waitForURL((url) => url.hash === aRoute)
    await a.getByRole('button', { name: '取消固定', exact: true }).waitFor()
    await a.reload()
    await pins(a).getByRole('button', { name: bTitle, exact: true }).click()
    await a.waitForURL((url) => url.hash === bRoute)
    await a.getByRole('button', { name: '取消固定', exact: true }).click()
    await pins(b).getByRole('button', { name: bTitle, exact: true }).waitFor({ state: 'hidden' })
    assert.equal(await pins(b).getByRole('button', { name: aTitle, exact: true }).count(), 1)
    const { examples } = await f.json('GET', '/api/team-examples')
    const sample = await f.json('POST', '/api/team-examples', {
      requestId: randomUUID(),
      package: examples[0].package,
    })
    const sampleTeam = await f.json('GET', '/api/teams/' + sample.teamId)
    const sampleBoard = sampleTeam.resources.find((item) => item.resource.kind === 'dashboard')
    const sampleTitle = sampleTeam.name + ' · ' + sampleBoard.resource.title
    await a.goto(
      f.base +
        '/#business?' +
        new URLSearchParams({
          team: sample.teamId,
          section: 'dashboards',
          board: sampleBoard.id,
        }),
    )
    await a.getByRole('button', { name: '固定到左栏', exact: true }).click()
    await pins(b).getByRole('button', { name: sampleTitle, exact: true }).waitFor()
    await f.json('DELETE', '/api/team-examples/' + sample.teamId)
    await b.reload()
    const unavailable = pins(b).getByRole('button', { name: '该固定页已不可用', exact: true })
    await unavailable.waitFor()
    assert.ok(await unavailable.isDisabled())
    assert.equal(await pins(b).getByRole('button', { name: sampleTitle, exact: true }).count(), 0)
    const guest = await browser.newPage({ locale: 'zh-CN' })
    await guest.goto(f.base + '/' + aRoute)
    assert.equal(await pins(guest).count(), 0)
  },
)

test(
  'returning from the roster keeps the employee-view button under a stationary mouse while the directory count arrives',
  { timeout: 85000 },
  async (t) => {
    const f = await fixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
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
    const page = await context.newPage()
    const query = new URLSearchParams({ q: '合成核对' })
    await page.goto(f.base + '/#teams?' + query)
    const hub = page.locator('[data-team-directory]')
    const team = hub.locator('[data-directory-team="' + f.b.id + '"]')
    await team.locator('[data-team-staff]').click()
    await page.locator('[data-roster-id="' + f.b.employees[0].id + '"]').waitFor()
    const ready = Promise.withResolvers(),
      release = Promise.withResolvers()
    await page.route('**/api/work/team-directory?**', async (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get('view') === 'teams' && url.searchParams.get('q') === '合成核对') {
        ready.resolve()
        await release.promise
      }
      await route.continue()
    })
    try {
      await page.goBack()
      const toggle = hub.getByRole('button', { name: '按员工列', exact: true })
      await toggle.waitFor()
      await ready.promise
      const initial = await toggle.boundingBox()
      const x = initial.x + initial.width / 2,
        y = initial.y + initial.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      release.resolve()
      await team.waitFor()
      const after = await toggle.boundingBox()
      assert.ok(
        Math.abs(after.y - initial.y) < 1,
        'loading the result moved the employee filter from ' + initial.y + ' to ' + after.y,
      )
      await page.mouse.up()
      await hub.locator('[data-directory-employee="' + f.b.employees[0].id + '"]').waitFor()
      assert.equal(await hub.getByRole('searchbox').inputValue(), '合成核对')
    } finally {
      release.resolve()
    }
  },
)
