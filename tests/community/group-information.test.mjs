import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test('group information checks revisions, preserves omitted fields and reaches only current members', async (t) => {
  const { json, api, ctx } = await protocolFixture(t, { pairAssistant: false })
  const member = (await recordTeam(json, '甲组')).employees[0].id
  const outsider = (await recordTeam(json, '乙组')).employees[0].id
  const create = { requestId: randomUUID(), name: '交接', employeeIds: [member] }
  const group = await json('POST', '/api/groups', create)
  const root = '/api/groups/' + group.id
  const read = () => json('GET', root)
  const save = (expectedRevision, fields) => ({
    requestId: randomUUID(),
    expectedRevision,
    change: {
      kind: 'settings',
      name: '交接',
      historyVisible: false,
      employeeIds: [member],
      coordinatorId: null,
      ...fields,
    },
  })
  assert.equal((await read()).purpose, '')
  assert.equal((await read()).announcement, '')
  const settings = save(0, { purpose: '跨班核对', announcement: '周五带回记录' })
  const receipt = await json('POST', root + '/changes', settings)
  assert.equal(receipt.revision, 1)
  assert.deepEqual(await json('POST', root + '/changes', settings), receipt)
  assert.equal(
    (
      await api('POST', root + '/changes', {
        ...settings,
        change: { ...settings.change, announcement: '同号改参' },
      })
    ).status,
    409,
  )
  assert.equal(
    (await api('POST', root + '/changes', save(0, { announcement: '旧稿' }))).status,
    409,
  )
  const previousShape = save(1, {})
  assert.equal((await json('POST', root + '/changes', previousShape)).revision, 2)
  assert.deepEqual(await json('POST', '/api/groups', create), group)
  assert.equal((await api('POST', '/api/groups', { ...create, purpose: '改了原请求' })).status, 409)
  assert.equal((await read()).purpose, settings.change.purpose)
  const history = root + '/messages?asEmployee='
  assert.equal((await json('GET', history + member)).announcement, settings.change.announcement)
  assert.equal((await api('GET', history + outsider)).status, 404)
  assert.equal((await api('GET', history + member, undefined, '')).status, 401)
  for (const path of ['/api/groups', root]) {
    assert.equal((await api('GET', path + '?asEmployee=' + outsider)).status, 403)
  }
  assert.equal(
    (await api('POST', root + '/changes?asEmployee=' + member, save(2, { purpose: '员工改动' })))
      .status,
    403,
  )
  for (const invalid of [
    { purpose: 'a'.repeat(241) },
    { announcement: 'a'.repeat(4001) },
    { announcement: 'a\0' },
  ]) {
    assert.equal((await api('POST', root + '/changes', save(2, invalid))).status, 422)
  }
  const remove = save(2, { employeeIds: [] })
  await json('POST', root + '/changes', remove)
  assert.deepEqual(await json('POST', root + '/changes', previousShape), { revision: 2 })
  assert.equal((await api('GET', history + member)).status, 404)
  assert.equal((await read()).announcement, settings.change.announcement)
  await json('POST', root + '/changes', save(3, { purpose: '', announcement: '' }))
  assert.equal((await read()).purpose, '')
  assert.equal((await json('GET', history + member)).announcement, '')
  assert.deepEqual((await json('GET', root + '/messages')).messages, [])
  assert.equal((await ctx.database.pool.query('SELECT 1 FROM work_tasks')).rowCount, 0)
})

