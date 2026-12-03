import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

const title = '发布前的核对'
const firstAnswer = '已经核对了第一份清单。'
const secondAnswer = '第二轮的结论只留在原会话。'
const directory = '/api/work/conversations'

async function send(f, conversation, text) {
  const path = '/conversations/' + conversation + '/messages'
  const run = await f.json('POST', path, { text, requestId: randomUUID() })
  return until(
    () => f.json('GET', path),
    (data) =>
      data.latestExecution?.id === run.executionId && data.latestExecution.state === 'completed',
    'confirmed reply',
  )
}
function report(turn, ordinal, usage) {
  const attemptId = randomUUID(),
    at = new Date().toISOString()
  turn.onModelAttempt({
    phase: 'started',
    attemptId,
    ordinal,
    model: 'fixture-model',
    provider: 'fixture',
    at,
  })
  turn.onModelAttempt({
    phase: 'finished',
    attemptId,
    status: 'completed',
    actualModel: 'test-model',
    usage,
    at,
  })
}
async function picture(pageOrElement, name) {
  if (process.env.TELOA_UI_EVIDENCE)
    await pageOrElement.screenshot({
      path: resolve(process.env.TELOA_UI_EVIDENCE, name + '.png'),
      animations: 'disabled',
    })
}

async function actionStyles(row) {
  return row.getByRole('button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const icon = button.querySelector('svg')
      const box = button.getBoundingClientRect()
      const view = button.ownerDocument.defaultView
      let shown = true
      for (let node = button; node; node = node.parentElement)
        if (Number(view.getComputedStyle(node).opacity) === 0) shown = false
      return {
        name: button.getAttribute('aria-label') || button.title,
        height: box.height,
        icon: icon?.getBoundingClientRect().width,
        color: view.getComputedStyle(button).color,
        visible: shown && box.left >= 0 && box.right <= view.innerWidth,
      }
    }),
  )
}

