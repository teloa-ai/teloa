import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { inventoryPackage, recordTeam } from './business-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'

async function scrollMarketCards(page, width) {
  const team = page.locator('[data-catalog-row="security-operations"]')
  const results = page.getByRole('list').filter({ has: team })
  await team.waitFor()
  const layout = await results.evaluate((list) => ({
    columns: globalThis.getComputedStyle(list).gridTemplateColumns.split(' ').length,
    overflow: list.scrollWidth - list.clientWidth,
    entries: list.querySelectorAll('[data-market-target]').length,
  }))
  assert.equal(layout.overflow, 0)
  assert.ok(width === 390 ? layout.columns === 1 : layout.columns > 1)
  assert.equal(layout.entries, await page.getByRole('main').locator('[data-market-target]').count())

  const first = results.getByRole('listitem').first()
  const last = results.getByRole('listitem').last()
  const bounds = await first.boundingBox()
  const height = page.viewportSize().height
  assert.ok(bounds && bounds.y < height - 20, 'the first card starts in the viewport')
  await page.mouse.move(bounds.x + 24, bounds.y + 20)
  await page.mouse.wheel(0, 480)
  const firstElement = await first.elementHandle()
  await page.waitForFunction(
    ({ el, top }) => el.getBoundingClientRect().top < top - 50,
    { el: firstElement, top: bounds.y },
    { timeout: 4000 },
  )
  await firstElement.dispose()

  // Firefox limits an individual wheel event to roughly one viewport.
  const pages = Math.ceil((await results.boundingBox()).height / height)
  for (let i = 0; i < pages * 2; i++) {
    await page.mouse.wheel(0, height)
    if (
      await last.evaluate((el) => el.getBoundingClientRect().bottom <= globalThis.innerHeight + 1)
    )
      break
  }
  const lastElement = await last.elementHandle()
  await page.waitForFunction(
    (el) => el.getBoundingClientRect().bottom <= globalThis.innerHeight + 1,
    lastElement,
    { timeout: 4000 },
  )
  await lastElement.dispose()
  assert.equal(await page.evaluate(() => globalThis.document.scrollingElement.scrollTop), 0)
}

async function inspectPackageResources(page, pack, width) {
  const pane = page.getByRole('tabpanel', { name: '包含资源' })
  const list = pane.getByRole('listbox')
  const options = list.getByRole('option')
  const preview = pane.getByRole('region', { name: '行业资源预览' })
  await options.first().waitFor()
  const listBounds = await list.boundingBox(),
    previewBounds = await preview.boundingBox()
  if (width === 390) assert.ok(previewBounds.y >= listBounds.y + listBounds.height - 1)
  else assert.ok(previewBounds.x >= listBounds.x + listBounds.width - 1)
  assert.equal(await pane.evaluate((el) => el.scrollWidth - el.clientWidth), 0)
  assert.equal(((await options.first().innerText()).match(/\d+\.\d+\.\d+/g) ?? []).length, 1)
  await options.first().press('End')
  await preview.getByRole('heading', { name: pack.resources.at(-1).title, exact: true }).waitFor()
  assert.ok(await options.last().evaluate((el) => globalThis.document.activeElement === el))
  await options.last().press('Home')
  assert.ok(await options.first().evaluate((el) => globalThis.document.activeElement === el))
  await options.first().press('Tab')
  assert.ok(await preview.evaluate((el) => globalThis.document.activeElement === el))

  const categories = pane.getByRole('combobox', { name: '行业资源分类' })
  await categories.selectOption('skill')
  const skill = pack.resources.find((r) => r.kind === 'skill')
  await preview.getByRole('heading', { name: skill.title, exact: true }).waitFor()
  assert.equal(await options.count(), pack.resources.filter((row) => row.kind === 'skill').length)
  for (const dependency of skill.dependencies)
    await preview.getByText(dependency.resource.key, { exact: false }).waitFor()

  const search = pane.getByRole('searchbox', { name: '搜索行业资源' })
  await search.fill('___missing___')
  await pane.getByText('没有匹配的资源。').waitFor()
  assert.equal(await preview.count(), 0)
  await pane.getByRole('button', { name: '清除', exact: true }).click()
  assert.equal(await search.inputValue(), '')
  assert.ok(await search.evaluate((el) => globalThis.document.activeElement === el))
  await categories.selectOption('all')
  await search.fill(skill.title)
  assert.ok((await options.count()) > 0)
  await search.fill('')
  assert.equal(await options.count(), pack.resources.length)
}

