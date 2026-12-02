import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { appendWorkbenchChange } from '../../packages/teloa/platform/lib/domains/events/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { conversationPlansSchema } from '../../packages/teloa/platform/lib/domains/storage/conversation-plans.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'

test(
  'the original conversation links only explicitly adopted plan instances and opens the same team and plan after a lost receipt or Node disconnect',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const source = schedulePackage('30 9 * * *')
    const manifest = JSON.parse(source.document)
    const ref = (kind) => {
      const { source, key, version } = manifest.resources.find((r) => r.kind === kind)
      return { source, key, version, kind }
    }
    const first = await recordTeam(f.json, '第一编辑组', source)
    const second = await recordTeam(f.json, '第二编辑组', {
      kind: 'file',
      document: JSON.stringify({
        ...manifest,
        key: 'editors',
        resources: manifest.resources.filter((r) => r.kind !== 'plan'),
      }),
    })
    const firstId = first.resources.find((r) => r.resource.kind === 'plan').id
    const peer = new TeloaNode(f.journal, f.pairing, async () => source.document)
    const ready = Promise.withResolvers(),
      connection = peer.connect(f.endpoint, ready.resolve)
    f.closePeers(async () => {
      await peer.stop()
      await connection
    })
    await ready.promise
    const { id } = await f.json('POST', '/conversations/assistant', {})
    const other = await f.json('POST', '/conversations', {})
    const job = await f.json('POST', '/conversations/' + id + '/messages', {
      requestId: randomUUID(),
      text: '起草一份定时简报定义',
    })
    const message = (
      await until(
        () => f.json('GET', '/conversations/' + id + '/messages'),
        (v) => v.messages.some((m) => m.id === job.replyMessageId),
        'the original confirmed reply',
      )
    ).messages.find((m) => m.id === job.replyMessageId)
    const path = '/conversations/' + id + '/plan-cards'
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', '/conversations/' + randomUUID() + '/plan-cards')).status, 404)
    assert.deepEqual((await f.json('GET', path)).items, [])
    const create = async (target) => {
      const d = await f.json('POST', '/api/resource-drafts', {
        requestId: randomUUID(),
        origin: 'home',
        teamId: target,
        title: '同一份简报',
        source: {
          kind: 'assistant-message',
          conversationId: id,
          messageId: message.id,
          start: 0,
          end: source.document.length,
          digest: sha256(source.document),
        },
      })
      return '/api/resource-drafts/' + d.id
    }
    const adopt = async (draft, refs) => {
      const preview = await f.json('POST', draft + '/preview', {
        expectedRevision: 1,
        selected: refs,
      })
      const body = {
        requestId: randomUUID(),
        expectedRevision: 1,
        previewDigest: preview.previewDigest,
        selected: refs,
        createAnother: false,
      }
      const [one, two] = await Promise.all([
        f.json('POST', draft + '/adopt', body),
        f.json('POST', draft + '/adopt', body),
      ])
      assert.deepEqual(one, two)
    }
    await adopt(await create(first.id), [ref('task-template')])
    assert.deepEqual(
      (await f.json('GET', path)).items,
      [],
      'another selection from the package does not link its existing plan',
    )
    const pending = await create(first.id)
    assert.deepEqual((await f.json('GET', path)).items, [])
    await adopt(pending, [ref('plan')])
    await adopt(await create(first.id), [ref('plan')])
    assert.deepEqual(
      (await f.json('GET', path)).items.map((r) => [r.id, r.messageId, r.state]),
      [[firstId, message.id, 'paused']],
    )
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1320, height: 860 },
    })
    await context.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    const original = f.base + '/#conversation=' + id
    await page.goto(original)
    const clock = page.locator('[data-conversation-plan-clock]')
    const originalCard = page.locator('[data-plan-id="' + firstId + '"]')
    await originalCard.getByRole('button', { name: '打开持续计划「定时简报」' }).waitFor()
    assert.equal(await originalCard.getByText('独立任务', { exact: true }).count(), 1)
    await originalCard.getByText('每天 09:30 · 时区待设置', { exact: true }).waitFor()
    await clock.click()
    await page.waitForURL((url) => url.hash.includes('item=' + firstId))
    await page.getByRole('heading', { name: '定时简报', exact: true }).waitFor()
    await page.goBack()
    await clock.waitFor()
    await adopt(await create(second.id), [ref('plan')])
    const rows = (await f.json('GET', path)).items
    assert.equal(rows.length, 2)
    const secondId = rows.find((r) => r.teamId === second.id).id
    assert.notEqual(firstId, secondId)
    assert.ok(
      rows.every(
        (r) => r.messageId === message.id && r.title === '定时简报' && r.state === 'paused',
      ),
    )
    const a = await f.json('GET', path + '?limit=1')
    const b = await f.json('GET', path + '?limit=1&after=' + a.next)
    assert.deepEqual(
      [a.items[0].id, b.items[0].id],
      rows.map((r) => r.id),
    )
    assert.equal(b.next, null)
    assert.equal(
      (await f.api('GET', '/conversations/' + other.id + '/plan-cards?after=' + a.next)).status,
      409,
    )
    assert.deepEqual((await f.json('GET', '/conversations/' + other.id + '/plan-cards')).items, [])
    // Recreate the new relation in a rolled-back transaction representing a previous installation.
    const client = await f.ctx.database.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('DROP TABLE conversation_plan_sources')
      await client.query(conversationPlansSchema)
      const proven = await client.query(
        'SELECT plan_id FROM conversation_plan_sources WHERE message_id=$1',
        [message.id],
      )
      assert.deepEqual(
        proven.rows.map((row) => row.plan_id),
        [secondId],
        'the old preparation proves only the newly created root',
      )
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
    await peer.stop()
    await connection
    const cardUrl = f.base + path
    const nextUrl = cardUrl + '?after=' + a.next
    let unavailable = true
    await page.exposeFunction('allowPlanCardRetry', () => {
      unavailable = false
    })
    await page.route(cardUrl, (route) =>
      unavailable
        ? route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
        : route.fulfill({ json: a }),
    )
    await page.route(nextUrl, (route) =>
      route.fulfill({ json: { ...b, items: [...a.items, ...b.items] } }),
    )
    const denied = page.waitForResponse((res) => res.url() === cardUrl && res.status() === 503)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await denied
    await page.locator('[data-message-id="' + message.id + '"]').waitFor()
    const readError = page.locator('[data-plan-cards-error]')
    await readError.waitFor()
    assert.equal(await originalCard.count(), 0)
    const writes = []
    const trackWrites = (request) => {
      const path = new URL(request.url()).pathname
      if (
        request.method() !== 'GET' &&
        (path.includes('/plans') || path.includes('/resource-drafts') || path.endsWith('/messages'))
      )
        writes.push([request.method(), path])
    }
    page.on('request', trackWrites)
    // Keep automatic reads failing until the actual retry action.
    await page.evaluate(() => {
      globalThis.document.addEventListener(
        'click',
        (event) => {
          if (event.target.closest('[data-plan-cards-error] button'))
            void globalThis.allowPlanCardRetry()
        },
        true,
      )
    })
    const nextRead = page.waitForResponse((res) => res.url() === cardUrl && res.ok())
    const lastRead = page.waitForResponse((res) => res.url() === nextUrl && res.ok())
    await readError.getByRole('button').press('Enter')
    const recovered = await nextRead
    assert.deepEqual((await recovered.json()).items, a.items)
    assert.deepEqual((await (await lastRead).json()).items, [a.items[0], b.items[0]])
    const displayed = page.locator('[data-plan-id]')
    await displayed.first().waitFor()
    assert.deepEqual(
      await displayed.evaluateAll((elements) => elements.map((el) => el.dataset.planId)),
      rows.map((row) => row.id),
    )
    await originalCard.waitFor()
    await readError.waitFor({ state: 'hidden' })
    assert.deepEqual(writes, [])
    page.off('request', trackWrites)
    await page.unroute(cardUrl)
    await page.unroute(nextUrl)
    await page.getByRole('button', { name: '查看持续计划（2）' }).click()
    const chooser = page.getByRole('dialog', { name: '查看持续计划（2）' })
    await chooser.getByRole('button', { name: /第二编辑组/ }).waitFor()
    if (process.env.TELOA_PLAN_CARD_SCREEN) {
      await mkdir(process.env.TELOA_PLAN_CARD_SCREEN, { recursive: true })
      await page.evaluate(() => globalThis.document.fonts.ready.then(() => undefined))
      await originalCard.screenshot({
        path: resolve(process.env.TELOA_PLAN_CARD_SCREEN, 'current-conversation-plan.png'),
      })
      await chooser.screenshot({
        path: resolve(process.env.TELOA_PLAN_CARD_SCREEN, 'current-conversation-plan-menu.png'),
      })
    }
    await page.keyboard.press('Escape')
    assert.equal(await chooser.count(), 0)
    assert.equal(await clock.evaluate((el) => el === el.ownerDocument.activeElement), true)
    await clock.press('Enter')
    await chooser.getByRole('button', { name: /第二编辑组/ }).click()
    await page.waitForURL(
      (url) => url.hash.includes('team=' + second.id) && url.hash.includes('item=' + secondId),
    )
    await page.goto(original)
    await page.locator('[data-plan-id="' + secondId + '"] button').click()
    await page.waitForURL((url) => url.hash.includes('item=' + secondId))
    const employee = await activateTeamEmployee(f.json, first, f.endpoint)
    f.closePeers(() => employee.peer.stop())
    const root = '/api/teams/' + first.id
    await f.json('PUT', root + '/resources/' + firstId + '/enabled', {
      enabled: true,
      timezone: 'Asia/Tokyo',
    })
    const scheduleUrl = root + '/plans/' + firstId + '/schedule'
    assert.equal((await f.json('GET', scheduleUrl)).state, 'pending')
    await page.goto(original)
    await originalCard.getByText(/正在等待调度服务应用配置/).waitFor()
    assert.equal(await originalCard.locator('time').count(), 0)
    const otherSchedule = await f.json(
      'GET',
      '/api/teams/' + second.id + '/plans/' + secondId + '/schedule',
    )
    const refreshStarted = Promise.withResolvers()
    const releaseRefresh = Promise.withResolvers()
    let holdRefresh = false
    await page.route(f.base + scheduleUrl, async (route) => {
      if (!holdRefresh) {
        await route.fulfill({ json: otherSchedule })
        return
      }
      refreshStarted.resolve()
      await releaseRefresh.promise
      await route.continue().catch(() => {})
    })
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      const retry = originalCard.getByRole('button', { name: '重试读取调度状态' })
      await originalCard.getByText(/暂时无法核对下一次触发时间/).waitFor()
      await retry.waitFor()
      assert.equal(await originalCard.locator('time').count(), 0)
      // Switch the existing route directly so an automatic refresh cannot slip through.
      holdRefresh = true
      const { workspace } = await f.json('GET', '/api/session')
      await f.ctx.database.transaction((client) =>
        appendWorkbenchChange(client, workspace.id, { kind: 'workChanged' }),
      )
      await refreshStarted.promise
      assert.equal(await retry.count(), 1)
      assert.equal(await originalCard.locator('time').count(), 0)
      await retry.press('Enter')
    } finally {
      releaseRefresh.resolve()
      await page.unroute(f.base + scheduleUrl)
    }
    await originalCard.getByText(/正在等待调度服务应用配置/).waitFor()
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    f.closePeers(() => worker.close())
    const schedule = await until(
      () => f.json('GET', scheduleUrl),
      (s) => s.state === 'scheduled',
      'the confirmed next occurrence',
    )
    await originalCard.getByText('每天 09:30 · Asia/Tokyo', { exact: true }).waitFor()
    await originalCard.locator('time[datetime="' + schedule.nextAt + '"]').waitFor()
    const background = '/api/background-control'
    async function changeBackground(action) {
      const { version } = await f.json('GET', background)
      await f.json('POST', background, {
        action,
        expectedVersion: version,
        requestId: randomUUID(),
      })
    }
    await clock.click()
    const scheduledPlan = chooser.getByRole('button', { name: /第一编辑组/ })
    const pausedPlan = chooser.getByRole('button', { name: /第二编辑组/ })
    await changeBackground('pause')
    await originalCard.getByText(/后台工作已暂停/).waitFor()
    assert.equal(await originalCard.locator('time').count(), 0)
    await scheduledPlan.getByText(/后台工作已暂停/).waitFor()
    assert.match(await clock.getAttribute('title'), /后台工作已暂停/)
    assert.doesNotMatch(await pausedPlan.innerText(), /后台工作已暂停/)
    await changeBackground('resume')
    await originalCard.locator('time').waitFor()
    assert.doesNotMatch(await scheduledPlan.innerText(), /后台工作已暂停/)
    assert.doesNotMatch(await clock.getAttribute('title'), /后台工作已暂停/)
    await page.keyboard.press('Escape')
    const changeFirstTeam = (action, expectedRevision) =>
      f.json('POST', root + '/lifecycle', { requestId: randomUUID(), action, expectedRevision })
    const singleClock = page.getByRole('button', { name: '查看持续计划（1）' })
    const listClock = page.getByRole('button', { name: '查看持续计划（2）' })
    await clock.press('Enter')
    await scheduledPlan.focus()
    await changeFirstTeam('archive', 0)
    await singleClock.waitFor()
    assert.equal(await chooser.count(), 0)
    const focusAfterArchive = await singleClock.evaluate(
      (button) => button === button.ownerDocument.activeElement,
    )
    await changeFirstTeam('restore', 1)
    await listClock.waitFor()
    assert.equal(await chooser.count(), 0, 'restoring a team does not reopen the plan list')
    assert.equal(focusAfterArchive, true, 'focus returns to the clock when its list closes')

    const pressed = await pressMouseOn(page, clock)
    try {
      await changeFirstTeam('archive', 2)
      await originalCard.getByText(/团队已归档/).waitFor()
      await singleClock.waitFor()
      assert.equal(
        await clock.evaluate(
          (button, { x, y }) => button.contains(button.ownerDocument.elementFromPoint(x, y)),
          { x: pressed.clientX, y: pressed.clientY },
        ),
        true,
        'the pointer still reaches the clock after the list changes',
      )
    } finally {
      await page.mouse.up()
    }
    assert.equal(await page.evaluate(() => globalThis.location.href), original)
    assert.equal(await originalCard.locator('time').count(), 0)

    await changeFirstTeam('restore', 3)
    await listClock.focus()
    await page.keyboard.down('Space')
    try {
      await changeFirstTeam('archive', 4)
      await singleClock.waitFor()
    } finally {
      await page.keyboard.up('Space')
    }
    assert.equal(await page.evaluate(() => globalThis.location.href), original)
    assert.equal(await singleClock.evaluate((el) => el === el.ownerDocument.activeElement), true)
    await page.keyboard.press('Enter')
    await page.waitForURL((url) => url.hash.includes('item=' + secondId))
    const secondPlan = await f.json('GET', '/api/work/plans/' + secondId)
    await f.json('POST', '/api/teams/' + second.id + '/plans/' + secondId + '/archive', {
      requestId: randomUUID(),
      action: 'archive',
      expectedArchiveRevision: secondPlan.archiveRevision,
      expectedVersionId: secondPlan.versionId,
      expectedAssigneeRevision: secondPlan.assigneeRevision ?? 0,
      expectedTimezone: secondPlan.timezone,
    })
    await page.goto(original, { waitUntil: 'domcontentloaded' })
    const archivedCard = page.locator('[data-plan-id="' + secondId + '"]')
    await archivedCard.getByText('已归档', { exact: true }).first().waitFor()
    assert.equal(await clock.count(), 0)
    await archivedCard.getByRole('button').click()
    await page.waitForURL(
      (url) => url.hash.includes('item=' + secondId) && url.hash.includes('archived=yes'),
    )
    await page.getByRole('heading', { name: '定时简报', exact: true }).waitFor()
    await page.goto(f.base + '/#conversation=' + other.id)
    await page.locator('[data-conversation-session="' + other.id + '"]').waitFor()
    assert.equal(await clock.count(), 0)
    assert.equal(await page.locator('[data-plan-id]').count(), 0)
    await changeFirstTeam('restore', 5)
    await f.json('PUT', root + '/resources/' + firstId + '/enabled', { enabled: false })
    const placePath = '/conversations/' + id + '/context'
    async function chooseTeam(teamId) {
      return f.json('POST', placePath, {
        requestId: randomUUID(),
        expectedRevision: (await f.json('GET', placePath)).revision,
        change: { kind: 'team', teamId },
      })
    }
    const action = '/conversations/' + id + '/messages/' + message.id + '/plans/' + firstId
    assert.equal((await f.api('GET', action)).status, 409)
    await chooseTeam(first.id)
    const review = await f.json('GET', action)
    assert.equal(review.enabled, false)
    assert.equal(review.expression, '30 9 * * *')
    assert.equal((await f.api('GET', action + '?asEmployee=' + employee.employee.id)).status, 403)
    assert.equal((await f.api('GET', action.replace(message.id, randomUUID()))).status, 404)
    await chooseTeam(second.id)
    assert.equal(
      (
        await f.api('POST', action, {
          action: 'enable',
          requestId: randomUUID(),
          stateDigest: review.stateDigest,
        })
      ).status,
      409,
    )
    await chooseTeam(first.id)

    await page.goto(original, { waitUntil: 'domcontentloaded' })
    const manager = originalCard.getByRole('button', {
      name: '管理持续计划 · 定时简报',
      exact: true,
    })
    const dialog = page.getByRole('dialog', { name: '管理持续计划', exact: true })
    const posts = []
    let lookup = 0
    await page.route(f.base + action, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      posts.push(route.request().postDataJSON())
      if (posts.length > 1) return route.continue()
      const result = await route.fetch()
      assert.ok(result.ok(), await result.text())
      await result.dispose()
      return route.abort('connectionreset')
    })
    await page.route(f.base + action + '/requests/*', async (route) => {
      lookup++
      return route.continue()
    })
    async function manage() {
      await manager.click()
      await dialog.waitFor()
    }
    await manage()
    await dialog.getByRole('button', { name: '启用计划', exact: true }).click()
    assert.equal(
      (await f.json('GET', action)).enabled,
      false,
      'the review button only opens the review',
    )
    const enable = dialog.getByRole('button', { name: '确认启用', exact: true })
    await enable.click()
    await dialog.getByRole('alert').waitFor()
    await enable.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(lookup, 1)
    assert.equal(posts.length, 1)
    await originalCard.locator('[data-plan-action="enable"]').waitFor()
    await manage()
    await dialog.getByRole('button', { name: '修改日程', exact: true }).click()
    await dialog.getByRole('combobox').selectOption('1')
    await dialog.locator('input[type="time"]').fill('11:20')
    await dialog.getByLabel('时区').fill('UTC')
    assert.equal(
      (await f.json('GET', action)).expression,
      '30 9 * * *',
      'reviewing an edit does not change the plan',
    )
    await dialog.getByRole('button', { name: '保存日程', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await originalCard.locator('[data-plan-action="schedule"]').waitFor()
    const changed = await f.json('GET', '/api/work/plans/' + firstId)
    assert.deepEqual([changed.schedule, changed.timezone], ['20 11 * * 1', 'UTC'])
    const next = await until(
      () => f.json('GET', scheduleUrl),
      (v) => v.state === 'scheduled' && v.timezone === 'UTC',
      'the edited schedule applied',
    )
    assert.equal(new Date(next.nextAt).getUTCDay(), 1)
    assert.equal(new Date(next.nextAt).toISOString().slice(11, 16), '11:20')
    await manage()
    await dialog.getByRole('button', { name: '暂停后续触发', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await originalCard.locator('[data-plan-action="pause"]').waitFor()
    const summary = await f.json('GET', action)
    assert.deepEqual(
      [summary.enabled, summary.expression, summary.timezone],
      [false, '20 11 * * 1', 'UTC'],
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await originalCard.locator('[data-plan-action="pause"]').waitFor()
    assert.equal(posts.length, 3)
    assert.equal((await f.json('POST', action, posts[0])).action, 'enable')
    assert.equal((await f.json('GET', action)).enabled, false)
  },
)
