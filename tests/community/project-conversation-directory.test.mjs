import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'project conversation directory uses actual member bindings, recovers the original draft and applies memory options to the signed turn',
  { timeout: 160000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const a = await f.staff('项目验收一组'),
      b = await f.staff('项目验收二组')
    const make = (title) =>
      f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: {
          title,
          goal: '逐条复核项目交付',
          employeeIds: [a.employee.id, b.employee.id],
          leaderId: a.employee.id,
        },
      })
    const p = await make('联合复核'),
      other = await make('联合复核')
    const dir = '/api/work/conversations',
      root = dir + '?project=' + p.id
    const options = (title, includeMemory = true) => ({
      requestId: randomUUID(),
      mode: 'new',
      projectId: p.id,
      projectOptions: { title, includeMemory },
    })
    const prior = await f.json('POST', a.root, options('首次复核'))
    const next = await f.json('POST', b.root, options('二组复核'))
    const outside = await f.open(a, other.id),
      personal = await f.open(b)
    const page1 = await f.json('GET', root + '&limit=1')
    assert.equal(page1.total, 2)
    const page2 = await f.json('GET', root + '&limit=1&cursor=' + page1.next)
    assert.deepEqual([page1.items[0].id, page2.items[0].id].sort(), [prior.id, next.id].sort())
    assert.equal(page2.next, null)
    assert.equal(
      (await f.api('GET', dir + '?project=' + other.id + '&cursor=' + page1.next)).status,
      400,
    )
    assert.equal((await f.api('GET', root + '&asEmployee=' + b.employee.id)).status, 403)
    assert.deepEqual((await f.json('GET', dir + '?project=' + randomUUID())).items, [])
    assert.equal((await f.api('POST', b.root, { ...options('失效'), mode: 'recent' })).status, 422)
    const presentation = (id) => dir + '/' + id + '/presentation'
    await f.json('POST', presentation(prior.id), {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'archive' },
    })
    const privateDoc = await f.json('POST', '/api/memories/private/self', {
      requestId: randomUUID(),
      title: '私人约定',
      body: '只给私人助手的合成句子',
      evidence: [[{ kind: 'owner' }]],
    })
    assert.ok(privateDoc.id)
    await f.json('POST', '/api/memories/project/' + p.id, {
      requestId: randomUUID(),
      contributorId: a.employee.id,
      title: '项目暗号',
      body: '本次项目使用蓝色校印',
      evidence: [[{ kind: 'owner' }]],
    })
    await f.send(next.id, '请复核约定')
    assert.match(f.seen.at(-1).text, /本次项目使用蓝色校印/)
    assert.ok(!f.seen.at(-1).text.includes('只给私人助手的合成句子'))
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const c = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    assert.equal(
      (
        await c.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await c.newPage()
    page.setDefaultTimeout(15000)
    const url = f.base + '/#projects?project=' + p.id
    await page.goto(url)
    const panel = page.getByRole('region', { name: '项目对话' })
    await panel.getByRole('link', { name: '二组复核' }).waitFor()
    assert.equal(await panel.getByRole('link').count(), 1)
    const choose = panel.getByRole('combobox')
    await choose.selectOption('archived')
    await panel.getByRole('link', { name: '首次复核' }).click()
    await page.waitForURL('**/#conversation=' + prior.id)
    await page.goBack()
    await panel.getByRole('link', { name: '首次复核' }).waitFor()
    assert.equal(await choose.inputValue(), 'archived')
    await choose.selectOption('active')
    await panel.getByRole('button', { name: '新建对话' }).click()
    const form = page.getByRole('dialog', { name: '新建对话' })
    const description = '# 整理验证清单\n\n按今天确认的目标逐项核对。'
    await form.getByRole('combobox').first().selectOption(b.employee.id)
    await form.getByRole('textbox', { name: '本次工作' }).fill(description)
    assert.equal(await form.getByRole('textbox', { name: '对话主题' }).inputValue(), '整理验证清单')
    await form.getByRole('textbox', { name: '对话主题' }).fill('审阅今天的清单')
    await form.getByRole('combobox').last().selectOption('no')
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [key, width] of [
        ['desktop', 1280],
        ['narrow', 390],
      ]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 880 })
        await form.screenshot({
          animations: 'disabled',
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-project-chat-' + key + '.png'),
        })
        assert.ok(await form.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      }
      await page.setViewportSize({ width: 1280, height: 880 })
    }
    let request, receipt
    const post = '**' + b.root
    await page.route(
      post,
      async (route) => {
        request = route.request().postDataJSON()
        const r = await route.fetch()
        assert.equal(r.status(), 200)
        receipt = await r.json()
        await route.abort('failed')
      },
      { times: 1 },
    )
    await form.getByRole('button', { name: '开始对话' }).click()
    await form.getByRole('alert').waitFor()
    assert.ok(!JSON.stringify(request).includes('按今天确认的目标'))
    assert.equal(request.projectOptions.includeMemory, false)
    await page.reload()
    await panel.getByRole('button', { name: '核对上次创建' }).click()
    assert.equal(await form.getByRole('textbox', { name: '本次工作' }).inputValue(), description)
    await form.getByRole('button', { name: '核对上次创建' }).click()
    await page.waitForURL('**/#conversation=' + receipt.id)
    await page
      .locator('[data-composer-input]')
      .filter({ hasText: '按今天确认的目标逐项核对。' })
      .waitFor()
    assert.deepEqual(
      (await f.json('GET', '/conversations/' + receipt.id + '/messages')).messages,
      [],
    )
    const after = await f.json('GET', root)
    assert.deepEqual(after.items.map((i) => i.id).sort(), [next.id, receipt.id].sort())
    assert.ok(!after.items.some((i) => i.id === outside.id || i.id === personal.id))
    assert.equal(after.items.find((i) => i.id === receipt.id).includeProjectMemory, false)
    assert.equal(
      (
        await f.api('POST', b.root, {
          ...request,
          projectOptions: { ...request.projectOptions, includeMemory: true },
        })
      ).status,
      409,
    )
    await f.send(receipt.id, '本轮复核')
    assert.match(f.seen.at(-1).text, /逐条复核项目交付/)
    assert.ok(!f.seen.at(-1).text.includes('本次项目使用蓝色校印'))
    assert.equal(f.seen.at(-1).employee, b.employee.id)

    const activeList = (target) =>
      target.pathname === dir &&
      target.searchParams.get('project') === p.id &&
      target.searchParams.get('state') === 'active'
    let secondPageUnavailable = true
    let directoryDenied = false
    let holdRefresh = false
    let holdPagingRefresh = false
    const pagingRead = Promise.withResolvers(),
      releasePaging = Promise.withResolvers()
    const firstPageRead = Promise.withResolvers(),
      releaseRefresh = Promise.withResolvers()
    t.after(() => releasePaging.resolve())
    t.after(() => releaseRefresh.resolve())
    const cursors = []
    await page.route(activeList, async (route) => {
      if (directoryDenied) return route.fulfill({ status: 403, json: { error: 'forbidden' } })
      const target = new URL(route.request().url())
      const cursor = target.searchParams.get('cursor')
      if (cursor) {
        cursors.push(cursor)
        if (secondPageUnavailable)
          return route.fulfill({ status: 503, json: { error: 'unavailable' } })
      }
      target.searchParams.set('limit', '1')
      const response = await route.fetch({ url: target.href })
      if (!cursor && holdPagingRefresh) {
        pagingRead.resolve()
        await releasePaging.promise
      }
      if (!cursor && holdRefresh) {
        firstPageRead.resolve()
        await releaseRefresh.promise
      }
      return route.fulfill({ response }).catch(() => {})
    })
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    const links = panel.getByRole('link')
    await links.first().waitFor()
    const firstLink = await links.first().getAttribute('href')
    const more = panel.getByRole('button', { name: '加载更多', exact: true })
    await more.scrollIntoViewIfNeeded()
    const bounds = await more.boundingBox()
    assert.ok(bounds)
    const unavailable = page.waitForResponse(
      (r) => activeList(new URL(r.url())) && r.status() === 503,
    )
    void unavailable.catch(() => {})
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await page.mouse.down()
    try {
      holdPagingRefresh = true
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await pagingRead.promise
      assert.ok(
        await more.isEnabled(),
        'the page action remains available during a directory refresh',
      )
      await page.mouse.up()
    } finally {
      holdPagingRefresh = false
      releasePaging.resolve()
    }
    await unavailable
    await panel.getByRole('alert').waitFor()
    assert.equal(await links.count(), 1, 'the first confirmed conversation remains available')
    assert.equal(await links.first().getAttribute('href'), firstLink)

    holdRefresh = true
    secondPageUnavailable = false
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await firstPageRead.promise
      await panel.getByRole('button', { name: '重试', exact: true }).press('Enter')
    } finally {
      releaseRefresh.resolve()
    }
    await links.nth(1).waitFor()
    assert.equal(cursors[1], cursors[0], 'retry uses the failed page cursor')
    assert.deepEqual(
      (await links.evaluateAll((rows) => rows.map((row) => row.getAttribute('href')))).sort(),
      [next.id, receipt.id].map((id) => '#conversation=' + id).sort(),
    )
    await panel.getByRole('alert').waitFor({ state: 'hidden' })
    directoryDenied = true
    await Promise.all([
      page.waitForResponse((r) => activeList(new URL(r.url())) && r.status() === 403),
      panel.getByRole('button', { name: '刷新', exact: true }).press('Enter'),
    ])
    await panel.getByRole('alert').waitFor()
    assert.equal(await links.count(), 0, 'a denied read clears previous conversation links')
    await page.unroute(activeList)

    await f.json('POST', '/api/projects/' + p.id + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: {
        kind: 'settings',
        fields: {
          title: '联合复核',
          goal: '逐条复核项目交付',
          employeeIds: [a.employee.id],
          leaderId: a.employee.id,
        },
      },
    })
    assert.ok(
      (await f.json('GET', root)).items.some((i) => i.id === receipt.id && !i.employee.available),
    )
    assert.equal((await f.api('POST', b.root, options('被移出的成员'))).status, 403)
    assert.deepEqual(await f.json('POST', b.root, request), receipt)
  },
)