async function inspectPackagePreparation(page, pack, team, width) {
  await page.getByRole('tab', { name: '准备团队' }).press('Enter')
  const form = page.getByRole('tabpanel', { name: '准备团队' })
  const target = form.getByRole('combobox', { name: '添加到' })
  const name = form.getByRole('textbox', { name: '团队名称' })
  const create = form.getByRole('button', { name: '确认创建团队' })
  const a = await target.boundingBox(),
    b = await name.boundingBox()
  const min = width === 390 ? 44 : 38
  assert.ok(a.height >= min && b.height >= min)
  if (width === 390) assert.ok(b.y >= a.y + a.height)
  else assert.ok(b.x >= a.x + a.width && Math.abs(a.y - b.y) < 2)
  assert.ok(await create.isEnabled())
  await name.fill('   ')
  assert.ok(await create.isDisabled())
  await name.fill(pack.title)
  await target.selectOption(team.id)
  const confirm = form.getByRole('button', { name: '确认添加资源' })
  assert.ok(await confirm.isDisabled())
  const employee = pack.resources.find((r) => r.kind === 'employee-template')
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/team-preparations/preview') &&
        r.request().postDataJSON()?.target.teamId === team.id,
    ),
    form.getByRole('checkbox', { name: employee.title, exact: true }).check(),
  ])
  const scoped = await response.json()
  assert.ok(scoped.resources.length > 1)
  await form.getByText(scoped.resources.length + ' 项资源（含依赖）', { exact: true }).waitFor()
  assert.ok(await confirm.isEnabled())
  await target.selectOption('')
  assert.equal(await name.inputValue(), pack.title)
  await page.getByRole('tab', { name: '包含资源' }).click()
}

