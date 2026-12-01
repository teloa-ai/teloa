import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { clickAcrossTaskLayouts } from './pointer-fixture.mjs'

async function setup(t) {
  const f = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(f.json, '合成排班组')
  const second = await recordTeam(f.json, '合成支持组')
  const group = await f.json('POST', '/api/groups', {
    requestId: randomUUID(),
    name: '合成协作群',
    employeeIds: [team.employees[0].id, second.employees[0].id],
  })
  const note = await f.json('POST', '/api/materials', {
    requestId: randomUUID(),
    source: { kind: 'authored' },
    format: 'markdown',
    title: '合成交接手册',
    body: '# Private body used only by the reader',
  })
  return { ...f, team, second, group, note }
}

test('global search facets come from the signed-in directories and a cursor stays bound to the query', async (t) => {
  const f = await setup(t)
  const search = (q, category = 'all', extra = {}) =>
    f.json('GET', '/api/work/search?' + new URLSearchParams({ q, category, ...extra }))
  assert.equal((await f.api('GET', '/api/work/search', undefined, '')).status, 401)
  assert.equal(
    (await f.api('GET', '/api/work/search?asEmployee=' + f.team.employees[0].id)).status,
    403,
  )
  const all = await search('合成')
  assert.ok(all.counts.business >= 2)
  assert.equal(all.counts.group, 1)
  assert.equal(all.counts.knowledge, 1)
  assert.ok(all.items.some((hit) => hit.kind === 'business' && hit.id === f.team.id))
  assert.ok(all.items.some((hit) => hit.kind === 'role' && hit.teamId === f.team.id))
  const doc = all.items.find((hit) => hit.kind === 'knowledge')
  assert.equal(doc.id, f.note.documentId)
  assert.equal(doc.version, '1')
  assert.ok(!JSON.stringify(all).includes('Private body'))
  const only = await search('合成', 'group')
  assert.deepEqual(
    only.items.map((v) => v.id),
    [f.group.id],
  )
  assert.deepEqual(only.counts, all.counts)
  const keys = []
  let page = await search('合成', 'all', { limit: '1' }),
    first = page.next
  assert.ok(first)
  for (;;) {
    keys.push(...page.items.map((v) => v.key))
    if (!page.next) break
    page = await search('合成', 'all', { limit: '1', cursor: page.next })
  }
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(
    keys.length,
    Object.values(all.counts).reduce((a, b) => a + b, 0),
  )
  assert.equal(
    (await f.api('GET', '/api/work/search?' + new URLSearchParams({ q: 'new', cursor: first })))
      .status,
    400,
  )
  const market = await search('', 'resource', { limit: '80' })
  assert.ok(market.items.some((hit) => hit.kind === 'market'))
  assert.ok(market.items.every((hit) => ['market', 'capability'].includes(hit.kind)))
})

test('an adopted HTTP application is searchable only with a working team connection and a paired online Node', async (t) => {
  const f = await setup(t),
    root = '/api/teams/' + f.team.id
  const app = f.team.resources.find((row) => row.resource.key === 'investigation-tickets')
  const search = () =>
    f.json('GET', '/api/work/search?' + new URLSearchParams({ q: app.id, category: 'resource' }))
  const { peer } = await activateTeamEmployee(f.json, f.team, f.endpoint)
  f.closePeers(() => peer.stop())
  assert.deepEqual((await search()).items, [])
  const connection = await f.json('POST', '/api/accounts', {
    teamId: f.team.id,
    kind: 'connection',
    name: 'Synthetic application connection',
    settings: { url: 'https://example.invalid/', secret: { mode: 'none' } },
  })
  await f.json('PUT', root + '/resources/' + app.id + '/bindings', {
    type: 'connection',
    reference: connection.id,
  })
  const found = await search()
  assert.deepEqual(
    found.items.map((row) => [row.kind, row.id, row.teamId]),
    [['capability', app.id, f.team.id]],
  )
  assert.ok(!JSON.stringify(found).includes(connection.id))
  await peer.stop()
  f.closePeers(async () => {})
  assert.deepEqual((await search()).items, [])
})

