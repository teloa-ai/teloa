import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

test(
  'only an issued, currently readable passage appears under the original confirmed employee reply',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const create = (body) =>
      f.json('POST', '/api/materials', {
        requestId: randomUUID(),
        source: { kind: 'authored' },
        format: 'text',
        title: '交接手册',
        body,
      })
    const term = '移交核验',
      contents = '👩‍💻 交接记录\n'.repeat(20) + term + '：核对本次来源。\n后续经办说明。\n'
    const first = await create(contents),
      second = await create('乙组唯一原文：' + term + '。'),
      hidden = await create('不交付的资料：' + term + '。')
    const issued = Promise.withResolvers(),
      finish = Promise.withResolvers()
    t.after(() => finish.resolve())
    const staff = await f.staff('交付小组', {
      driver: async (turn) => {
        if (turn.text.endsWith('无工具回复')) return '来源：仅是回答中写下的资料名称。'
        const search = await turn.materials.call({ kind: 'search', query: term })
        assert.equal(search.items.length, 2)
        const read = {
          kind: 'read',
          documentId: first.documentId,
          version: first.version,
          digest: first.digest,
          offset: 2,
        }
        const result = await turn.materials.call(read)
        assert.equal(result.text, Array.from(contents).slice(2).join(''))
        await turn.materials.call(read)
        issued.resolve()
        await finish.promise
        return '已核对交接过程。'
      },
    })
    const root = '/api/teams/' + staff.team.id + '/materials/'
    for (const item of [first, second, hidden]) {
      await f.json('PUT', root + item.documentId + '/use', {
        expectedRevision: 0,
        use: { mode: 'follow', searchable: true },
      })
      if (item !== hidden)
        await f.json('PUT', root + item.documentId + '/employees/' + staff.employee.id, {
          expectedRevision: 0,
          access: 'read',
        })
    }
    const chat = await f.open(staff),
      rootChat = '/conversations/' + chat.id
    const list = rootChat + '/material-sources?from=1&through=9223372036854775807'
    const run = f.send(chat.id, '请检索资料并核对原文')
    try {
      await issued.promise
      assert.deepEqual((await f.json('GET', list)).items, [])
    } finally {
      finish.resolve()
    }
    const { reply } = await run
    const { items } = await f.json('GET', list)
    assert.equal(items.length, 3)
    assert.ok(
      items.every(
        (s) =>
          s.messageId === reply.id &&
          s.documentId !== hidden.documentId &&
          s.title === '交接手册' &&
          s.version === 1,
      ),
    )
    const explicit = items.find((s) => s.documentId === first.documentId && s.start === 2)
    const searched = items.find((s) => s.documentId === second.documentId)
    assert.ok(explicit && searched)
    const exact = (msg, id) => rootChat + '/messages/' + msg + '/material-sources/' + id
    const historyPath = rootChat + '/material-history'
    const editions = await f.json('GET', historyPath + '?limit=1')
    const older = await f.json('GET', historyPath + '?limit=1&cursor=' + editions.next)
    assert.equal(editions.total, 2)
    assert.equal(older.next, null)
    assert.deepEqual(
      new Set([...editions.items, ...older.items].map((i) => i.documentId)),
      new Set([first.documentId, second.documentId]),
    )
    assert.ok(
      editions.items.every(
        (row) => row.messageId === reply.id && row.version === 1 && !('text' in row),
      ),
    )
    assert.equal((await f.api('GET', historyPath + '?asEmployee=' + staff.employee.id)).status, 403)
    const current = await f.json('GET', exact(reply.id, explicit.id))
    assert.equal(current.items.length, 2)
    const directExcerpt = current.items.find((r) => r.start === 2)
    assert.deepEqual(
      Object.keys(directExcerpt).sort(),
      [
        'documentId',
        'version',
        'digest',
        'title',
        'start',
        'end',
        'text',
        'firstLine',
        'lastLine',
      ].sort(),
    )
    assert.equal(directExcerpt.text, Array.from(contents).slice(2).join(''))
    assert.equal((await f.api('GET', exact(reply.id, explicit.id), undefined, '')).status, 401)
    assert.equal((await f.api('GET', rootChat + '/material-sources?from=2&through=1')).status, 400)
    const other = await f.open(staff, undefined, 'new')
    const otherReply = (await f.send(other.id, '无工具回复')).reply
    assert.deepEqual(
      (
        await f.json(
          'GET',
          '/conversations/' + other.id + '/material-sources?from=1&through=' + otherReply.cursor,
        )
      ).items,
      [],
    )
    assert.equal(
      (
        await f.api(
          'GET',
          '/conversations/' +
            other.id +
            '/messages/' +
            otherReply.id +
            '/material-sources/' +
            explicit.id,
        )
      ).status,
      404,
    )
    const firstMessage = (await f.json('GET', rootChat + '/messages')).messages[0]
    assert.equal((await f.api('GET', exact(firstMessage.id, explicit.id))).status, 404)
    const empty = await f.open(staff, undefined, 'new')
    await staff.stop()

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      colorScheme: 'light',
      viewport: { width: 1366, height: 900 },
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const listPath = (url) => url.pathname === rootChat + '/material-sources'
    await page.route(listPath, async (route) => {
      const ready = await page.evaluate(
        () => globalThis.document.documentElement.dataset.retrySourceList,
      )
      return ready
        ? route.continue()
        : route.fulfill({ status: 503, json: { error: 'unavailable' } })
    })
    await openWorkbenchPage(
      page,
      f.base + '/#conversation=' + chat.id + '&message=' + reply.id,
      'signed-in',
    )
    const failedList = page.getByRole('alert').filter({ hasText: '来源' })
    await failedList.waitFor()
    const retryList = failedList.getByRole('button', { name: '重试', exact: true })
    await retryList.evaluate((button) => {
      button.addEventListener(
        'click',
        (event) => {
          if (event.isTrusted) button.ownerDocument.documentElement.dataset.retrySourceList = 'true'
        },
        { capture: true, once: true },
      )
    })
    await Promise.all([
      page.waitForResponse((r) => listPath(new URL(r.url())) && r.ok()),
      retryList.press('Enter'),
    ])
    await failedList.waitFor({ state: 'hidden' })
    await page.unroute(listPath)
    const links = page.locator('[data-dialogue-source-links="' + reply.id + '"]'),
      buttons = links.getByRole('button')
    await buttons.nth(1).waitFor()
    assert.equal(await buttons.count(), 2)
    const evidence = process.env.TELOA_UI_EVIDENCE
    if (evidence) {
      await mkdir(evidence, { recursive: true })
      await page.evaluate(() => globalThis.document.fonts.ready.then(() => undefined))
      await links
        .getByRole('button', { name: /交接手册/ })
        .nth(1)
        .waitFor()
      await links.screenshot({ path: join(evidence, 'current-dialogue-sources-desktop.png') })
    }
    const overviewReady = Promise.withResolvers(),
      requested = Promise.withResolvers()
    await page.route(
      '**/overview/active',
      async (route) => {
        requested.resolve()
        await overviewReady.promise
        await route.continue()
      },
      { times: 1 },
    )
    await page.getByRole('button', { name: '工作概览', exact: true }).click()
    await requested.promise
    const overview = page.locator('[data-work-overview]')
    const heading = overview.locator('summary').filter({ hasText: '资料来源' })
    const cancelled = await pressMouseOn(page, heading)
    await page.mouse.move(cancelled.x + cancelled.width / 2, cancelled.y + cancelled.height + 8, {
      steps: 5,
    })
    await page.mouse.up()
    assert.equal(await heading.evaluate((el) => el.parentElement.open), false)
    await page.setViewportSize({ width: 1920, height: 900 })
    const pressed = await pressMouseOn(page, heading)
    try {
      overviewReady.resolve()
      await page.waitForFunction(
        ({ x, y }) =>
          !globalThis.document.elementFromPoint(x, y)?.closest('[data-work-overview] summary'),
        { x: pressed.x + pressed.width / 2, y: pressed.y + pressed.height / 2 },
      )
    } finally {
      await page.mouse.up()
    }
    const fromHistory = overview.locator('[data-citation-document="' + second.documentId + '"]')
    await fromHistory.getByRole('button').click()
    await page
      .locator('[data-retrieval-excerpt] pre')
      .filter({ hasText: '乙组唯一原文：' + term + '。' })
      .waitFor()
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.slice(1)).get('materialSource'),
      searched.id,
    )
    await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
    await page.locator('[data-environment-panel-toggle]').click()
    const versionButtons = [...new Set(items.map((s) => s.documentId))]
    await buttons.nth(versionButtons.indexOf(first.documentId)).click()
    const originalParts = page.locator('[data-retrieval-excerpt] pre')
    await originalParts.nth(1).waitFor()
    assert.deepEqual(
      await originalParts.allTextContents(),
      current.items.sort((a, b) => a.start - b.start).map((part) => part.text),
    )
    await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
    await buttons.nth(versionButtons.indexOf(searched.documentId)).focus()
    await page.keyboard.press('Enter')
    const excerpt = page.locator('[data-retrieval-excerpt]')
    await excerpt.getByText('乙组唯一原文：' + term + '。', { exact: true }).waitFor()
    const deep = page.url()
    assert.equal(
      new URLSearchParams(new URL(deep).hash.slice(1)).get('materialSource'),
      searched.id,
    )
    await page.reload()
    await excerpt.locator('pre').waitFor()
    assert.equal(await excerpt.locator('pre').innerText(), '乙组唯一原文：' + term + '。')
    await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await buttons.nth(1).waitFor()
    if (evidence) {
      await links
        .getByRole('button', { name: /交接手册/ })
        .nth(1)
        .waitFor()
      await links.screenshot({
        path: join(evidence, 'current-dialogue-sources-narrow.png'),
        animations: 'disabled',
      })
      const byId = new Map()
      for (const id of new Set(items.map((s) => s.documentId))) {
        const item = items.find((s) => s.documentId === id)
        const content = await f.json('GET', exact(reply.id, item.id))
        for (const part of content.items)
          byId.set([part.documentId, part.start, part.end].join(':'), part)
      }
      await writeFile(
        join(evidence, 'source-replies.json'),
        JSON.stringify(items.map((s) => byId.get([s.documentId, s.start, s.end].join(':')))),
      )
    }
    await buttons
      .nth([...new Set(items.map((s) => s.documentId))].indexOf(searched.documentId))
      .click()
    await excerpt.locator('pre').waitFor()
    await f.json('PUT', root + second.documentId + '/use', {
      expectedRevision: 1,
      use: { mode: 'follow', searchable: false },
    })
    await excerpt.getByRole('alert').waitFor()
    assert.equal(await excerpt.locator('pre').count(), 0)
    assert.equal((await f.api('GET', exact(reply.id, searched.id))).status, 404)
    await page.reload()
    await excerpt.getByRole('alert').waitFor()
    assert.doesNotMatch(await excerpt.innerText(), /乙组唯一原文|交接手册/)
    await f.json('PUT', root + first.documentId + '/use', {
      expectedRevision: 1,
      use: { mode: 'follow', searchable: false },
    })
    assert.deepEqual(
      (await f.json('GET', list)).items.map((s) => s.id),
      [explicit.id],
    )
    assert.equal(
      (await f.json('GET', exact(reply.id, explicit.id))).items[0].text,
      directExcerpt.text,
    )
    await f.json('PUT', root + first.documentId + '/employees/' + staff.employee.id, {
      expectedRevision: 1,
      access: 'none',
    })
    assert.deepEqual((await f.json('GET', list)).items, [])
    assert.equal((await f.json('GET', historyPath)).total, 0)
    assert.equal((await f.api('GET', exact(reply.id, explicit.id))).status, 404)

    const emptyLink =
      f.base +
      '/#' +
      new URLSearchParams({
        conversation: empty.id,
        message: reply.id,
        materialSource: explicit.id,
      })
    await page.goto(emptyLink, { waitUntil: 'domcontentloaded' })
    await page
      .locator('[data-conversation-session="' + empty.id + '"][data-content-phase="hero"]')
      .waitFor()
    await excerpt.getByRole('alert').waitFor({ timeout: 8000 })
    assert.equal(await excerpt.locator('pre').count(), 0)
    await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
    await excerpt.waitFor({ state: 'hidden' })
    assert.deepEqual((await f.json('GET', '/conversations/' + empty.id + '/messages')).messages, [])
  },
)

