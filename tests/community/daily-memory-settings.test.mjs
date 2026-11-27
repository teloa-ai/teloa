import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

const path = '/api/memory-extractions/daily'
const edit = (expectedRevision, ids, enabled = true) => ({
  requestId: randomUUID(),
  expectedRevision,
  enabled,
  localTime: '08:15',
  timezone: 'America/New_York',
  conversationIds: ids,
})
async function chat(f, title) {
  const { id } = await f.json('POST', '/conversations', { requestId: randomUUID() })
  await f.json('POST', '/api/work/conversations/' + id + '/presentation', {
    requestId: randomUUID(),
    expectedRevision: 0,
    change: { kind: 'rename', title },
  })
  return id
}

test(
  'daily private memory consent is explicit, owner-only, revisioned and limited to the chosen personal conversations',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const read = () => f.json('GET', path)
    assert.deepEqual(await read(), {
      revision: 0,
      enabled: false,
      localTime: '23:30',
      timezone: 'UTC',
      conversations: [],
    })
    const a = await chat(f, '每日核对的私人会话'),
      b = await chat(f, '另外的私人会话')
    const employee = await f.open(await f.staff('不在私人范围'))
    const side = randomUUID()
    await f.ctx.database.pool.query(
      'INSERT INTO conversations(id,workspace_id,owner_id,is_side) SELECT $1,workspace_id,owner_id,true FROM conversations WHERE id=$2',
      [side, a],
    )
    const candidates = await f.json('GET', path + '/conversations')
    assert.ok(candidates.items.some((item) => item.id === a))
    assert.ok(!candidates.items.some((item) => [employee.id, side].includes(item.id)))
    assert.deepEqual(
      (await f.json('GET', path + '/conversations?q=' + encodeURIComponent('另外'))).items.map(
        (r) => r.id,
      ),
      [b],
    )
    for (const id of [side, employee.id, randomUUID()])
      assert.equal((await f.api('PUT', path, edit(0, [a, id]))).status, 404)
    assert.equal((await f.api('PUT', path, edit(0, [a, a]))).status, 422)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal(
      (await f.api('PUT', path + '?asEmployee=' + randomUUID(), edit(0, [a]))).status,
      403,
    )
    assert.equal(
      (await f.api('GET', path + '/conversations?asEmployee=' + randomUUID())).status,
      403,
    )
    assert.equal((await f.api('PUT', path, { ...edit(0, [a]), timezone: 'Fake/Zone' })).status, 422)
    assert.equal((await read()).revision, 0)
    const first = edit(0, [a, b])
    const results = await Promise.all([
      f.json('PUT', path, first),
      f.json('PUT', path, { ...first, conversationIds: [b, a] }),
    ])
    assert.deepEqual(results, [{ revision: 1 }, { revision: 1 }])
    assert.equal((await f.api('PUT', path, { ...first, conversationIds: [] })).status, 409)
    assert.equal((await f.api('PUT', path, edit(0, []))).status, 409)
    assert.deepEqual((await read()).conversations.map((row) => row.id).sort(), [a, b].sort())
    const grant = async () =>
      (
        await f.ctx.database.pool.query(
          'SELECT grant_id FROM daily_memory_choices WHERE conversation_id=$1',
          [a],
        )
      ).rows[0].grant_id
    const original = await grant()
    await f.json('PUT', path, { ...edit(1, [a]), localTime: '08:45' })
    assert.equal(await grant(), original)
    assert.equal((await read()).conversations[0].title, '每日核对的私人会话')
    await f.json('PUT', path, edit(2, [a], false))
    assert.equal((await read()).enabled, false)
    await f.json('PUT', path, edit(3, [a]))
    assert.notEqual(await grant(), original)
    assert.deepEqual(await f.json('GET', path + '/changes/' + first.requestId), { revision: 1 })
    await f.json('PUT', path, edit(4, []))
    assert.deepEqual((await read()).conversations, [])
    const { rows } = await f.ctx.database.pool.query(
      "SELECT count(*)::int AS n FROM auxiliary_jobs WHERE purpose='memory'",
    )
    assert.equal(rows[0].n, 0)
  },
)

