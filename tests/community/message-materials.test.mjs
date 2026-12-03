import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { canonicalJson, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { pressDuringGroupHistoryCheck, pressMouseOn } from './pointer-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { until } from './compose-project.mjs'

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
  'a complete owner command saves once without sending to the Agent, and an unclear command asks for the source',
  { timeout: 90000 },
  async (t) => {
    const f = await scenario(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 820 } })
    const url = f.base + '/#conversation=' + f.conversation.id
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const editor = page.locator('[data-composer-input]')
    const dialog = page.getByRole('dialog', { name: '存成资料', exact: true })
    const originalReply = await until(
      async () => (await f.json('GET', f.root + '/messages')).messages.at(-1),
      (message) => message?.role === 'assistant',
      'the original Agent reply is confirmed',
    )
    const historyURL = '/conversations/' + f.conversation.id + '/saved-materials'
    let saves = 0
    let modelSubmissions = 0
    await page.route('**/conversations/**/messages', async (route) => {
      if (route.request().method() === 'POST') modelSubmissions++
      await route.continue()
    })
    await page.route('**' + capture, async (route) => {
      saves++
      const accepted = await route.fetch()
      assert.equal(accepted.status(), 200)
      await route.fulfill({ status: 503, json: { error: 'response_was_lost' } })
    })
    await openWorkbenchPage(page, url, 'signed-in')
    await editor.fill('/保存资料')
    await editor.press('Enter')
    await dialog.getByText('选择要保存的原消息，再填写标题并核对资料目录。').waitFor()
    assert.equal(saves, 0)
    await dialog.press('Escape')
    const title = '我保存的完整说明'
    await editor.fill('将上一条回复保存为「' + title + '」到「值班手册」')
    await editor.press('Enter')
    await dialog.getByRole('button', { name: '核对未完成请求' }).click()
    await dialog.getByText(title, { exact: true }).waitFor()
    await dialog.press('Escape')
    await page.reload()
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    assert.equal(saves, 1)
    assert.equal(modelSubmissions, 0)
    const files = await f.json('GET', library + '/items?view=space&folder=' + f.command.folder)
    assert.equal(files.items.length, 1)
    const historyQuery = historyURL + '?from=1&through=100'
    const history = await f.json('GET', historyQuery)
    assert.equal(history.items[0].messageId, originalReply.id)
    assert.equal(history.items[0].documentId, files.items[0].id)
    assert.equal(
      (await f.api('GET', historyQuery + '&asEmployee=' + f.team.employees[0].id)).status,
      403,
    )
    const original = await f.json('GET', library + '/' + files.items[0].id + '/original-message')
    assert.equal(original.body, originalReply.body)
  },
)

