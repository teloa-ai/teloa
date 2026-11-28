import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'the team group table follows actual participants, opens the selected group, and leaves history with its original readers',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const first = await recordTeam(f.json, '编辑组')
    const second = await recordTeam(f.json, '校对组')
    const editor = first.employees[0].id
    const reviewer = second.employees[0].id
    const create = (employeeIds, purpose) =>
      f.json('POST', '/api/groups', {
        requestId: randomUUID(),
        name: '稿件复核',
        purpose,
        employeeIds,
      })
    const shared = await create([editor], '书稿校对')
    const separate = await create([reviewer], '目录核对')
    const group = '/api/groups/' + shared.id
    const messages = group + '/messages'
    const teamPath = (team) => '/api/groups?team=' + team.id
    const change = async (employeeId, active) =>
      f.json('POST', group + '/changes', {
        requestId: randomUUID(),
        expectedRevision: (await f.json('GET', group)).revision,
        change: { kind: 'member', employeeId, active },
      })
    assert.equal((await f.api('GET', teamPath(first), undefined, '')).status, 401)
    assert.equal((await f.api('GET', teamPath(first) + '&asEmployee=' + editor)).status, 403)
    assert.equal((await f.api('GET', '/api/groups?team=' + randomUUID())).status, 404)
    await f.json('POST', messages, { requestId: randomUUID(), body: '编辑组先讨论的一段文字' })
    await change(reviewer, true)
    const history = await f.json('GET', messages + '?asEmployee=' + reviewer)
    assert.equal(history.messages.length, 0)
    await f.json('POST', messages, { requestId: randomUUID(), body: '请查阅最新校样' })
    const last = (await f.json('GET', messages + '?asEmployee=' + reviewer)).messages
    assert.deepEqual(
      last.map((m) => m.body),
      ['请查阅最新校样'],
    )
    const firstRead = await f.json('GET', teamPath(first))
    const secondRead = await f.json('GET', teamPath(second))
    assert.equal(firstRead.teamId, first.id)
    assert.deepEqual(
      firstRead.groups.map((g) => g.id),
      [shared.id],
    )
    assert.equal(firstRead.groups[0].lastMessageAt, last[0].createdAt)
    assert.equal(firstRead.groups[0].memberCount, (await f.json('GET', group)).members.length + 1)
    assert.deepEqual(new Set(secondRead.groups.map((g) => g.id)), new Set([shared.id, separate.id]))
    assert.equal(secondRead.groups.find((g) => g.id === separate.id).lastMessageAt, null)

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 860 },
      reducedMotion: 'reduce',
    })
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const business = (team) => f.base + '/#business?team=' + team.id
    await page.goto(business(first), { waitUntil: 'domcontentloaded' })
    const tab = page
      .locator('[data-business-workspace] nav')
      .getByRole('button', { name: '协作群', exact: true })
    const panel = page.locator('[data-team-groups]')
    await tab.press('Enter')
    const row = panel.locator('[data-team-group="' + shared.id + '"]')
    await row.waitFor()
    assert.equal(await panel.locator('[data-team-group]').count(), 1)
    assert.match(await row.innerText(), /3 人/)
    assert.equal(await row.locator('time').getAttribute('datetime'), last[0].createdAt)
    await row.press('Enter')
    await page.waitForURL((url) => url.hash.includes('group=' + shared.id))
    await page.getByText('请查阅最新校样', { exact: true }).waitFor()
    await page.goBack()
    await row.waitFor()

    const scopedUrl = f.base + teamPath(second)
    await page.route(scopedUrl, (route) => route.fulfill({ json: firstRead }))
    await page.goto(business(second) + '&section=groups', { waitUntil: 'domcontentloaded' })
    await panel.getByRole('alert').waitFor()
    assert.equal(await panel.locator('[data-team-group]').count(), 0)
    await page.unroute(scopedUrl)
    await panel.getByRole('button', { name: '重试', exact: true }).press('Enter')
    const separateRow = panel.locator('[data-team-group="' + separate.id + '"]')
    await separateRow.waitFor()
    assert.equal(await separateRow.locator('time').count(), 0)
    assert.equal(await panel.locator('[data-team-group]').count(), 2)
    for (const [view, width] of [
      ['desktop', 1366],
      ['narrow', 390],
    ]) {
      await page.setViewportSize({ width, height: 860 })
      await page.waitForFunction((w) => globalThis.innerWidth === w, width)
      const bounds = await separateRow.boundingBox()
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1)
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await panel.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-team-groups-' + view + '.png'),
        })
      }
    }
    await change(reviewer, false)
    await row.waitFor({ state: 'detached' })
    await separateRow.waitFor()
    assert.equal((await f.api('GET', messages + '?asEmployee=' + reviewer)).status, 404)
    assert.equal((await f.json('GET', teamPath(first))).groups[0].memberCount, 2)

    const before = (await f.json('GET', '/api/groups')).groups.length
    await panel.getByRole('button', { name: '发起协作群' }).press('Enter')
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal((await f.json('GET', '/api/groups')).groups.length, before)
    await panel.getByRole('button', { name: '发起协作群' }).click()
    await dialog.getByRole('textbox').first().fill('仅供校对组核对')
    await dialog.locator('button[type=submit]').click()
    await dialog
      .locator('label')
      .filter({ hasText: second.name })
      .filter({ hasText: second.employees[0].name })
      .getByRole('checkbox')
      .check()
    const receipt = page.waitForResponse(
      (res) => res.url() === f.base + '/api/groups' && res.request().method() === 'POST',
    )
    await dialog.locator('button[type=submit]').press('Enter')
    const response = await receipt
    assert.equal(response.ok(), true)
    const created = await response.json()
    await page.waitForURL((url) => url.hash.includes('group=' + created.id))
    assert.deepEqual(
      (await f.json('GET', '/api/groups/' + created.id)).members.map((m) => m.id),
      [reviewer],
    )
    assert.ok((await f.json('GET', teamPath(second))).groups.some((g) => g.id === created.id))
    assert.ok(!(await f.json('GET', teamPath(first))).groups.some((g) => g.id === created.id))
    await page.goto(f.base + '/#employees?team=' + second.id, { waitUntil: 'domcontentloaded' })
    const fromRoster = page.getByRole('link', { name: '协作群', exact: true })
    assert.equal(
      await fromRoster.getAttribute('href'),
      '#business?team=' + second.id + '&section=groups',
    )
    await fromRoster.press('Enter')
    await panel.locator('[data-team-group="' + created.id + '"]').waitFor()
  },
)
