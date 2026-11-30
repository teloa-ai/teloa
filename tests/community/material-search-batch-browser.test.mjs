import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'the owner can cancel remaining registrations and reconcile an interrupted employee batch without repeating a write',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await recordTeam(f.json, '检索甲组'),
      b = await recordTeam(f.json, '检索乙组')
    for (const team of [a, b]) {
      const member = await activateTeamEmployee(f.json, team, f.endpoint)
      f.closePeers(() => member.peer.stop())
    }
    const me = a.employees[0],
      other = b.employees[0]
    assert.equal(me.name, other.name)
    const docs = []
    const root = (team) => '/api/teams/' + team.id + '/materials'
    for (const [i, title] of ['值班手册', '相同标题', '相同标题', '第三份资料'].entries()) {
      const d = await f.json('POST', '/api/materials', {
        requestId: randomUUID(),
        source: { kind: 'authored' },
        title,
        format: 'text',
        body: '合成检索练习 ' + i,
      })
      docs.push({ ...d, title })
      for (const [team, employee] of i === 0
        ? [
            [a, me],
            [b, other],
          ]
        : [[a, me]]) {
        const path = root(team) + '/' + d.documentId
        await f.json('PUT', path + '/use', {
          expectedRevision: 0,
          use: { mode: 'follow', searchable: false },
        })
        await f.json('PUT', path + '/employees/' + employee.id, {
          expectedRevision: 0,
          access: 'read',
        })
      }
    }
    const chosen = docs[0],
      reader =
        f.base + '/#materials?' + new URLSearchParams({ id: chosen.documentId, version: '1' })
    const allowed = async (team) =>
      (await f.json('GET', root(team) + '?asEmployee=' + team.employees[0].id)).items
    const rows = await allowed(a)
    const candidates = rows.filter((r) => !r.searchable)
    assert.ok(candidates.length >= 4)
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 880 },
      reducedMotion: 'reduce',
    })
    context.setDefaultTimeout(14000)
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const p = await context.newPage(),
      errors = [],
      writes = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (r.method() === 'PUT' && r.url().endsWith('/search-enrollment')) writes.push(r.url())
    })
    const groupRule = '**/retrieval-employees'
    let groupsOffline = true
    const rosterStarted = Promise.withResolvers()
    const releaseRoster = Promise.withResolvers()
    let rosterReadStarted = rosterStarted.resolve
    let rosterResponseGate = releaseRoster.promise
    t.after(() => releaseRoster.resolve())
    await p.route(groupRule, async (route) => {
      if (groupsOffline)
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      const gate = rosterResponseGate,
        started = rosterReadStarted
      const response = await route.fetch()
      started()
      await gate
      return route.fulfill({ response }).catch(() => {})
    })
    await p.goto(reader)
    const toolbar = p.getByRole('button', { name: '员工资料操作', exact: true })
    await toolbar.click()
    const readError = p.getByRole('dialog', { name: '员工资料操作' }).getByRole('alert')
    await readError.waitFor()
    assert.match(await readError.innerText(), /读取失败/)
    groupsOffline = false
    await readError.getByRole('button', { name: '重试' }).click()
    await rosterStarted.promise
    assert.equal(writes.length, 0)
    await toolbar.click()
    await p.getByRole('dialog', { name: '员工资料操作' }).waitFor()
    releaseRoster.resolve()
    const employee = p.getByRole('combobox', { name: '员工', exact: true })
    await employee.selectOption(other.id)
    await p.getByText('登记在检索乙组的检索范围内，员工按各自已有的阅读授权搜索。').waitFor()
    await employee.selectOption(me.id)
    const all = p.getByRole('button', { name: '全部加入检索（' + rows.length + '）', exact: true })
    await p.getByText('登记在检索甲组的检索范围内，员工按各自已有的阅读授权搜索。').waitFor()
    const rule = '**/search-enrollment'
    let dropped = ''
    const dropReply = Promise.withResolvers()
    t.after(() => dropReply.resolve())
    await p.route(
      rule,
      async (route) => {
        const res = await route.fetch()
        assert.ok(res.ok())
        dropped = new URL(route.request().url()).pathname.split('/').at(-2)
        await dropReply.promise
        await route.abort('failed')
      },
      { times: 1 },
    )
    const result = p.locator('[data-retrieval-batch]')
    try {
      await Promise.all([
        p.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/search-enrollment')),
        all.click(),
      ])
      await until(() => dropped, Boolean, 'platform accepted the held enrollment', 14000)
      await result.waitFor()
      groupsOffline = true
      await p.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await result.waitFor({ state: 'hidden' })
      // The saved enrollment also refreshes the roster. Hold every successful read until the
      // explicit retry so a background response cannot remove the error during the click.
      const recoveryStarted = Promise.withResolvers()
      const releaseRecovery = Promise.withResolvers()
      rosterReadStarted = recoveryStarted.resolve
      rosterResponseGate = releaseRecovery.promise
      groupsOffline = false
      try {
        await toolbar.click()
        await p.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await recoveryStarted.promise
        await Promise.all([
          p.waitForRequest((r) => r.method() === 'GET' && r.url().endsWith('/retrieval-employees')),
          readError.getByRole('button', { name: '重试' }).click(),
        ])
      } finally {
        releaseRecovery.resolve()
      }
      await result.waitFor()
      assert.equal(
        await result.getByRole('button', { name: '核对原操作结果' }).count(),
        0,
        'a transient roster failure must not recover a batch that still has a live request',
      )
      await result.getByText('已停止后续加入，等待在途回执').waitFor()
      assert.equal(writes.length, 1)
    } finally {
      dropReply.resolve()
    }
    await result.getByRole('button', { name: '核对原操作结果' }).waitFor()
    assert.equal(writes.length, 1)
    assert.ok((await allowed(a)).find((r) => r.documentId === dropped).searchable)
    await p.reload()
    await result.getByText('已恢复原批次记录，没有重新发送加入请求。').waitFor()
    const journal = await p.evaluate(() =>
      Object.entries(globalThis.sessionStorage)
        .filter(([k]) => k.startsWith('teloa.material-enrollment/'))
        .map(([, v]) => v)
        .join(''),
    )
    assert.ok(journal.includes(dropped))
    assert.ok(
      !['值班手册', '相同标题', '第三份资料', me.name, a.name].some((name) =>
        journal.includes(name),
      ),
    )
    const review = result.getByRole('button', { name: '核对原操作结果' })
    const desktop = p.viewportSize()
    await p.setViewportSize({ width: 390, height: 844 })
    const pressed = await pressMouseOn(p, review)
    try {
      await p.setViewportSize(desktop)
      await until(
        () =>
          review.evaluate(
            (button, { clientX, clientY }) =>
              !button.contains(button.ownerDocument.elementFromPoint(clientX, clientY)),
            pressed,
          ),
        Boolean,
        'restored batch review moves away from the original press',
      )
    } finally {
      await p.mouse.up()
    }
    await result.locator('[data-batch-state="present"]').first().waitFor()
    await result.getByRole('button', { name: '核对原操作结果' }).waitFor({ state: 'hidden' })
    await p.setViewportSize({ width: 390, height: 844 })
    await result.locator('[data-batch-state="present"]').first().waitFor()
    await p.locator('[data-library-reader]').getByRole('heading', { name: chosen.title }).waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await result.evaluate((panel) => panel.parentElement?.scrollTo(0, 0))
      await p.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-employee-search-batch-mobile.png'),
        animations: 'disabled',
      })
    }
    await p.setViewportSize(desktop)
    assert.equal(writes.length, 1)
    const before = new Set((await allowed(a)).filter((r) => r.searchable).map((r) => r.documentId))
    const began = Promise.withResolvers(),
      release = Promise.withResolvers()
    await p.route(
      rule,
      async (route) => {
        began.resolve()
        await release.promise
        await route.continue()
      },
      { times: 1 },
    )
    await toolbar.click()
    await all.click()
    try {
      await began.promise
      await result.getByRole('button', { name: '取消剩余项目' }).click()
      await result.getByText('已停止后续加入，等待在途回执').waitFor()
    } finally {
      release.resolve()
    }
    await result.getByText('本次处理结果', { exact: true }).waitFor()
    // Rights are rechecked after a focus event. During that read the list is
    // intentionally empty. Verify every state from one authorized render.
    const readStarted = Promise.withResolvers(),
      allowRead = Promise.withResolvers()
    const rosterCheck = (url) => url.pathname.endsWith('/retrieval-employees')
    await p.route(rosterCheck, async (route) => {
      readStarted.resolve()
      await allowRead.promise
      await route.continue().catch(() => {})
    })
    try {
      await p.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await readStarted.promise
      await result.locator('[data-batch-state]').first().waitFor({ state: 'detached' })
    } finally {
      allowRead.resolve()
      await p.unroute(rosterCheck)
    }
    const visible = await p.waitForFunction(() => {
      const states = Array.from(
        globalThis.document.querySelectorAll('[data-retrieval-batch] [data-batch-state]'),
        (row) => row.dataset.batchState,
      )
      return states.includes('added') && states
    })
    const states = await visible.jsonValue()
    await visible.dispose()
    assert.equal(writes.length, 2)
    assert.equal(states.length, rows.length)
    assert.equal(states.filter((state) => state === 'added').length, 1)
    assert.equal(states.filter((state) => state === 'present').length, before.size)
    assert.equal(
      states.filter((state) => state === 'cancelled').length,
      rows.length - before.size - 1,
    )
    const changed = (await allowed(a)).filter((r) => r.searchable && !before.has(r.documentId))
    assert.deepEqual(
      changed.map((r) => r.documentId),
      [new URL(writes[1]).pathname.split('/').at(-2)],
    )
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await result.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-employee-search-batch.png'),
        animations: 'disabled',
      })
    }
    assert.equal(
      (await allowed(b)).find((r) => r.documentId === chosen.documentId).searchable,
      false,
    )
    const revoked = docs.find((d) => d.documentId !== chosen.documentId && d.title === '第三份资料')
    await f.json('PUT', root(a) + '/' + revoked.documentId + '/employees/' + me.id, {
      expectedRevision: 1,
      access: 'none',
    })
    await p.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await result.getByText(revoked.title, { exact: true }).waitFor({ state: 'hidden' })
    await f.json('PUT', root(a) + '/' + chosen.documentId + '/employees/' + me.id, {
      expectedRevision: 1,
      access: 'none',
    })
    await p.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await p.getByRole('button', { name: '员工资料操作 · 请重新选择员工', exact: true }).click()
    await employee.getByRole('option', { name: '请重新选择员工' }).waitFor({ state: 'attached' })
    assert.equal(await employee.inputValue(), '')
    assert.equal(await p.getByRole('button', { name: /全部加入检索/ }).count(), 0)
    assert.equal(writes.length, 2)
    await p.goto(f.base + '/#materials?' + new URLSearchParams({ team: a.id, employee: me.id }))
    await p.getByRole('heading', { name: '员工可用资料' }).waitFor()
    assert.equal(await toolbar.count(), 0)
    assert.equal(await result.count(), 0)
    assert.deepEqual(errors, [])
  },
)