test(
  'market rows reopen the same edition and return the keyboard to its filtered directory',
  { timeout: 160000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const { teams, market } = await f.json('GET', '/api/catalog/teams')
    const pack = teams.find((e) => e.key === 'security-operations')
    const item = pack.resources.find((r) => r.kind === 'task-template')
    const foreign = market.entries.filter((e) => e.compatibility === 'browse-only').at(-1)
    const before = (await f.json('GET', '/api/teams')).teams.length
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    t.after(() => browser.close())
    for (const width of [1366, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        locale: 'zh-CN',
        hasTouch: width === 390,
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
      const parameters = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1])
      const focused = async (row) => {
        await row.waitFor()
        const handle = await row.elementHandle()
        await page.waitForFunction((el) => el === globalThis.document.activeElement, handle)
        await handle.dispose()
      }
      const teamDirectory = f.base + '/api/teams'
      await page.route(teamDirectory, (route) =>
        route.fulfill({ status: 503, json: { error: 'team_directory_temporarily_unavailable' } }),
      )
      const [catalog, unavailable] = await Promise.all([
        page.waitForResponse(f.base + '/api/catalog/teams', { timeout: 45000 }),
        page.waitForResponse(teamDirectory, { timeout: 45000 }),
        openWorkbenchPage(page, f.base + '/#market', 'signed-in'),
      ])
      assert.ok((await catalog.json()).teams.some((row) => row.key === pack.key))
      assert.equal(unavailable.status(), 503)
      // A fresh profile must load the signed-in market before it can issue either request.
      // Apply the interaction deadline once both initial responses have arrived.
      page.setDefaultTimeout(8500)
      const search = page.getByRole('searchbox')
      const team = page.locator('[data-catalog-row="security-operations"]')
      await team.waitFor()
      const info = page.getByRole('button', { name: '查看目录版本' })
      const version = page.getByText('目录版本 ' + market.catalogVersion, { exact: true })
      assert.equal(await version.isVisible(), false)
      if (width === 390) await info.tap()
      else await info.press('Enter')
      await page.getByRole('tooltip').filter({ hasText: market.catalogVersion }).waitFor()
      await page.keyboard.press('Escape')
      await version.waitFor({ state: 'hidden' })
      await search.fill(pack.title)
      const previewUrl = f.base + '/api/team-preparations/preview'
      const initialPreview = (request) =>
        request.url() === previewUrl &&
        request.method() === 'POST' &&
        request.postDataJSON()?.target.mode === 'new-team'
      const [opening] = await Promise.all([
        page.waitForResponse((reply) => initialPreview(reply.request()), { timeout: 30000 }),
        team.press('Enter'),
      ])
      assert.equal(opening.status(), 200)
      const opened = await opening.json()
      assert.deepEqual(
        [opened.source, opened.key, opened.version, opened.digest],
        [pack.source, pack.key, pack.version, pack.digest],
      )
      await page.getByRole('tab', { name: '包含资源' }).waitFor()
      await inspectPackageResources(page, opened, width)
      const checksum = page
        .locator('details')
        .filter({ has: page.getByText('校验信息', { exact: true }) })
      assert.ok(!(await page.getByRole('main').innerText()).includes(pack.digest))
      await checksum.locator('summary').press('Enter')
      await checksum.getByText('SHA-256 · ' + pack.digest, { exact: true }).waitFor()
      await checksum.locator('summary').press('Enter')
      assert.equal(parameters().get('package'), pack.key)
      assert.equal(parameters().get('version'), pack.version)
      assert.equal(parameters().get('source'), pack.source)
      const directoryIssue = page
        .getByRole('alert')
        .filter({ hasText: 'team_directory_temporarily_unavailable' })
      await page.unroute(teamDirectory)
      const [restored] = await Promise.all([
        page.waitForResponse(teamDirectory),
        directoryIssue.getByRole('button', { name: '重试', exact: true }).press('Enter'),
      ])
      const restoredTeams = (await restored.json()).teams
      assert.equal(restoredTeams.length, before)
      await directoryIssue.waitFor({ state: 'hidden' })
      await inspectPackagePreparation(
        page,
        opened,
        restoredTeams.find((row) => !row.isExample),
        width,
      )
      assert.equal(parameters().get('package'), pack.key)
      const [reopened] = await Promise.all([
        page.waitForResponse((reply) => initialPreview(reply.request()), { timeout: 30000 }),
        page.reload({ waitUntil: 'domcontentloaded' }),
      ])
      assert.equal(reopened.status(), 200)
      const edition = await reopened.json()
      assert.deepEqual(
        [edition.source, edition.key, edition.version],
        [pack.source, pack.key, pack.version],
      )
      await page.getByRole('tab', { name: '包含资源' }).waitFor()
      await page.getByRole('button', { name: '返回市场', exact: true }).click()
      await focused(team)
      assert.equal(await search.inputValue(), pack.title)

      const resource = page
        .getByRole('button')
        .filter({ has: page.getByText(item.title, { exact: true }) })
      await page.goto(f.base + '/#market?type=all')
      await search.fill('任务模板')
      await resource.waitFor()
      await page.goto(f.base + '/#market?type=work-template')
      await search.fill(pack.title)
      await resource.press('Enter')
      await page.getByRole('tab', { name: '包含资源' }).waitFor()
      await page
        .getByRole('region', { name: '行业资源预览' })
        .getByRole('heading', { name: item.title, exact: true })
        .waitFor()
      assert.equal(parameters().get('package'), pack.key)
      assert.equal(parameters().get('version'), pack.version)
      assert.equal(parameters().get('source'), pack.source)
      assert.equal(
        parameters().get('resource'),
        [item.source, item.kind, item.key].join('/') + '@' + item.version,
      )
      const detail = page.url()
      await page.route(previewUrl, (route) =>
        initialPreview(route.request())
          ? route.fulfill({
              status: 503,
              json: { error: 'catalog_preview_temporarily_unavailable' },
            })
          : route.continue(),
      )
      const [failedPreview] = await Promise.all([
        page.waitForResponse((reply) => initialPreview(reply.request())),
        page.reload({ waitUntil: 'domcontentloaded' }),
      ])
      assert.equal(failedPreview.status(), 503)
      const issue = page
        .getByRole('alert')
        .filter({ hasText: 'catalog_preview_temporarily_unavailable' })
      await page.unroute(previewUrl)
      const [retriedPreview] = await Promise.all([
        page.waitForResponse((reply) => initialPreview(reply.request())),
        issue.getByRole('button', { name: '重试', exact: true }).press('Enter'),
      ])
      assert.equal(retriedPreview.status(), 200)
      assert.deepEqual(
        retriedPreview.request().postDataJSON(),
        failedPreview.request().postDataJSON(),
      )
      assert.equal(page.url(), detail)
      await page.getByRole('tab', { name: '包含资源' }).waitFor()
      await page.goBack()
      await focused(resource)
      assert.equal(parameters().get('type'), 'work-template')
      assert.equal(await search.inputValue(), pack.title)
      const changed = new URL(detail)
      const missing = new URLSearchParams(changed.hash.split('?')[1])
      missing.set('resource', 'missing-resource@' + item.version)
      changed.hash = 'market?' + missing
      await page.goto(changed.href)
      await page.getByRole('alert').filter({ hasText: '该版本已不在当前目录中' }).waitFor()
      assert.equal(await page.getByRole('tab', { name: '准备团队' }).count(), 0)

      await page.goto(f.base + '/#market?type=all')
      if (width === 390) {
        const industry = page.getByRole('combobox', { name: '行业筛选', exact: true })
        await industry.selectOption({ index: 1 })
        assert.equal(parameters().get('industry'), await industry.inputValue())
        await industry.selectOption('')
        assert.equal(parameters().has('industry'), false)
      }
      await scrollMarketCards(page, width)
      const publication = page
        .locator('[data-teloa-catalog-entry="' + foreign.id + '"] button')
        .filter({ hasText: foreign.version })
      await publication.scrollIntoViewIfNeeded()
      await publication.focus()
      const top = () => publication.evaluate((el) => el.getBoundingClientRect().top)
      const previousTop = await top()
      await publication.press('Enter')
      const back = page.getByRole('button', { name: '返回市场', exact: true })
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      await page.waitForFunction(() => globalThis.document.activeElement?.closest('dialog')?.open)
      assert.equal(parameters().get('publication'), foreign.id)
      assert.equal(parameters().get('version'), foreign.version)
      assert.equal(await page.getByRole('button', { name: '添加', exact: true }).isDisabled(), true)
      await back.press('Enter')
      await focused(publication)
      const restoredTop = await top()
      assert.ok(
        Math.abs(restoredTop - previousTop) < 4,
        'row at ' +
          previousTop +
          ' before opening, ' +
          restoredTop +
          ' after returning on ' +
          width,
      )
      await page.goto(f.base + '/#market')
      const sample = page.locator('[data-catalog-row="teloa.grok-sales-team"]')
      await sample.press('Enter')
      const product = page.getByRole('dialog', { name: '销售协作团队' })
      const packageRows = product.locator('[data-market-contents]')
      await packageRows.getByText('Outbound (lead)', { exact: true }).waitFor()
      assert.equal(await packageRows.locator('[data-market-composition=staff] strong').count(), 3)
      assert.equal(await packageRows.locator('[data-market-composition=skill] li').count(), 7)
      await packageRows
        .locator('[data-market-composition=skill]')
        .getByText('外联研究员工工作准则', { exact: true })
        .waitFor()
      assert.equal(
        await product.getByRole('button', { name: '添加', exact: true }).isDisabled(),
        true,
      )
      const suffix = (width === 390 ? 'narrow' : 'desktop') + '.png'
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await page.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-market-detail-' + suffix),
          animations: 'disabled',
        })
      }
      await page.keyboard.press('Escape')
      await focused(sample)
      if (process.env.TELOA_UI_EVIDENCE) {
        await page.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-market-return-' + suffix),
          animations: 'disabled',
        })
      }
      const personal = await f.json('POST', '/conversations/assistant', {})
      const [history] = await Promise.all([
        page.waitForResponse(
          (reply) =>
            new URL(reply.url()).pathname === '/conversations/' + personal.id + '/messages',
          { timeout: 30000 },
        ),
        page.goto(f.base + '/#conversation=' + personal.id, { waitUntil: 'domcontentloaded' }),
      ])
      assert.equal(history.status(), 200)
      assert.deepEqual((await history.json()).messages, [])
      const composer = page.locator('[data-composer-input]')
      await composer.fill('尚未发送的私人问题')
      await page.goto(f.base + '/#market')
      await sample.press('Enter')
      const ask = product.getByRole('button', { name: '先问问它适不适合我' })
      await ask.click()
      const conflict = product.getByRole('status').filter({ hasText: /草稿/ })
      await conflict.getByRole('button', { name: '取消' }).click()
      assert.equal(
        (await f.json('GET', '/conversations/' + personal.id + '/messages')).messages.length,
        0,
      )
      await ask.click()
      await conflict.getByRole('button', { name: /追加/ }).click()
      await page.waitForURL((url) => url.hash === '#conversation=' + personal.id)
      await page.waitForFunction(() =>
        globalThis.document
          .querySelector('[data-composer-input]')
          ?.textContent.includes('teloa.grok-sales-team@1.0.1'),
      )
      assert.match(await composer.innerText(), /^尚未发送的私人问题/)
      assert.match(await composer.innerText(), /3 位员工|3 位同事/)
      assert.equal(
        (await f.json('GET', '/conversations/' + personal.id + '/messages')).messages.length,
        0,
      )
      await context.close()
    }
    assert.equal((await f.json('GET', '/api/teams')).teams.length, before)
  },
)