test(
  'one explicitly saved passage gets an independent private version and a separately authorized original',
  { timeout: 90000 },
  async (t) => {
    const f = await scenario(t)
    const { api, json, command, group, team, body, personal, conversation } = f
    const proof = sha256(
      canonicalJson({
        id: null,
        input: {
          requestId: command.requestId,
          title: command.title,
          body: command.body,
          format: 'text',
          source: { kind: 'authored', message: command.origin },
          destination: { folder: command.folder, directoryRevision: command.directoryRevision },
        },
      }),
    )
    const lookup = capture + '/requests/' + command.requestId + '?proof=' + proof
    const identity = { requestId: command.requestId, proof }
    assert.deepEqual(await json('GET', lookup), { state: 'missing', ...identity })
    assert.equal(
      (
        await f.ctx.database.pool.query(
          'SELECT 1 FROM material_write_requests WHERE request_id=$1',
          [command.requestId],
        )
      ).rowCount,
      0,
    )
    assert.equal((await api('GET', lookup, undefined, '')).status, 401)
    assert.equal((await api('GET', lookup + '&asEmployee=' + team.employees[0].id)).status, 403)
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
    assert.deepEqual(await json('GET', lookup), { state: 'received', ...identity, ...a })
    assert.equal((await api('GET', lookup.replace(proof, '0'.repeat(64)))).status, 409)
    assert.equal(
      (await api('GET', '/api/materials/copies/' + command.requestId + '?proof=' + proof)).status,
      404,
    )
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
  'Firefox confirms the saved selection and fixed edition after lost and incomplete receipts',
  { timeout: 90000 },
  async (t) => {
    const f = await scenario(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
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
    const checks = []
    await page.route('**' + capture, async (route) => {
      attempts.push(route.request().postDataJSON())
      if (attempts.length === 1)
        return route.fulfill({ status: 503, json: { error: 'request_did_not_arrive' } })
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      return route.fulfill({ status: 503, json: { error: 'response_was_lost' } })
    })
    await page.route('**' + capture + '/requests/**', async (route) => {
      assert.equal(route.request().method(), 'GET')
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      const receipt = await response.json()
      checks.push(receipt)
      if (checks.length === 1)
        return route.fulfill({ json: { ...receipt, requestId: randomUUID() } })
      if (checks.length === 3)
        return route.fulfill({ json: { ...receipt, digest: f.command.origin.digest } })
      if (checks.length === 4) return route.fulfill({ json: { ...receipt, version: 2 } })
      if (checks.length === 5) return route.fulfill({ json: { ...receipt, proof: '0'.repeat(64) } })
      if (checks.length === 6) return route.fulfill({ json: { documentId: receipt.documentId } })
      return route.fulfill({ response })
    })
    await openWorkbenchPage(page, groupUrl, 'signed-in')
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
    await panel.getByRole('alert').getByText('request_did_not_arrive').waitFor()
    const [history] = await Promise.all([
      page.waitForResponse(
        (r) => new URL(r.url()).pathname === '/api/groups/' + f.group.id + '/messages' && r.ok(),
      ),
      page.reload({ waitUntil: 'domcontentloaded' }),
    ])
    assert.ok((await history.json()).messages.some((message) => message.id === f.msg.id))
    const reopen = row.getByRole('button', { name: '存成资料', exact: true })
    await pressDuringGroupHistoryCheck(page, reopen, {
      groupId: f.group.id,
      revealFrom: row.locator('[data-side-source]').first(),
    })
    const recover = panel.getByRole('button', { name: '核对未完成请求' })
    const openSaved = panel.getByRole('link', { name: /打开已保存的资料/ })
    const invalid = panel.getByRole('alert').filter({ hasText: '尚不能确认' })
    const resend = panel.getByRole('button', { name: '重新提交原选择' })
    const queryPath = capture + '/requests/' + attempts[0].requestId
    await recover.click()
    await invalid.waitFor({ timeout: 5000 })
    assert.equal(await resend.count(), 0)
    await recover.click()
    await resend.waitFor()
    assert.equal(attempts.length, 1)
    assert.equal(
      (await f.json('GET', library + '/items?view=space&folder=' + f.command.folder)).items.length,
      0,
    )
    await resend.click()
    await panel.getByRole('alert').getByText('response_was_lost').waitFor()
    for (let i = 0; i < 4; i++) {
      const completed = page.waitForResponse((r) => new URL(r.url()).pathname === queryPath)
      await recover.click({ timeout: 6000 })
      await completed
      await invalid.or(openSaved).first().waitFor({ timeout: 6000 })
      assert.equal(await openSaved.count(), 0)
      assert.equal(await resend.count(), 0)
      await invalid.waitFor()
      assert.equal(await panel.getByLabel('原消息（可选取一段）').inputValue(), f.command.body)
    }
    await recover.click()
    const receipt = panel.getByRole('region', { name: '资料保存结果' })
    await receipt.getByRole('heading', { name: f.command.title }).waitFor()
    const digest = createHash('sha256').update(f.command.body).digest('hex')
    assert.ok(!(await receipt.innerText()).includes(digest.slice(0, 12)))
    await receipt.getByText('校验信息', { exact: true }).click()
    await receipt.getByText('SHA-256 · ' + digest, { exact: true }).waitFor()
    assert.equal(await receipt.getByText('v1', { exact: true }).count(), 1)
    const items = (await f.json('GET', library + '/items?view=space&folder=' + f.command.folder))
      .items
    assert.equal(items.length, 1)
    const target = new URL(await openSaved.getAttribute('href'), f.base)
    assert.equal(target.hash, '#materials?id=' + items[0].id + '&version=1')
    async function checkFitsViewport(locator, width, height) {
      await page.setViewportSize({ width, height })
      const bounds = await until(
        () =>
          locator.evaluate((element) => {
            const { left, right } = element.getBoundingClientRect()
            const viewport = element.ownerDocument.defaultView
            return { left, right, width: viewport.innerWidth, height: viewport.innerHeight }
          }),
        (current) =>
          current.width === width && current.height === height && current.right > current.left,
        'visible selection or receipt after resize to ' + width + ' × ' + height,
        10000,
      )
      assert.ok(
        bounds.left >= 0 && bounds.right <= width,
        `Expected selection or receipt inside ${width} × ${height}, measured ${JSON.stringify(bounds)}`,
      )
    }
    for (const [width, height, label] of [
      [1366, 900, 'desktop'],
      [390, 844, 'narrow'],
    ]) {
      await checkFitsViewport(receipt, width, height)
      assert.equal((await openSaved.boundingBox()).height, 32)
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await receipt.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-material-save-' + label + '.png'),
          animations: 'disabled',
        })
      }
    }
    await openSaved.press('Enter')
    assert.equal(attempts.length, 2)
    assert.deepEqual(attempts[1], attempts[0])
    assert.deepEqual(
      checks.map((r) => r.state),
      ['missing', 'missing', ...Array(5).fill('received')],
    )
    assert.ok(
      checks.every((r) => r.requestId === attempts[0].requestId && r.proof === checks[0].proof),
    )
    const original = page.getByRole('button', { name: '查看原消息', exact: true })
    const [originalResponse] = await Promise.all([
      page.waitForResponse(f.base + library + '/' + items[0].id + '/original-message'),
      original.click(),
    ])
    assert.equal(originalResponse.status(), 200)
    const source = await originalResponse.json()
    assert.equal(source.messageId, f.command.origin.messageId)
    assert.equal(source.digest, f.command.origin.digest)
    const reader = page.getByRole('dialog', { name: '原消息', exact: true })
    await reader.locator('mark').getByText(f.command.body, { exact: true }).waitFor()
    assert.equal(await reader.locator('pre').innerText(), f.body)
    for (const [width, height, label] of [
      [1366, 900, 'desktop'],
      [390, 844, 'narrow'],
    ]) {
      await checkFitsViewport(reader.locator('mark'), width, height)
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
    const sourceLink = reader.getByRole('link', { name: '打开原对话' })
    const originalUrl = new URL(await sourceLink.getAttribute('href'), page.url()).href
    assert.equal(originalUrl, groupUrl + '&message=' + f.msg.id)
    const documentUrl = page.url()
    const sourcePath = library + '/' + items[0].id + '/original-message'
    await pressMouseOn(page, sourceLink)
    // A definitive denial arriving before release cancels the old press.
    await page.route(f.base + sourcePath, (route) =>
      route.fulfill({ status: 403, json: { error: 'source_unavailable' } }),
    )
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await reader.getByRole('alert').waitFor()
    await page.mouse.up()
    assert.equal(page.url(), documentUrl)
    const recovery = f.holdSuccessfulResponses('GET', sourcePath)
    try {
      await page.unroute(f.base + sourcePath)
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      assert.equal(await recovery.received, 200)
      const retry = reader.getByRole('button', { name: '重试', exact: true })
      assert.ok(await retry.isVisible(), 'the owner can retry during the background read')
      assert.equal(await reader.locator('mark, pre').count(), 0)
      const before = recovery.count()
      await retry.click()
      await until(
        recovery.count,
        (count) => count > before,
        'the owner requested the original again',
      )
    } finally {
      recovery.release()
    }
    await sourceLink.waitFor()
    await pressMouseOn(page, sourceLink)
    const refreshing = f.holdSuccessfulResponses(
      'GET',
      library + '/' + items[0].id + '/original-message',
    )
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await refreshing.received
      await reader.locator('mark').waitFor({ state: 'detached' })
      await page.mouse.up()
      await page.waitForURL(originalUrl, { timeout: 8000 })
    } finally {
      refreshing.release()
    }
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
