import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'the material reader follows recorded editions back to original messages and work, including after withdrawal',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const staff = await f.staff('资料引用核对组')
    const write = (body) =>
      f.json('POST', '/api/materials', {
        requestId: randomUUID(),
        source: { kind: 'authored' },
        format: 'text',
        title: '交接手册',
        body,
      })
    const first = await write('周一使用的手册'),
      other = await write('同名但独立的手册')
    const usage = (id, section) => '/api/material-library/' + id + '/usage?section=' + section
    assert.equal((await f.api('GET', usage(first.documentId, 'conversations'))).status, 200)
    const root = '/api/teams/' + staff.team.id + '/materials/' + first.documentId
    await f.json('PUT', root + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: true },
    })
    const grant = root + '/employees/' + staff.employee.id
    await f.json('PUT', grant, { expectedRevision: 0, access: 'read' })
    const chat = await f.open(staff),
      { reply } = await f.send(chat.id, 'read source')
    await f.send(chat.id, '交接手册') // A title in free text never creates a citation.
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: {
        title: '核对资料引用',
        goal: '按当时版本交接',
        employeeIds: [staff.employee.id],
      },
    })
    const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: staff.employee.id,
      title: '核对周一的手册',
      goal: '核对原稿',
      criteria: '记录结果',
    })
    const taskPath = '/api/teams/' + staff.team.id + '/assignments/' + task.taskId + '/materials'
    const ref = { documentId: first.documentId, version: 1, digest: first.digest }
    await f.json('PUT', taskPath, { ...ref, active: true, expectedRevision: 0 })
    const group = await f.json('POST', '/api/groups', {
      requestId: randomUUID(),
      name: '手册交接群',
      employeeIds: [staff.employee.id],
    })
    const groupRoot = '/api/groups/' + group.id
    const post = (body, attachments = []) =>
      f.json('POST', groupRoot + '/messages', { requestId: randomUUID(), body, attachments })
    const shares = [{ documentId: first.documentId, version: 1 }]
    await post('第一次交接', shares)
    const latest = await post('第二次交接', shares)
    const attachments = (await f.json('GET', groupRoot + '/messages')).messages.flatMap(
      (m) => m.attachments,
    )
    for (let i = 0; i < 41; i++) await post('后来的普通消息 ' + i)
    await f.json('POST', '/api/materials/' + first.documentId + '/versions', {
      requestId: randomUUID(),
      expectedVersion: 1,
      format: 'text',
      title: '交接手册',
      body: '周二修订的手册',
    })
    const conversations = usage(first.documentId, 'conversations'),
      work = usage(first.documentId, 'work')
    const messages = await f.json('GET', conversations)
    assert.equal(messages.total, 1)
    assert.deepEqual(
      messages.items.map(({ targetId, version, messageId }) => [targetId, version, messageId]),
      [[chat.id, 1, reply.id]],
    )
    const targets = await f.json('GET', work),
      byKind = new Map(targets.items.map((row) => [row.kind, row]))
    assert.equal(targets.total, 3) // The containing project has no direct reference.
    assert.equal(byKind.get('employee').version, 2)
    assert.equal(byKind.get('task').targetId, task.taskId)
    assert.equal(byKind.get('task').version, 1)
    assert.deepEqual(
      [byKind.get('group').targetId, byKind.get('group').messageId, byKind.get('group').count],
      [group.id, latest.id, 2],
    )
    const seen = new Set()
    let next = null
    do {
      const page = await f.json(
        'GET',
        work + '&limit=1' + (next ? '&cursor=' + encodeURIComponent(next) : ''),
      )
      assert.equal(page.total, 3)
      assert.equal(seen.has(page.items[0].id), false)
      seen.add(page.items[0].id)
      next = page.next
    } while (next)
    assert.equal(seen.size, 3)
    const cursor = encodeURIComponent((await f.json('GET', work + '&limit=1')).next)
    assert.equal(
      (await f.api('GET', usage(other.documentId, 'work') + '&cursor=' + cursor)).status,
      400,
    )
    assert.equal((await f.api('GET', conversations + '&cursor=' + cursor)).status, 400)
    assert.equal((await f.json('GET', usage(other.documentId, 'conversations'))).total, 0)
    assert.equal((await f.json('GET', usage(other.documentId, 'work'))).total, 0)
    assert.equal((await f.api('GET', work + '&asEmployee=' + staff.employee.id)).status, 403)
    assert.equal((await f.api('GET', work, undefined, '')).status, 401)
    assert.equal((await f.api('GET', usage(randomUUID(), 'work'))).status, 404)
    await staff.stop()
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    await context.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    const reader = f.base + '/#materials?id=' + first.documentId + '&version=2'
    await page.goto(reader)
    const panel = page.locator('[data-material-usage]')
    const info = page.getByRole('button', { name: '页面信息', exact: true })
    const workQuery = (url) =>
      url.pathname === '/api/material-library/' + first.documentId + '/usage' &&
      url.searchParams.get('section') === 'work'
    // Background changes can refresh the reader while the user is looking at the error.
    // Recover the service on the actual retry click, so the button still has a failure to retry.
    await page.evaluate(() => {
      globalThis.document.addEventListener(
        'click',
        (event) => {
          if (
            event.isTrusted &&
            event.target.closest?.('[data-material-usage] [role="alert"] button')
          )
            globalThis.document.documentElement.dataset.materialRetry = 'requested'
        },
        true,
      )
    })
    await page.route(workQuery, async (route) => {
      if (
        await page.evaluate(
          () => globalThis.document.documentElement.dataset.materialRetry === 'requested',
        )
      )
        return route.continue()
      await route.fulfill({ status: 503, json: { error: 'fixture_temporarily_unavailable' } })
    })
    const show = () => panel.getByRole('heading', { name: '关联工作' }).waitFor()
    await info.focus()
    await info.press('Enter')
    await show()
    const retry = panel.getByRole('alert').getByRole('button')
    await retry.waitFor()
    assert.equal(await panel.getByText('尚无直接关联的工作。').count(), 0)
    await retry.click()
    const taskButton = panel.getByRole('button', { name: '核对周一的手册' })
    await taskButton.waitFor()
    await page.unroute(workQuery)
    await taskButton.focus()
    await taskButton.press('Enter')
    await page.waitForURL('**/#tasks?*item=' + task.taskId + '*')
    await page.getByRole('heading', { name: '核对周一的手册' }).first().waitFor()
    await page.goBack()
    await show()
    await panel.getByRole('button', { name: '手册交接群' }).click()
    const anchor = page.locator('[data-group-message="' + latest.id + '"]')
    await anchor.waitFor()
    await page.waitForFunction(
      (id) => globalThis.document.activeElement?.getAttribute('data-group-message') === id,
      latest.id,
    )
    // A workbench notification refreshes the historical page while the original message has focus.
    await anchor.focus()
    const historicalRead = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return (
        url.pathname === groupRoot + '/messages' &&
        url.searchParams.get('throughMessage') === latest.id
      )
    })
    await post('新的普通群消息')
    await historicalRead
    await page.waitForFunction(
      (id) => globalThis.document.activeElement?.getAttribute('data-group-message') === id,
      latest.id,
      { timeout: 5000 },
    )
    const scopePicker = page.getByRole('combobox', { name: '查看范围' })
    await scopePicker.focus()
    const nextHistoricalRead = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return (
        url.pathname === groupRoot + '/messages' &&
        url.searchParams.get('throughMessage') === latest.id
      )
    })
    await post('继续查看范围设置')
    await nextHistoricalRead
    await anchor.waitFor()
    assert.ok(await scopePicker.evaluate((el) => el === globalThis.document.activeElement))
    await page.reload()
    await anchor.waitFor()
    await page.goBack()
    await show()
    await page.reload()
    await show()
    const output = resolve('.runtime/material-usage-evidence')
    await mkdir(output, { recursive: true })
    await panel.getByRole('button', { name: '手册交接群' }).waitFor()
    const desktopWidth = (await panel.boundingBox()).width
    await panel.screenshot({ path: output + '/desktop.png', animations: 'disabled' })
    await page.setViewportSize({ width: 390, height: 844 })
    await panel.screenshot({ path: output + '/narrow.png', animations: 'disabled' })
    await writeFile(
      output + '/source.json',
      JSON.stringify({
        widths: { desktop: desktopWidth, narrow: (await panel.boundingBox()).width },
        items: messages.items,
        related: targets.items,
      }),
    )
    assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await panel.getByRole('button', { name: 'read source', exact: true }).click()
    await page.waitForURL('**/*message=' + reply.id + '*')
    await page.locator('[data-message-id="' + reply.id + '"]').waitFor()
    await page.goBack()
    await show()
    await f.json('PUT', grant, { expectedRevision: 1, access: 'none' })
    await panel.getByRole('button', { name: '刷新引用记录' }).click()
    await panel.getByText('未找到此资料的会话引用。').waitFor()
    assert.equal(
      await panel.getByRole('button', { name: staff.employee.name, exact: true }).count(),
      0,
    )
    assert.equal((await f.json('GET', conversations)).total, 0)
    for (const a of attachments) await f.json('DELETE', groupRoot + '/attachments/' + a.id)
    await f.json('PUT', taskPath, { ...ref, active: false, expectedRevision: 1 })
    assert.equal((await f.json('GET', work)).total, 0)
    await page.keyboard.press('Escape')
    assert.equal(
      await page
        .getByRole('button', { name: '页面信息', exact: true })
        .evaluate((button) => button === globalThis.document.activeElement),
      true,
    )
  },
)