test(
  'Firefox branches from a measured reply and organizes compact history with mouse, keyboard and a narrow menu',
  { timeout: 155000 },
  async (t) => {
    let ordinal = 0
    const working = Promise.withResolvers()
    t.after(() => working.resolve())
    const f = await pairedEnvironments(t, (turn) => {
      if (++ordinal === 1) {
        report(turn, 1, { input: 12000, output: 120, cacheRead: 6000 })
        report(turn, 2, { input: 7600, output: 80, cacheRead: 5000 })
        return firstAnswer
      }
      if (ordinal === 2) {
        report(turn, 1, { input: 10, output: 5 })
        report(turn, 2, null)
        return secondAnswer
      }
      if (turn.text.includes('等待目录状态验收')) return working.promise.then(() => '已完成。')
      return '已收到。'
    })
    const source = f.conversation.id
    await send(f, source, title)
    const history = await send(f, source, '再核对第二份')
    const [input, reply, , last] = history.messages
    assert.deepEqual(reply.turnUsage, {
      input: 19600,
      output: 200,
      cacheRead: 11000,
      models: ['test-model'],
    })
    assert.ok(!input.turnUsage && !last.turnUsage)
    const newer = await f.json('POST', '/conversations', {})
    await send(f, newer.id, '新一轮安排')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'zh-CN',
      colorScheme: 'dark',
      viewport: { width: 1400, height: 900 },
    })
    page.setDefaultTimeout(10000)
    const faults = []
    page.on('pageerror', (e) => faults.push(e.message))
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await openWorkbenchPage(page, f.base + '/#conversation=' + source, 'signed-in')
    const row = page.locator('[data-session-id="' + source + '"]')
    const open = row.locator(':scope > button')
    await open.hover()
    const preview = page.getByRole('tooltip').filter({ hasText: title })
    await preview.getByText('空闲', { exact: true }).waitFor()
    await preview.getByText(f.personal.directory, { exact: true }).waitFor()
    assert.notEqual(
      await preview.evaluate(
        (el) => el.ownerDocument.defaultView.getComputedStyle(el).backgroundColor,
      ),
      'rgba(0, 0, 0, 0)',
    )
    await picture(page, 'conversation-history-preview')
    const card = await preview.boundingBox(),
      item = await row.boundingBox()
    assert.ok(card.x >= item.x + item.width && card.x + card.width <= 1400)
    assert.ok(item.height <= 42, 'private conversation fits on one compact line')
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    await row.getByRole('button', { name: '置顶 · ' + title, exact: true }).click()
    const pageOne = () => f.json('GET', directory + '?kind=assistant&limit=1')
    const pinned = await until(
      pageOne,
      (p) => p.items[0]?.id === source && p.items[0].pinned,
      'pinned first page',
    )
    const next = await f.json('GET', directory + '?kind=assistant&limit=1&cursor=' + pinned.next)
    assert.equal(next.items[0].id, newer.id)
    assert.equal((await f.json('GET', directory + '/' + source + '/presentation')).pinned, true)
    const recentRow = page.locator('[data-session-id="' + newer.id + '"]')
    await recentRow.hover()
    await recentRow.getByRole('button', { name: '归档会话 · 新一轮安排', exact: true }).click()
    await recentRow.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '撤销', exact: true }).click()
    await recentRow.waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await row.locator(':scope > button').waitFor()
    assert.equal(await row.getAttribute('data-pinned'), 'true')
    await open.focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await preview.getByText('空闲', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })

    const message = page.locator('[data-message-id="' + reply.id + '"]')
    const userRow = page.locator('[data-message-id="' + input.id + '"] [data-clock]')
    const replyRow = message.locator('[data-clock]')
    await page.mouse.move(0, 0)
    for (const [width, theme] of [
      [1400, 'light'],
      [390, 'dark'],
    ]) {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      const styles = [...(await actionStyles(userRow)), ...(await actionStyles(replyRow))]
      assert.ok(styles.length >= 8, 'both completed messages expose their available actions')
      const first = styles[0]
      for (const item of styles) {
        assert.ok(item.visible, item.name + ' is visible without hovering its message')
        assert.equal(item.height, first.height, item.name + ' hit area height')
        assert.equal(item.icon, first.icon, item.name + ' icon size')
        assert.equal(item.color, first.color, item.name + ' resting foreground')
      }
      for (const row of [userRow, replyRow])
        assert.match(await row.locator(':scope > :last-child').innerText(), /\d{2}:\d{2}$/)
      await picture(page.getByRole('log'), 'message-action-rows-' + width)
    }
    await page.setViewportSize({ width: 1400, height: 900 })
    await page.getByRole('button', { name: '会话目录', exact: true, expanded: false }).click()
    await message.hover()
    const usage = message.getByRole('button', { name: '本轮用量' })
    assert.match(await usage.innerText(), /19\.8K tok/u)
    await usage.click()
    const details = page.getByRole('dialog', { name: '本轮用量' })
    for (const value of [
      '19,800 tok',
      '19,600 tok',
      '8,600 tok',
      '11,000 tok',
      '200 tok',
      'test-model',
    ])
      await details.getByText(value, { exact: true }).waitFor()
    assert.notEqual(
      await details.evaluate(
        (el) => el.ownerDocument.defaultView.getComputedStyle(el).backgroundColor,
      ),
      'rgba(0, 0, 0, 0)',
    )
    await picture(page, 'conversation-reply-usage')
    await page.keyboard.press('Escape')
    await details.waitFor({ state: 'hidden' })
    assert.equal(
      await page
        .locator('[data-message-id="' + last.id + '"]')
        .getByRole('button', { name: '本轮用量' })
        .count(),
      0,
    )

    const endpoint = directory + '/' + source + '/copies'
    const fork = message.getByRole('button', { name: '在新对话中分支' })
    const dropped = f.dropNextResponse('POST', endpoint)
    const firstRequest = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url() === f.base + endpoint,
    )
    await fork.click()
    const request = (await firstRequest).postDataJSON()
    assert.equal(await dropped, 200)
    await message.getByRole('alert').waitFor()
    await fork.click()
    const receipt = await f.json('GET', endpoint + '/' + request.requestId)
    await page.waitForURL((url) => url.hash === '#conversation=' + receipt.conversationId)
    await page.getByText(firstAnswer, { exact: true }).first().waitFor()
    const copied = await f.json('GET', '/conversations/' + receipt.conversationId + '/messages')
    assert.deepEqual(
      copied.messages.map((m) => m.body),
      [title, firstAnswer],
    )
    assert.ok(copied.messages.every((m) => !m.turnUsage && !m.executionId))
    assert.equal(copied.latestExecution, null)
    assert.equal(
      (await f.json('GET', directory + '/' + receipt.conversationId + '/presentation')).title,
      title + ' (1)',
    )
    assert.deepEqual(await f.json('POST', endpoint, request), receipt)
    assert.equal(
      (await f.api('POST', endpoint, { ...request, throughMessageId: last.id })).status,
      409,
    )
    for (const anchor of [input.id, copied.messages[1].id]) {
      assert.equal(
        (await f.api('POST', endpoint, { requestId: randomUUID(), throughMessageId: anchor }))
          .status,
        404,
      )
    }
    assert.equal(
      (await f.api('POST', endpoint, { ...request, beforeMessageId: input.id })).status,
      422,
    )
    assert.equal(
      (await f.api('POST', endpoint + '?asEmployee=' + randomUUID(), request)).status,
      403,
    )
    await send(f, receipt.conversationId, '在分支中继续')
    const continued = f.turns.at(-1)
    assert.equal(continued.prior, undefined)
    assert.ok(continued.text.includes(firstAnswer) && !continued.text.includes(secondAnswer))
    assert.equal((await f.json('GET', f.root + '/messages')).messages.length, 4)

    // A preview for a different conversation follows its current execution while it stays open.
    const running = send(f, newer.id, '等待目录状态验收')
    try {
      await until(
        () => f.json('GET', '/conversations/' + newer.id + '/context'),
        (data) => data.activity === 'running',
        'running context',
      )
      await page.mouse.move(0, 0)
      await recentRow.locator(':scope > button').hover({ position: { x: 12, y: 14 } })
      const live = page.getByRole('tooltip').filter({ hasText: '新一轮安排' })
      await live.locator('[data-state="running"]').waitFor()
      working.resolve()
      await live.getByText('空闲', { exact: true }).waitFor()
    } finally {
      working.resolve()
      await running
    }

    // Touch layout keeps row actions in the management menu.
    const mobile = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      colorScheme: 'light',
      storageState: await page.context().storageState(),
    })
    mobile.setDefaultTimeout(10000)
    mobile.on('pageerror', (e) => faults.push(e.message))
    const mobileRow = mobile.locator('[data-session-id="' + source + '"]')
    const mobileOpen = mobileRow.locator(':scope > button')
    const mobilePreview = mobile.getByRole('tooltip').filter({ hasText: title })
    await openWorkbenchPage(mobile, f.base + '/#conversations', 'signed-in')
    if (!(await mobileOpen.isVisible())) await mobile.keyboard.press('Control+Alt+KeyK')
    await mobileOpen.waitFor()
    const manage = mobileRow.getByRole('button', { name: '管理「' + title + '」', exact: true })
    await manage.tap()
    const menu = mobile.getByRole('dialog', { name: '管理「' + title + '」' })
    await menu.getByRole('button', { name: '会话详情' }).tap()
    await mobilePreview.getByText('空闲', { exact: true }).waitFor()
    const mobileCard = await mobilePreview.boundingBox()
    assert.ok(mobileCard.x >= 0 && mobileCard.x + mobileCard.width <= 390)
    await mobile.keyboard.press('Escape')
    await manage.tap()
    await menu.getByRole('button', { name: '取消置顶', exact: true }).tap()
    await until(pageOne, (p) => p.items[0].id !== source, 'unpin restores recency order')
    await manage.tap()
    await menu.getByRole('button', { name: '置顶', exact: true }).tap()
    await until(pageOne, (p) => p.items[0].id === source, 'pin from the narrow menu')
    await manage.tap()
    await menu.getByRole('button', { name: '归档会话', exact: true }).tap()
    await mobileRow.waitFor({ state: 'hidden' })
    const archived = await f.json('GET', directory + '?state=archived')
    assert.equal(archived.items.find((item) => item.id === source)?.pinned, false)
    await mobile.getByRole('button', { name: '撤销', exact: true }).tap()
    await mobileOpen.waitFor()
    await picture(mobile, 'conversation-history-narrow')
    assert.ok(
      await mobile.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    )
    await mobileOpen.tap()
    const touchReply = mobile.locator('[data-message-id="' + reply.id + '"] [data-clock]')
    await touchReply.getByRole('button', { name: '本轮用量' }).waitFor()
    const touchStyles = await actionStyles(touchReply)
    assert.ok(touchStyles.every((item) => item.visible && item.height >= 36))
    await touchReply.getByRole('button', { name: '本轮用量' }).tap()
    await mobile
      .getByRole('dialog', { name: '本轮用量' })
      .getByText('19,800 tok', { exact: true })
      .waitFor()
    await mobile.keyboard.press('Escape')
    const siblings = await Promise.all(
      [1, 2].map(() =>
        f.json('POST', endpoint, { requestId: randomUUID(), throughMessageId: reply.id }),
      ),
    )
    const names = await Promise.all(
      siblings.map((branch) =>
        f.json('GET', directory + '/' + branch.conversationId + '/presentation'),
      ),
    )
    assert.deepEqual(names.map((r) => r.title).sort(), [title + ' (2)', title + ' (3)'])
    assert.deepEqual(faults, [])
  },
)