test('a filtered application directory follows team renames and opens the remaining adoption', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const source = inventoryPackage()
  const first = await recordTeam(f.json, '本期盘点甲', source)
  const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
  t.after(() => browser.close())
  const context = await browser.newContext({ locale: 'zh-CN' })
  assert.ok(
    (
      await context.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  const page = await context.newPage()
  const filter = new URLSearchParams({ type: 'apps', applicationView: 'installed', q: '本期盘点' })
  const directory = f.base + '/#market?' + filter
  await openWorkbenchPage(page, directory, 'signed-in')
  const panel = page.getByRole('region', { name: '应用模块' })
  const old = panel.getByRole('link', { name: /设备读取器.*本期盘点甲/ })
  const remaining = panel.getByRole('link', { name: /设备读取器.*本期盘点乙/ })
  await old.waitFor()
  assert.equal(await remaining.count(), 0)
  const second = await recordTeam(f.json, '本期盘点乙', source)
  const expected = second.resources.find((r) => r.resource.kind === 'application').id
  await remaining.waitFor({ timeout: 15000 })
  const change = '/api/teams/' + first.id + '/name'
  await f.json('PUT', change, { name: '上期盘点甲', expectedRevision: 0, requestId: randomUUID() })
  await old.waitFor({ state: 'detached', timeout: 15000 })
  assert.equal(await panel.getByRole('textbox').inputValue(), '本期盘点')
  await remaining.press('Enter')
  await page.waitForURL((url) => {
    const [route, search] = url.hash.split('?')
    const selected = new URLSearchParams(search)
    return (
      route === '#employees' &&
      selected.get('team') === second.id &&
      selected.get('resource') === expected
    )
  })
  await page.goBack()
  await remaining.waitFor()
  assert.equal(page.url(), directory)
  assert.equal(await old.count(), 0)
})