test(
  'Firefox edits the group description and announcement and finds the same group by ID or announcement',
  { timeout: 90000 },
  async (t) => {
    const { json, ctx, base, closePeers } = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '周转组')
    const member = team.employees[0].id
    await json('POST', '/api/groups', {
      requestId: randomUUID(),
      name: '其他群',
      employeeIds: [member],
    })
    const browser = await firefox.launch()
    closePeers(() => browser.close())
    const desktop = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    const phone = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
    })
    for (const device of [desktop, phone]) {
      assert.ok(
        (
          await device.request.post(base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
    }
    const page = await desktop.newPage()
    await page.goto(base + '/#groups')
    const directory = page.locator('[data-conversation-directory]')
    await directory.getByRole('button', { name: '添加对话', exact: true }).click()
    await directory.getByRole('button', { name: '创建协作群' }).click()
    const form = page.getByRole('dialog')
    await form.getByLabel('群名称').fill('交班群')
    await form.getByLabel('群说明').fill('每班交接')
    assert.equal(await form.getByLabel('群公告').count(), 0)
    await form.getByRole('button', { name: '下一步' }).click()
    await form.getByRole('checkbox', { name: /周转组/ }).check()
    await form.getByRole('button', { name: '创建协作群' }).click()
    await page.getByRole('heading', { name: '交班群' }).waitFor()
    const id = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('group')
    assert.ok(id)
    const title = page.getByRole('heading', { name: '交班群' }).getByRole('button')
    await title.click()
    assert.equal(await form.getByLabel('群说明').inputValue(), '每班交接')
    await form.getByLabel('群公告').fill('窗口 DELTA，先核对清单')
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [size, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        const first = await form.getByLabel('群名称').locator('..').boundingBox()
        const last = await form.getByLabel('群公告').locator('..').boundingBox()
        await page.screenshot({
          clip: { ...first, height: last.y + last.height - first.y },
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-group-information-' + size + '.png',
          ),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    await form.getByRole('button', { name: '保存群设置' }).click()
    await form.waitFor({ state: 'hidden' })
    const search = directory.getByRole('textbox', { name: '搜索协作群' })
    for (const query of [' delta ', id.toUpperCase(), '交班']) {
      await search.fill(query)
      await directory.getByRole('button', { name: '交班群', exact: true }).waitFor()
      assert.equal(await directory.getByRole('button', { name: '其他群', exact: true }).count(), 0)
    }
    await search.fill('无此公告')
    await directory.getByText(/没有匹配的协作群/).waitFor()
    const other = await phone.newPage()
    await other.goto(page.url())
    const notice = other
      .locator('details')
      .filter({ has: other.locator('summary strong', { hasText: '群公告' }) })
    const summary = notice.locator('summary')
    await summary.waitFor()
    const isMemberHistory = (url) =>
      url.pathname === '/api/groups/' + id + '/messages' &&
      url.searchParams.get('asEmployee') === member
    const release = Promise.withResolvers()
    await other.route(isMemberHistory, async (route) => {
      await release.promise
      await route.continue()
    })
    try {
      await Promise.all([
        other.waitForRequest((request) => isMemberHistory(new URL(request.url()))),
        other.getByRole('combobox', { name: '查看范围' }).selectOption(member),
      ])
      await summary.waitFor({ state: 'detached' })
      const response = other.waitForResponse(
        (reply) => isMemberHistory(new URL(reply.url())) && reply.ok(),
      )
      release.resolve()
      assert.equal((await (await response).json()).announcement, '窗口 DELTA，先核对清单')
    } finally {
      release.resolve()
      await other.unroute(isMemberHistory)
    }
    await summary.press('Enter')
    await notice.locator('p').filter({ hasText: '窗口 DELTA，先核对清单' }).waitFor()
    await title.click()
    await form.getByLabel('群说明').fill('')
    await form.getByLabel('群公告').fill('')
    await form.getByRole('button', { name: '保存群设置' }).click()
    await form.waitFor({ state: 'hidden' })
    await other
      .getByText('窗口 DELTA，先核对清单', { exact: true })
      .first()
      .waitFor({ state: 'detached' })
    const saved = await json('GET', '/api/groups/' + id)
    assert.deepEqual([saved.purpose, saved.announcement], ['', ''])
    assert.deepEqual((await json('GET', '/api/groups/' + id + '/messages')).messages, [])
  },
)