test(
  'Firefox retains confirmed daily memory consent while refreshing and restores the latest selection on another device',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const id = await chat(f, '两台设备可见的选择')
    const origin = f.base.replace('127.0.0.1', 'teloa-workbench.test')
    const browser = await firefox.launch({
      firefoxUserPrefs: {
        'network.dns.localDomains': 'teloa-workbench.test',
        'network.proxy.type': 0,
      },
    })
    t.after(() => browser.close())
    async function open(width) {
      const page = await browser.newPage({ locale: 'zh-CN', viewport: { width, height: 850 } })
      await page.goto(origin + '/api/session')
      assert.equal(await page.evaluate(() => globalThis.isSecureContext), false)
      const login = await page.evaluate(async () => {
        const response = await fetch('/api/session/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password: 'synthetic owner' }),
        })
        return response.status
      })
      assert.equal(login, 200)
      await page.goto(origin + '/#settings?section=teloa-auto-dream', {
        waitUntil: 'domcontentloaded',
      })
      return { page, pane: page.getByRole('region', { name: '每日整理私人对话', exact: true }) }
    }
    const first = await open(1300)
    const enabled = first.pane.getByRole('checkbox', { name: '每日整理私人对话', exact: true })
    assert.equal(await enabled.isChecked(), false)
    await enabled.check()
    await first.pane.locator('summary').click()
    await first.pane.getByRole('checkbox', { name: '两台设备可见的选择' }).check()
    assert.equal((await f.json('GET', path)).revision, 0)
    let writes = 0
    const lostSave = f.dropNextResponse('PUT', path)
    const firstRefresh = Promise.withResolvers()
    await first.page.route('**' + path, async (route) => {
      if (route.request().method() === 'GET') await firstRefresh.promise
      if (route.request().method() === 'PUT') writes++
      return route.continue()
    })
    try {
      await first.pane.getByRole('button', { name: /保存/ }).click()
      assert.equal(await lostSave, 200)
      await first.pane.getByRole('status').filter({ hasText: /保存/ }).waitFor()
      assert.equal(writes, 1)
      assert.equal(
        await enabled.isChecked(),
        true,
        'show the selection acknowledged by the receipt',
      )
      assert.equal(
        await first.pane.getByRole('checkbox', { name: '两台设备可见的选择' }).isChecked(),
        true,
      )
    } finally {
      firstRefresh.resolve()
    }
    const second = await open(390)
    assert.equal(
      await second.pane
        .getByRole('checkbox', { name: '每日整理私人对话', exact: true })
        .isChecked(),
      true,
    )
    await second.pane.locator('summary').click()
    const selected = second.pane.getByRole('checkbox', { name: '两台设备可见的选择' })
    assert.equal(await selected.isChecked(), true)
    if (process.env.TELOA_UI_EVIDENCE) {
      for (const [device, view] of [
        ['desktop', first],
        ['narrow', second],
      ]) {
        await view.pane.getByText(/正在读取/).waitFor({ state: 'hidden' })
        await view.pane.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'daily-private-memory-' + device + '.png'),
        })
      }
    }
    await selected.uncheck()
    await f.json('PUT', path, edit(1, [id], false))
    await second.pane
      .getByRole('alert')
      .filter({ hasText: /已更新/ })
      .waitFor()
    assert.equal(await second.pane.getByRole('button', { name: /保存/ }).isDisabled(), true)
    await second.pane.getByRole('button', { name: '刷新' }).click()
    await until(
      () =>
        second.pane.getByRole('checkbox', { name: '每日整理私人对话', exact: true }).isChecked(),
      (v) => !v,
      'latest owner setting',
    )
    assert.equal(await selected.isChecked(), true)
    const secondRefresh = Promise.withResolvers()
    await second.page.route('**' + path, async (route) => {
      if (route.request().method() === 'GET') await secondRefresh.promise
      return route.continue()
    })
    const secondEnabled = second.pane.getByRole('checkbox', {
      name: '每日整理私人对话',
      exact: true,
    })
    try {
      await secondEnabled.check()
      await selected.uncheck()
      await second.pane.getByRole('button', { name: /保存/ }).click()
      await second.pane.getByRole('status').filter({ hasText: /保存/ }).waitFor()
      assert.equal(await secondEnabled.isChecked(), true)
      assert.equal(await selected.isChecked(), false)
      const accepted = await f.json('GET', path)
      assert.equal(accepted.revision, 3)
      assert.deepEqual(accepted.conversations, [])
      await f.json('PUT', path, edit(3, [id], false))
    } finally {
      secondRefresh.resolve()
    }
    await until(
      () => secondEnabled.isChecked(),
      (v) => !v,
      'newer consent from the other device',
    )
    assert.equal(await selected.isChecked(), true)

    const submissions = [],
      lookups = []
    const settingsUrl = origin + path
    await second.page.route(settingsUrl, (route) => {
      if (route.request().method() !== 'PUT') return route.fallback()
      submissions.push(route.request().postDataJSON())
      return submissions.length === 1
        ? route.fulfill({ json: { revision: 4000 } })
        : route.continue()
    })
    await second.page.route(settingsUrl + '/changes/*', (route) => {
      lookups.push(new URL(route.request().url()).pathname.split('/').at(-1))
      return route.fulfill({ json: { revision: 4 } })
    })
    const save = second.pane.getByRole('button', { name: /保存/ })
    await secondEnabled.check()
    await save.click()
    const result = second.pane.getByText(/已保存|保存结果待核对/)
    await result.waitFor()
    assert.match(await result.textContent(), /保存结果待核对/)
    assert.deepEqual(lookups, [submissions[0].requestId])
    assert.equal((await f.json('GET', path)).enabled, false)
    await save.click()
    await second.pane.getByRole('status').filter({ hasText: /保存/ }).waitFor()
    assert.deepEqual(submissions[1], submissions[0])
    assert.equal((await f.json('GET', path)).revision, 5)
    await secondEnabled.uncheck()
    await secondEnabled.check()
    await save.click()
    await second.pane.getByRole('status').filter({ hasText: /保存/ }).waitFor()
    assert.equal((await f.json('GET', path)).revision, 5, 'saving the same selection is a no-op')
  },
)
