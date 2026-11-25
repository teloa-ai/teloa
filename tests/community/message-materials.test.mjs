import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { pressDuringGroupHistoryCheck } from './pointer-fixture.mjs'

const library = '/api/material-library'
const capture = library + '/from-message'
async function scenario(t) {
  const f = await pairedEnvironments(t)
  const team = await recordTeam(f.json, '消息资料组')
  const group = await f.json('POST', '/api/groups', {
    requestId: randomUUID(),
    name: '消息资料群',
    employeeIds: [team.employees[0].id],
  })
  const body = '私有说明\n保留的选段🙂\n其余说明'
  const msg = await f.json('POST', '/api/groups/' + group.id + '/messages', {
    requestId: randomUUID(),
    body,
    attachments: [],
  })
  const personal = await f.json('POST', f.root + '/messages', {
    requestId: randomUUID(),
    text: body,
  })
  const dest = await f.json('POST', library + '/changes', {
    requestId: randomUUID(),
    expectedRevision: 0,
    change: { kind: 'createFolder', parent: null, name: '值班手册' },
  })
  const passage = '保留的选段🙂'
  const command = {
    requestId: randomUUID(),
    title: '一段值班说明',
    body: passage,
    origin: {
      kind: 'group',
      parentId: group.id,
      messageId: msg.id,
      digest: createHash('sha256').update(body).digest('hex'),
      start: body.indexOf(passage),
      end: body.indexOf(passage) + passage.length,
    },
    folder: dest.folderId,
    directoryRevision: dest.revision,
  }
  return { ...f, team, group, msg, personal, body, command }
}

test(
  'one explicitly saved passage gets an independent private version and a separately authorized original',
  { timeout: 90000 },
  async (t) => {
    const f = await scenario(t)
    const { api, json, command, group, team, body, personal, conversation } = f
    const before = await json('GET', library + '/items?view=space')
    for (const [input, status] of [
      [{ ...command, body: '从未选择的其他文字' }, 409],
      [{ ...command, origin: { ...command.origin, end: command.origin.end + 1 } }, 409],
      [{ ...command, origin: { ...command.origin, parentId: randomUUID() } }, 404],
      [{ ...command, origin: { ...command.origin, digest: '0'.repeat(64) } }, 409],
      [{ ...command, folder: randomUUID() }, 404],
      [{ ...command, directoryRevision: 0 }, 409],
    ])
      assert.equal(
        (await api('POST', capture, { ...input, requestId: randomUUID() })).status,
        status,
      )
    assert.equal((await json('GET', library + '/items?view=space')).total, before.total)
    assert.equal((await api('POST', capture, command, '')).status, 401)
    assert.equal(
      (await api('POST', capture + '?asEmployee=' + team.employees[0].id, command)).status,
      403,
    )
    const [a, b] = await Promise.all([
      json('POST', capture, command),
      json('POST', capture, command),
    ])
    assert.deepEqual(a, b)
    assert.equal(a.version, 1)
    assert.equal((await api('POST', capture, { ...command, title: '另一标题' })).status, 409)
    const page = await json('GET', library + '/items?view=space&folder=' + command.folder)
    assert.deepEqual(
      page.items.map((r) => r.id),
      [a.documentId],
    )
    assert.equal(
      (await json('GET', '/api/materials/' + a.documentId + '/versions/1')).body,
      command.body,
    )
    const original = library + '/' + a.documentId + '/original-message'
    assert.equal((await json('GET', original)).body, body)
    assert.equal((await api('GET', original + '?employee=' + team.employees[0].id)).status, 403)
    const teamLibrary = '/api/teams/' + team.id + '/materials'
    assert.equal(
      (await json('GET', teamLibrary)).items.some((m) => m.documentId === a.documentId),
      false,
    )
    await json('PUT', teamLibrary + '/' + a.documentId + '/use', {
      expectedRevision: 0,
      use: { mode: 'fixed', version: 1, searchable: true },
    })
    const shared = (await json('GET', teamLibrary)).items.find((m) => m.documentId === a.documentId)
    assert.equal(shared.title, command.title)
    assert.ok(!JSON.stringify(shared).includes(group.id))
    const p = await json('POST', capture, {
      ...command,
      requestId: randomUUID(),
      folder: null,
      origin: {
        ...command.origin,
        kind: 'conversation',
        parentId: conversation.id,
        messageId: personal.inputMessageId,
      },
    })
    assert.notEqual(p.documentId, a.documentId)
    assert.equal(
      (await json('GET', library + '/' + p.documentId + '/original-message')).messageId,
      personal.inputMessageId,
    )
    await f.ctx.database.pool.query('UPDATE discussion_messages SET body=$2 WHERE id=$1', [
      f.msg.id,
      '来源内容发生变化',
    ])
    assert.equal((await api('GET', original)).status, 409)
    assert.deepEqual(await json('POST', capture, command), a)
    assert.equal(
      (await json('GET', '/api/materials/' + a.documentId + '/versions/1')).body,
      command.body,
    )
  },
)