test('hidden conversation titles and revoked team editions never return through search or its deep link', async (t) => {
  const f = await setup(t),
    doc = f.note.documentId,
    team = '/api/teams/' + f.team.id + '/materials/' + doc
  const normal = await f.json('POST', '/conversations', {})
  const op = async (expectedRevision, change) =>
    f.json('POST', '/api/work/conversations/' + normal.id + '/presentation', {
      requestId: randomUUID(),
      expectedRevision,
      change,
    })
  await op(0, { kind: 'rename', title: 'Synthetic searchable title' })
  const privateId = randomUUID()
  await f.ctx.database.pool.query(
    'INSERT INTO conversations(id,workspace_id,owner_id,owner_title,is_side) SELECT $1,workspace_id,owner_id,$2,true FROM conversations WHERE id=$3',
    [privateId, 'Synthetic searchable title', normal.id],
  )
  const search = (q, category) =>
    f.json('GET', '/api/work/search?' + new URLSearchParams({ q, category }))
  assert.deepEqual(
    (await search('Synthetic searchable', 'conversation')).items.map((v) => v.id),
    [normal.id],
  )
  await op(1, { kind: 'archive' })
  assert.deepEqual((await search('Synthetic searchable', 'conversation')).items, [])
  await f.json('PUT', team + '/use', {
    expectedRevision: 0,
    use: { mode: 'fixed', version: 1, searchable: true },
  })
  await f.json('PUT', '/api/teams/' + f.second.id + '/materials/' + doc + '/use', {
    expectedRevision: 0,
    use: { mode: 'follow', searchable: false },
  })
  const editions = await search('合成交接手册', 'knowledge')
  assert.deepEqual(new Set(editions.items.map((row) => row.teamId)), new Set([null, f.team.id]))
  assert.ok(editions.items.every((row) => row.id === doc && row.version === '1'))
  await f.json('PUT', team + '/use', { expectedRevision: 1, use: { mode: 'remove' } })
  assert.deepEqual(
    (await search('合成交接手册', 'knowledge')).items.map((row) => row.teamId),
    [null],
  )
  assert.equal((await f.api('GET', team + '/versions/1')).status, 404)
})