test(
  'one workbench source paginates all issued passages and closes when its project membership ends',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const doc = await f.json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      format: 'text',
      title: '有序的项目记录',
      body: '合成记录🙂。'.repeat(90),
    })
    const staff = await f.staff('记录团队', {
      driver: async (turn) => {
        for (let offset = 0; offset < 66; offset++)
          await turn.materials.call({ kind: 'read', ...doc, offset })
        return '完成本次查阅。'
      },
    })
    const use = '/api/teams/' + staff.team.id + '/materials/' + doc.documentId
    await f.json('PUT', use + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: false },
    })
    await f.json('PUT', use + '/employees/' + staff.employee.id, {
      expectedRevision: 0,
      access: 'read',
    })
    const fields = {
      title: '执行记录',
      goal: '检查各段与项目的关联',
      employeeIds: [staff.employee.id],
    }
    const project = await f.json('POST', '/api/projects', { requestId: randomUUID(), fields })
    const chat = await f.open(staff, project.id)
    const result = await f.send(chat.id, '查阅原资料片段')
    const root = '/conversations/' + chat.id
    const list =
      root + '/material-sources?from=' + result.reply.cursor + '&through=' + result.reply.cursor
    const first = await f.json('GET', list)
    const second = await f.json('GET', list + '&after=' + first.next)
    assert.deepEqual([first.items.length, second.items.length, second.next], [64, 2, null])
    const items = [...first.items, ...second.items]
    assert.deepEqual(
      items.map((s) => s.start),
      Array.from({ length: 66 }, (_, i) => i),
    )
    const exact = root + '/messages/' + result.reply.id + '/material-sources/' + items[0].id
    const detail = []
    let after = null
    let lastPage = exact
    do {
      lastPage = exact + (after ? '?after=' + after : '')
      const page = await f.json('GET', lastPage)
      detail.push(...page.items)
      after = page.next
    } while (after)
    assert.deepEqual(
      detail.map((part) => part.start),
      items.map((s) => s.start),
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    const login = await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.equal(login.status(), 200)
    const url =
      f.base +
      '/#' +
      new URLSearchParams({
        conversation: chat.id,
        message: result.reply.id,
        materialSource: items[0].id,
      })
    const original = await f.json('GET', exact)
    let response = { ...original, next: null }
    await page.route(f.base + exact, (route) => route.fulfill({ json: response }))
    await openWorkbenchPage(page, url, 'signed-in')
    const excerpt = page.locator('[data-retrieval-excerpt]')
    await excerpt.locator('pre, [role="alert"]').first().waitFor()
    assert.equal(await excerpt.locator('pre').count(), 0, 'an incomplete edition must stay hidden')
    await excerpt.getByRole('alert').waitFor()
    response = { ...original, items: [original.items[1], ...original.items.slice(1)] }
    await Promise.all([
      page.waitForResponse((r) => r.url() === f.base + lastPage && r.ok()),
      excerpt.getByRole('button', { name: '重试', exact: true }).press('Enter'),
    ])
    await excerpt.getByRole('alert').waitFor()
    assert.equal(await excerpt.locator('pre').count(), 0)
    await page.unroute(f.base + exact)
    await excerpt.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await excerpt.locator('pre').nth(65).waitFor()
    assert.deepEqual(
      await excerpt.locator('pre').allTextContents(),
      detail.map((p) => p.text),
    )
    assert.equal(page.url(), url)

    const sourceList = (target) => target.pathname === root + '/material-sources'
    await page.route(sourceList, async (route) => {
      const ready = await page.evaluate(
        () => globalThis.document.documentElement.dataset.retrySourceList,
      )
      return ready
        ? route.continue()
        : route.fulfill({ status: 503, json: { error: 'unavailable' } })
    })
    await Promise.all([
      page.waitForResponse((r) => sourceList(new URL(r.url())) && r.status() === 503),
      page.reload({ waitUntil: 'domcontentloaded' }),
    ])
    const listUnavailable = excerpt.getByRole('alert')
    await listUnavailable.waitFor({ timeout: 8000 })
    assert.equal(await excerpt.locator('pre').count(), 0)
    await excerpt.evaluate((panel) => {
      panel.addEventListener(
        'click',
        (event) => {
          if (event.isTrusted) panel.ownerDocument.documentElement.dataset.retrySourceList = 'true'
        },
        { capture: true, once: true },
      )
    })
    await Promise.all([
      page.waitForResponse((r) => sourceList(new URL(r.url())) && r.ok()),
      excerpt.getByRole('button', { name: '重试', exact: true }).press('Enter'),
    ])
    await excerpt.locator('pre').nth(65).waitFor()
    assert.equal(page.url(), url)
    assert.deepEqual(
      await excerpt.locator('pre').allTextContents(),
      detail.map((p) => p.text),
    )
    await page.unroute(sourceList)

    const latest = await f.json('GET', '/api/projects/' + project.id)
    await f.json('POST', '/api/projects/' + project.id + '/changes', {
      requestId: randomUUID(),
      expectedRevision: latest.revision,
      change: { kind: 'settings', fields: { ...fields, employeeIds: [] } },
    })
    await excerpt.getByRole('alert').waitFor()
    assert.equal(await excerpt.locator('pre').count(), 0)
    assert.deepEqual((await f.json('GET', list)).items, [])
    assert.equal((await f.api('GET', exact)).status, 404)
    assert.equal((await f.json('GET', root + '/messages')).messages.at(-1).id, result.reply.id)
  },
)