test(
  'Firefox saves a selection in its folder, recovers the lost response and reopens the exact original message',
  { timeout: 90000 },
  async (t) => {
    const f = await scenario(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 850 } })
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const groupUrl = f.base + '/#groups?group=' + f.group.id
    const row = page.locator('[data-group-message="' + f.msg.id + '"]')
    const openSave = () => row.getByRole('button', { name: '存成资料', exact: true }).click()
    const panel = page.getByRole('dialog', { name: '存成资料', exact: true })
    const attempts = []
    await page.route('**' + capture, async (route) => {
      attempts.push(route.request().postDataJSON())
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      return attempts.length === 1
        ? route.fulfill({ status: 503, json: { error: 'response_was_lost' } })
        : route.fulfill({ response })
    })
    await page.goto(groupUrl)
    await openSave()
    await panel.getByRole('textbox').first().fill(f.command.title)
    await panel.getByLabel('原消息（可选取一段）').evaluate((field, span) => {
      field.focus()
      field.setSelectionRange(span.start, span.end)
      field.dispatchEvent(new Event('select', { bubbles: true }))
    }, f.command.origin)
    await panel.locator('pre').getByText(f.command.body, { exact: true }).waitFor()
    await panel.getByLabel('保存到我的资料').selectOption(f.command.folder)
    const refresh = page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/groups/' + f.group.id + '/messages' && r.ok(),
    )
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await refresh
    await panel.getByRole('textbox').first().waitFor({ timeout: 4000 })
    assert.equal(await panel.getByRole('textbox').first().inputValue(), f.command.title)
    await panel.getByRole('button', { name: '保存版本', exact: true }).click()
    await panel.getByRole('alert').getByText('response_was_lost').waitFor()
    await page.reload()
    const reopen = row.getByRole('button', { name: '存成资料', exact: true })
    await pressDuringGroupHistoryCheck(page, reopen, {
      groupId: f.group.id,
      revealFrom: row.locator('[data-side-source]').first(),
    })
    await panel.getByRole('button', { name: '核对未完成请求' }).click({ timeout: 6000 })
    await panel.getByRole('link', { name: /打开已保存的资料/ }).click()
    assert.equal(attempts.length, 2)
    assert.deepEqual(attempts[0], attempts[1])
    const original = page.getByRole('button', { name: '查看原消息', exact: true })
    await original.click()
    const reader = page.getByRole('dialog', { name: '原消息', exact: true })
    await reader.locator('mark').getByText(f.command.body, { exact: true }).waitFor()
    assert.equal(await reader.locator('pre').innerText(), f.body)
    for (const [width, height, label] of [
      [1366, 900, 'desktop'],
      [390, 844, 'narrow'],
    ]) {
      await page.setViewportSize({ width, height })
      const rect = await reader.locator('mark').boundingBox()
      assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= width)
      assert.ok(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
        ),
      )
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await reader.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-material-message-' + label + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await page.setViewportSize({ width: 1366, height: 900 })
    await reader.getByRole('link', { name: '打开原对话' }).click()
    await row.waitFor()
    await page.goto(f.base + '/#conversation=' + f.conversation.id)
    const message = page
      .locator('[data-side-source="message"]')
      .filter({ has: page.locator('[data-message-id="' + f.personal.inputMessageId + '"]') })
    await message.getByRole('button', { name: '存成资料', exact: true }).click()
    assert.equal(await panel.getByLabel('原消息（可选取一段）').inputValue(), f.body)
    assert.equal(await panel.getByRole('button', { name: '核对未完成请求' }).count(), 0)
    await panel.press('Escape')
    assert.equal(
      (await f.json('GET', library + '/items?view=space&folder=' + f.command.folder)).items.length,
      1,
    )
  },
)