test(
  'Firefox opens real objects, restores search position and rechecks a revoked deep link on desktop and narrow screens',
  { timeout: 130000 },
  async (t) => {
    const f = await setup(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const guest = await browser.newPage({ locale: 'zh-CN' })
    await guest.goto(f.base)
    await guest.keyboard.press('Control+k')
    assert.equal(await guest.getByRole('dialog', { name: '搜索', exact: true }).count(), 0)
    await guest.close()
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
      colorScheme: 'light',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    // A background refresh can retry before the owner presses Retry. Keep the outage active until that click.
    await page.route('**/api/work/search?**', async (route) => {
      const params = new URL(route.request().url()).searchParams
      if (
        params.get('q') === '合成' &&
        !(await page.evaluate(() =>
          globalThis.document.documentElement.hasAttribute('data-test-search-recovered'),
        ))
      ) {
        return route.fulfill({ status: 503, json: { error: 'synthetic_temporary_search_failure' } })
      }
      return route.continue()
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(f.base + '/#home')
    const trigger = page.getByRole('button', { name: '搜索', exact: true }),
      dialog = page.getByRole('dialog', { name: '搜索', exact: true })
    const input = dialog.getByRole('combobox'),
      list = dialog.getByRole('listbox'),
      tabs = dialog.getByRole('tab')
    await trigger.waitFor()
    await page.keyboard.press('Control+k')
    await input.waitFor()
    assert.equal(await input.evaluate((el) => globalThis.document.activeElement === el), true)
    await dialog.evaluate((el) => {
      el.addEventListener(
        'click',
        (event) => {
          if (event.target?.closest?.('button')?.textContent === '重试')
            globalThis.document.documentElement.setAttribute('data-test-search-recovered', '')
        },
        { capture: true },
      )
    })
    await input.fill('合成')
    await dialog.getByRole('alert').waitFor()
    await dialog.getByRole('button', { name: '重试', exact: true }).click()
    const group = dialog.getByRole('option', { name: /合成协作群/ })
    await group.waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await input.fill('合成协作群')
      await group.waitFor()
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await dialog.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-workspace-search.png'),
      })
      await input.fill('合成')
      await group.waitFor()
    }
    await tabs.nth(2).click()
    assert.equal(await tabs.nth(2).getAttribute('aria-selected'), 'true')
    await group.click()
    await page.waitForURL('**/#groups?group=' + f.group.id)
    await page.getByRole('heading', { name: '合成协作群' }).first().waitFor()
    await page.goBack()
    await group.waitFor()
    assert.equal(await input.inputValue(), '合成')
    assert.equal(await tabs.nth(2).getAttribute('aria-selected'), 'true')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await trigger.click()
    await group.waitFor()
    for (let i = 0; i < 9; i++) {
      await page.keyboard.press('Tab')
      assert.ok(await dialog.evaluate((el) => el.contains(globalThis.document.activeElement)))
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await trigger.evaluate((el) => el === globalThis.document.activeElement), true)

    await trigger.click()
    await input.fill('')
    await tabs.last().click()
    const next = dialog.getByRole('button', { name: '下一页' }),
      previous = dialog.getByRole('button', { name: '上一页' })
    await next.waitFor()
    const secondPage = page.waitForResponse((response) => {
      const { pathname, searchParams } = new URL(response.url())
      return (
        pathname === '/api/work/search' &&
        searchParams.get('category') === 'resource' &&
        searchParams.get('q') === '' &&
        searchParams.has('cursor') &&
        response.ok()
      )
    })
    await next.click()
    const selected = (await (await secondPage).json()).items[17]
    assert.equal(selected.kind, 'market')
    const label = selected.title
    const option = list.getByRole('option').filter({ has: page.getByText(label, { exact: true }) })
    await option.waitFor()
    assert.equal(await previous.isEnabled(), true)
    await option.scrollIntoViewIfNeeded()
    await option.hover()
    const top = await list.evaluate((el) => el.scrollTop)
    assert.ok(top > 0)
    await clickAcrossTaskLayouts(page, option)
    await page.waitForURL(/#market\?/)
    const destination = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
    assert.equal(
      destination.get(selected.variant === 'package' ? 'package' : 'publication'),
      selected.id,
    )
    assert.equal(destination.get('version'), selected.version)
    await page.getByRole('heading', { name: label, exact: true }).waitFor()
    const marketURL = page.url()
    await page.reload()
    await page.getByRole('heading', { name: label, exact: true }).waitFor()
    await page.mouse.move(0, 0)
    await page.goBack()
    await option.waitFor()
    assert.equal(await list.getByRole('option').nth(17).locator('strong').textContent(), label)
    assert.equal(await option.getAttribute('aria-selected'), 'true')
    assert.equal(await list.evaluate((el) => el.scrollTop), top)
    assert.equal(await previous.isEnabled(), true)
    await previous.click()
    await next.waitFor()
    assert.ok(await previous.isDisabled())

    await input.fill('合成排班组')
    await tabs.nth(5).click()
    const staff = await f.json(
      'GET',
      '/api/work/search?' + new URLSearchParams({ q: '合成排班组', category: 'role' }),
    )
    const person = staff.items[0]
    await list.getByRole('option').filter({ hasText: person.title }).first().click()
    await page.waitForURL(/#employees\?/)
    assert.ok(page.url().includes(person.id))
    await page.locator('h3[tabindex="-1"]').filter({ hasText: person.title }).waitFor()
    await page.goBack()
    await input.waitFor()
    const root = '/api/teams/' + f.team.id + '/materials/' + f.note.documentId
    await f.json('PUT', root + '/use', {
      expectedRevision: 0,
      use: { mode: 'fixed', version: 1, searchable: true },
    })
    await input.fill('合成交接手册')
    await tabs.nth(7).click()
    const teamEdition = list.getByRole('option').filter({ hasText: '合成排班组' })
    await teamEdition.click()
    const materialURL = page.url()
    await page.getByRole('heading', { name: 'Private body used only by the reader' }).waitFor()
    await f.json('PUT', root + '/use', { expectedRevision: 1, use: { mode: 'remove' } })
    await page.reload()
    await page.locator('[data-library-reader]').getByRole('alert').waitFor()
    assert.equal(
      await page.getByText('Private body used only by the reader', { exact: true }).count(),
      0,
    )
    await page.goBack()
    await list.getByRole('option').filter({ hasText: '合成交接手册' }).waitFor()
    assert.equal(await teamEdition.count(), 0)
    assert.notEqual(materialURL, marketURL)
    const conversation = await f.json('POST', '/conversations', {})
    const message = randomUUID()
    await f.ctx.database.pool.query(
      "INSERT INTO conversation_messages(id,conversation_id,role,body) VALUES($1,$2,'assistant',$3)",
      [message, conversation.id, '终端留言来自已保存的合成回复'],
    )
    await input.fill('终端留言')
    await tabs.first().click()
    await clickAcrossTaskLayouts(page, list.getByRole('option').filter({ hasText: '终端留言' }))
    await page.waitForURL(/#conversations\?/)
    const directorySearch = page.getByRole('textbox', { name: '搜索对话目录' })
    await directorySearch.waitFor()
    assert.equal(await directorySearch.inputValue(), '终端留言')
    const directory = page.locator('[data-teloa-pane=directory]')
    await directory.locator('[data-session-id="' + conversation.id + '"]').click()
    await page.waitForURL((url) => url.hash.includes(conversation.id) && url.hash.includes(message))
    await page.goBack()
    await directorySearch.waitFor()
    await page.goBack()
    await input.waitFor()
    await page.setViewportSize({ width: 390, height: 800 })
    await input.fill('合成协作群')
    await tabs.nth(2).click()
    await group.waitFor()
    assert.ok(
      await dialog.evaluate(
        (el) =>
          el.getBoundingClientRect().width <= globalThis.innerWidth &&
          globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    )
    if (process.env.TELOA_UI_EVIDENCE)
      await dialog.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-workspace-search-mobile.png'),
      })
    await input.press('Enter')
    await page.waitForURL('**/#groups?group=' + f.group.id)
    assert.deepEqual(errors, [])
  },
)
