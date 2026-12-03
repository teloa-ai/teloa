import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { until } from './compose-project.mjs'

export async function checkConversationInsights({ f, page, path, chat, other, prompt, evidence }) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const tab = (name) => page.getByRole('tab', { name, exact: true })
  const metric = (name) => page.getByRole('dialog', { name, exact: true })
  const screenshot = async (name) => {
    if (evidence)
      await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' })
  }
  const rawReads = []
  page.on('request', (req) => {
    if (/context-inspection\?view=(activity|panel)/u.test(req.url())) rawReads.push(req.url())
  })
  for (const [name, detail] of [
    ['会话统计', '模型用时'],
    ['Token 用量', '未缓存输入'],
    ['上下文', '工具定义'],
  ]) {
    await button(name).click()
    const dialog = metric(name)
    await dialog.getByText(detail, { exact: true }).waitFor()
    if (name === 'Token 用量') await dialog.getByText('54 tok', { exact: true }).waitFor()
    await screenshot(
      'desktop-' +
        { 会话统计: 'session-metrics', 'Token 用量': 'token-usage', 上下文: 'context-meter' }[name],
    )
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }
  assert.equal(rawReads.length, 0)
  const second = await f.json('POST', path + '/messages', {
    requestId: randomUUID(),
    text: '给出分页样例。',
  })
  await until(
    () => f.json('GET', '/executions/' + second.executionId),
    (v) => ['completed', 'failed', 'needs-review'].includes(v.state),
    'second native turn',
  ).then((v) => assert.equal(v.state, 'completed', v.reviewReason))
  await button('工具侧栏').click()
  const sidebar = page.getByRole('complementary', { name: '工具侧栏', exact: true })
  await sidebar.getByRole('button', { name: '会话数据诊断', exact: true }).click()
  const inspector = sidebar.locator('[data-sidebar-diagnostics]')
  const chip = sidebar.getByRole('tab', { name: '会话数据诊断', selected: true })
  assert.ok(
    await chip
      .locator('[data-dockkit-tab-title]')
      .evaluate((title) => title.scrollWidth <= title.clientWidth + 1),
  )
  const event = inspector.locator('summary').filter({ hasText: 'user/message' }).first()
  await event.click()
  await inspector.locator('pre:visible').filter({ hasText: prompt }).first().waitFor()
  await inspector.getByRole('button', { name: '按轮次查看' }).click()
  await inspector
    .locator('summary')
    .filter({ hasText: /^第 2 轮$/ })
    .waitFor()
  if (evidence)
    await sidebar.screenshot({ path: join(evidence, 'sidebar-session-diagnostics.png') })
  await inspector.getByRole('button', { name: '平台事件', exact: true }).click()
  const runs = inspector.locator('details > summary')
  await runs.first().click()
  await inspector.getByText('messageCommitted', { exact: true }).first().waitFor()
  await sidebar.getByRole('button', { name: '收起工具侧栏', exact: true }).click()
  const desktopNav = page.getByRole('navigation', { name: '轮次导航' })
  await desktopNav.waitFor()
  const [firstMark, secondMark] = await desktopNav.locator('button').evaluateAll((nodes) =>
    nodes.map((el) => {
      const { top, bottom } = el.getBoundingClientRect()
      return { top, bottom }
    }),
  )
  assert.ok(firstMark.bottom <= secondMark.top + 1, 'adjacent turns have separate hit targets')
  const draft = page.locator('[data-composer-card] [data-composer-input]')
  await draft.fill('保留这份草稿')
  await tab('轨迹').click()
  const timeline = page.getByRole('region', { name: '轨迹时间线' })
  await timeline.waitFor()
  const search = page.getByRole('searchbox', { name: '搜索轨迹' })
  await search.fill('inspection.txt')
  const row = page
    .locator('[data-trajectory-row-key]')
    .filter({ hasText: 'inspection.txt' })
    .first()
  await row.click()
  await page.getByRole('button', { name: '关闭详情' }).waitFor()
  await screenshot('desktop-trajectory')
  await button('关闭详情').click()
  await search.fill('')
  await tab('统计').click()
  const table = page.getByRole('table', { name: '统计' })
  await table.waitFor()
  await table.getByText('给出分页样例。', { exact: true }).first().waitFor()
  const firstTurn = table.getByRole('button', { name: '展开或折叠第 1 轮' })
  await firstTurn.click()
  const step = table.getByRole('button', { name: '展开或折叠第 1 步的工具详情' }).first()
  await step.click()
  await table.getByText('read', { exact: true }).first().waitFor()
  for (const name of ['显示合计行', '显示事件行（含压缩）', '显示上下文增量']) {
    const control = page.getByRole('switch', { name })
    await control.click({ timeout: 4000 })
    assert.equal(await control.getAttribute('aria-checked'), 'true')
  }
  await tab('累计').click()
  assert.equal(await tab('累计').getAttribute('aria-selected'), 'true')
  await screenshot('desktop-statistics')
  await tab('对话').click()
  assert.equal(await draft.innerText(), '保留这份草稿')
  const nav = page.getByRole('navigation', { name: '轮次导航' })
  const first = nav.getByRole('button', { name: '跳到第 1 轮' })
  const scroll = page.locator('[data-conversation-scroll]').first()
  const topGap = () =>
    scroll.evaluate(
      (el) =>
        el.querySelector('[data-message-body]').getBoundingClientRect().top -
        el.getBoundingClientRect().top,
    )
  const bottomGap = () =>
    scroll.evaluate((el) => {
      const actions = Array.from(el.querySelectorAll('[data-message-id] [data-clock="end"]')).at(-1)
      return (
        el.querySelector('[data-composer-card]').getBoundingClientRect().top -
        actions.getBoundingClientRect().bottom
      )
    })
  const toBottom = () =>
    scroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
  await toBottom()
  assert.ok((await bottomGap()) >= 19, 'the last reply toolbar clears the desktop composer')
  const inputHeight = await draft.evaluate((el) => el.offsetHeight)
  await draft.fill('第一行\n第二行\n第三行\n第四行')
  await until(
    () => draft.evaluate((el) => el.offsetHeight),
    (height) => height > inputHeight,
    'multiline draft expanded',
  )
  await until(bottomGap, (gap) => gap >= 19, 'the last reply clears the expanded composer')
  const before = await scroll.evaluate((el) => el.scrollTop)
  await first.hover({ timeout: 3000 })
  await nav.getByRole('tooltip').getByText(prompt, { exact: true }).waitFor()
  await nav.getByRole('tooltip').getByText('读取完成', { exact: true }).waitFor()
  await screenshot('desktop-turn-navigation')
  await first.click()
  assert.ok((await topGap()) >= 23, 'the first prompt clears the tab strip after a rail jump')
  await draft.fill('保留这份草稿')
  await until(
    () => draft.evaluate((el) => el.offsetHeight),
    (height) => height === inputHeight,
    'draft shrank while reading history',
  )
  assert.ok((await topGap()) >= 23, 'resizing the composer keeps the reader at the first prompt')
  assert.ok(
    before > (await scroll.evaluate((el) => el.scrollTop)),
    'jump scrolls to the earlier prompt',
  )
  await nav.getByRole('button', { name: '跳到第 2 轮' }).focus()
  await nav.getByRole('tooltip').getByText('给出分页样例。', { exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await toBottom()
  assert.ok((await bottomGap()) >= 15, 'the last reply toolbar clears the narrow composer')
  const mobile = page.getByRole('combobox', { name: '轮次导航' })
  await mobile.selectOption('1')
  assert.ok((await topGap()) >= 15, 'the first prompt clears the tab strip on a narrow screen')
  await tab('统计').click()
  await table.waitFor()
  assert.equal(
    await page.getByRole('switch', { name: '显示合计行' }).getAttribute('aria-checked'),
    'true',
  )
  await tab('最新').click()
  assert.equal(await tab('最新').getAttribute('aria-selected'), 'true')
  await screenshot('mobile-statistics')
  assert.ok(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
    ),
  )
  await page.evaluate((id) => {
    globalThis.location.hash = 'conversation=' + id
  }, other.id)
  await page.getByRole('tab', { name: '轨迹' }).click()
  await page.getByText('这段对话还没有执行记录。', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-trajectory-row-key]').count(), 0)
  await page.goto(f.base + '/#conversation=' + chat.id)
}
