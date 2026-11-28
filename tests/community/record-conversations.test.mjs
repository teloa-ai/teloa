import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { recordReferenceText } from '../../packages/teloa/protocol/lib/index.js'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam, inventoryPackage } from './business-fixture.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { until } from './compose-project.mjs'

const start = '/api/work/record-conversations'
async function sample(t) {
  const f = await employeeDialogueFixture(t)
  const team = await recordTeam(f.json, '设备组', inventoryPackage())
  const type = team.resources.find((r) => r.resource.kind === 'record-type')
  const write = (target, code) =>
    f.json('POST', '/api/teams/' + team.id + '/record-types/' + type.id + '/local-records', {
      requestId: randomUUID(),
      definitionVersionId: type.versionId,
      target,
      fields: { temperature: 25, code },
    })
  const original = await write({ kind: 'create' }, '原设备名称')
  const reference = {
    teamId: team.id,
    typeId: type.id,
    recordId: original.recordId,
    versionId: original.recordVersionId,
    factId: original.factId,
  }
  const prepare = (mode = 'recent') => ({ mode, requestId: randomUUID(), reference })
  const inspect = (id) =>
    '/conversations/' + id + '/record-reference?' + new URLSearchParams(reference)
  return { ...f, team, type, write, reference, prepare, inspect }
}

test(
  'a fixed record opens only in its team conversation, preparation and sending have separate receipts',
  { timeout: 80000 },
  async (t) => {
    const f = await sample(t)
    const command = f.prepare()
    const [first, retry, concurrent] = await Promise.all([
      f.json('POST', start, command),
      f.json('POST', start, command),
      f.json('POST', start, f.prepare()),
    ])
    assert.equal(first.id, retry.id)
    assert.equal(first.id, concurrent.id)
    assert.equal(
      (
        await f.json('POST', start, {
          ...command,
          reference: Object.fromEntries(
            Object.entries(f.reference).map(([key, id]) => [key, id.toUpperCase()]),
          ),
        })
      ).id,
      first.id,
    )
    assert.equal((await f.json('POST', start, f.prepare())).id, first.id)
    assert.notEqual((await f.json('POST', start, f.prepare('new'))).id, first.id)
    assert.equal((await f.api('POST', start, { ...command, mode: 'new' })).status, 409)
    const path = '/conversations/' + first.id
    assert.equal((await f.json('GET', path + '/context')).teamId, f.team.id)
    assert.deepEqual((await f.json('GET', path + '/messages')).messages, [])
    const card = await f.json('GET', f.inspect(first.id))
    assert.deepEqual(card, { reference: f.reference, title: '原设备名称', version: 1 })
    assert.equal(
      (await f.api('GET', f.inspect(first.id) + '&asEmployee=' + randomUUID())).status,
      403,
    )
    await f.write(
      { kind: 'revise', recordId: f.reference.recordId, expectedVersionId: f.reference.versionId },
      '新设备名称',
    )
    assert.deepEqual(await f.json('GET', f.inspect(first.id)), card)
    const other = await recordTeam(f.json, '另一组设备', inventoryPackage())
    for (const patch of [
      { teamId: other.id },
      { factId: randomUUID() },
      { recordId: randomUUID() },
      { versionId: randomUUID() },
      { typeId: randomUUID() },
    ]) {
      assert.equal(
        (await f.api('POST', start, { ...f.prepare(), reference: { ...f.reference, ...patch } }))
          .status,
        404,
      )
    }
    const second = await f.json('POST', '/conversations', {})
    assert.equal((await f.api('GET', f.inspect(second.id))).status, 404)
    const context = await f.json('GET', path + '/context')
    await f.json('POST', path + '/context', {
      requestId: randomUUID(),
      expectedRevision: context.revision,
      change: { kind: 'team', teamId: other.id },
    })
    assert.equal((await f.api('GET', f.inspect(first.id))).status, 409)
    const text = recordReferenceText(f.reference)
    const input = { requestId: randomUUID(), text }
    assert.equal((await f.api('POST', path + '/messages', input)).status, 409)
    assert.equal(f.privateRuns.length, 0)
    assert.deepEqual((await f.json('GET', path + '/messages')).messages, [])
  },
)

test(
  'Firefox keeps an occupied draft and sends one fixed record chip from an empty same-team conversation',
  { timeout: 110000 },
  async (t) => {
    const f = await sample(t)
    const another = await f.write({ kind: 'create' }, '另一台设备')
    const recordRoot = '/api/teams/' + f.team.id + '/records/'
    const foreignPath = recordRoot + another.recordId + '/versions/' + another.recordVersionId
    const foreignVersion = await f.json(
      'GET',
      foreignPath + '?fact=' + another.factId + '&includeCurrent=yes',
    )
    const foreignFiles = foreignPath + '/evidence'
    const emptyForeign = await f.json('GET', foreignFiles)
    assert.equal(emptyForeign.evidence.length, 0)
    const excerpt = 'Supplement for the second device.'
    await f.json('POST', foreignFiles, {
      requestId: randomUUID(),
      title: '第二台设备的附件',
      digest: sha256(excerpt),
      content: { kind: 'excerpt', text: excerpt },
    })
    const populatedForeign = await f.json('GET', foreignFiles)
    assert.equal(populatedForeign.evidence.length, 1)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 880 } })
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const recordUrl =
      f.base +
      '/#business?' +
      new URLSearchParams({
        team: f.team.id,
        section: 'data',
        type: f.type.id,
        record: f.reference.recordId,
        version: f.reference.versionId,
        fact: f.reference.factId,
      })
    const current = async () => new URL(page.url()).hash.slice(1)
    const previous = await f.json('POST', start, f.prepare())
    await page.goto(f.base + '/#conversation=' + previous.id)
    const editor = page.locator('[data-composer-input][contenteditable=true]')
    await editor.fill('保留先前的工作')
    const fromRecord = async () => {
      await page.goto(recordUrl)
      await page
        .locator('[data-record-detail]')
        .getByRole('button', { name: '带入记录引用', exact: true })
        .click()
      await page.locator('[data-record-preparation]').waitFor()
    }
    const firstLookup = '**/conversations/' + previous.id + '/record-reference?*'
    const releaseLookup = Promise.withResolvers()
    t.after(() => releaseLookup.resolve())
    await page.route(firstLookup, async (route) => {
      await releaseLookup.promise
      await route.continue()
    })
    await fromRecord()
    const prep = page.locator('[data-record-preparation]')
    const insert = prep.getByRole('button', { name: '带入记录引用', exact: true })
    const newConversation = prep.getByRole('button', { name: '在新会话处理', exact: true })
    assert.equal(new URLSearchParams(await current()).get('conversation'), previous.id)
    assert.equal(await editor.innerText(), '保留先前的工作')
    await prep.getByText('正在读取记录…', { exact: true }).waitFor()
    assert.ok(await newConversation.isDisabled())
    releaseLookup.resolve()
    await prep.getByText('原设备名称', { exact: true }).waitFor()
    await page.unroute(firstLookup)
    assert.ok(await insert.isDisabled())
    const [created] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === f.base + start &&
          response.request().method() === 'POST' &&
          response.request().postDataJSON().mode === 'new',
        { timeout: 30000 },
      ),
      newConversation.click(),
    ])
    assert.ok(created.ok(), 'the platform accepted the new conversation')
    assert.deepEqual(created.request().postDataJSON().reference, f.reference)
    const { id } = await created.json()
    assert.ok(id && id !== previous.id)
    await page.waitForURL(
      (url) => new URLSearchParams(url.hash.slice(1)).get('conversation') === id,
    )
    const selection = new URLSearchParams(await current())
    for (const [key, value] of Object.entries(f.reference)) assert.equal(selection.get(key), value)
    await prep.getByText('原设备名称', { exact: true }).waitFor()
    await page.locator('input[data-conversation-file-picker]').setInputFiles({
      name: '原稿.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('private draft'),
    })
    const removeFile = page.getByRole('button', { name: '移除文件 原稿.txt', exact: true })
    await removeFile.waitFor()
    assert.ok(await insert.isDisabled())
    await removeFile.click()
    await removeFile.waitFor({ state: 'detached' })
    const evidence = process.env.TELOA_UI_EVIDENCE
    if (evidence) {
      await page.setViewportSize({ width: 390, height: 844 })
      await prep.screenshot({
        path: resolve(evidence, 'current-record-conversation-preparation.png'),
      })
    }
    // A selection verified after another edit cannot replace that edit.
    const inspect = '**/conversations/' + id + '/record-reference?*'
    for (const erase of [false, true]) {
      const gate = Promise.withResolvers(),
        received = Promise.withResolvers()
      await page.route(inspect, async (route) => {
        const receipt = await route.fetch()
        received.resolve()
        await gate.promise
        await route.fulfill({ response: receipt })
      })
      await insert.click()
      await received.promise
      await editor.fill('核对期间编辑')
      if (erase) await editor.fill('')
      const verified = page.waitForResponse(
        (res) => res.url().includes('/record-reference?') && res.ok(),
      )
      gate.resolve()
      await verified
      await prep.getByText('尚未确认带入。', { exact: false }).waitFor()
      assert.equal((await editor.innerText()).trim(), erase ? '' : '核对期间编辑')
      await page.unroute(inspect)
      if (!erase) await editor.fill('')
    }
    await insert.click()
    await prep.waitFor({ state: 'detached' })
    const token = editor.locator('[title]').filter({ hasText: '原设备名称' })
    await token.waitFor()
    await page.reload()
    await token.waitFor()
    assert.equal((await f.json('GET', '/conversations/' + id + '/messages')).messages.length, 0)
    assert.equal(f.privateRuns.length, 0)
    await page.setViewportSize({ width: 390, height: 844 })
    if (evidence) {
      const hostNotice = page.locator('[data-conversation-place] details[open] > summary')
      if (await hostNotice.isVisible()) await hostNotice.click()
      await token.screenshot({
        path: resolve(evidence, 'current-record-conversation-chip.png'),
        animations: 'disabled',
      })
    }
    const committed = Promise.withResolvers()
    const messages = '**/conversations/' + id + '/messages'
    await page.route(messages, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const result = await route.fetch()
      const status = result.status()
      await result.dispose()
      await route.abort('failed')
      committed.resolve(status)
    })
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    assert.equal(await committed.promise, 200)
    await page.unroute(messages)
    await page.reload()
    const link = page.locator(
      '[data-message-id] a[data-record-reference="' + f.reference.factId + '"]',
    )
    await link.waitFor()
    assert.ok((await link.textContent()).includes('原设备名称'))
    const data = await until(
      () => f.json('GET', '/conversations/' + id + '/messages'),
      (r) => r.messages.length === 2,
      'one answer and its input',
    )
    assert.deepEqual(
      data.messages.filter((m) => m.role === 'user').map((m) => m.body),
      [recordReferenceText(f.reference)],
    )
    assert.equal(f.privateRuns.length, 1)
    assert.ok(f.privateRuns[0].text.includes(f.reference.factId))
    assert.ok(!f.privateRuns[0].text.includes('原设备名称'))
    const sourceConversation = page.url()
    const fullRecord = await link.getAttribute('href')
    assert.equal(
      new URLSearchParams(fullRecord.split('?')[1]).get('version'),
      f.reference.versionId,
    )
    const originalVersion = (url) =>
      url.pathname === recordRoot + f.reference.recordId + '/versions/' + f.reference.versionId
    await page.route(originalVersion, (route) => route.fulfill({ json: { isCurrent: true } }))
    await link.click()
    const business = page.locator('[data-conversation-business-tab="' + f.team.id + '"]')
    await business.getByRole('alert').waitFor()
    assert.equal(await business.locator('[data-record-detail]').count(), 0)
    await page.unroute(originalVersion)
    await page.route(originalVersion, (route) => route.fulfill({ json: foreignVersion }))
    await Promise.all([
      page.waitForResponse((res) => originalVersion(new URL(res.url())) && res.ok()),
      business.getByRole('button', { name: '重试', exact: true }).click(),
    ])
    await business.getByRole('alert').waitFor()
    assert.doesNotMatch(await business.innerText(), /另一台设备/)
    assert.equal(await business.locator('[data-record-detail]').count(), 0)
    await page.unroute(originalVersion)
    const historyPath = recordRoot + f.reference.recordId
    const validHistory = await f.json('GET', historyPath)
    const originalHistory = (url) => url.pathname === historyPath
    await page.route(originalHistory, (route) =>
      route.fulfill({ json: { ...validHistory, history: {} } }),
    )
    await Promise.all([
      page.waitForResponse((res) => originalHistory(new URL(res.url())) && res.ok()),
      business.getByRole('button', { name: '重试', exact: true }).click(),
    ])
    await business.getByRole('alert').waitFor()
    assert.equal(await business.locator('[data-record-detail]').count(), 0)
    assert.doesNotMatch(await business.innerText(), /另一台设备/)
    await page.unroute(originalHistory)
    const filePath =
      recordRoot + f.reference.recordId + '/versions/' + f.reference.versionId + '/evidence'
    const originalFiles = (url) => url.pathname === filePath
    const ownerFiles = await f.json('GET', filePath)
    assert.deepEqual(ownerFiles.evidence, [])
    for (const wrong of [
      emptyForeign,
      populatedForeign,
      { ...ownerFiles, evidence: populatedForeign.evidence },
    ]) {
      await page.route(originalFiles, (route) => route.fulfill({ json: wrong }))
      await Promise.all([
        page.waitForResponse((response) => originalFiles(new URL(response.url())) && response.ok()),
        business.getByRole('button', { name: '重试', exact: true }).click(),
      ])
      await business.getByRole('alert').waitFor()
      await business.locator('[data-record-detail]').waitFor({ state: 'detached' })
      assert.doesNotMatch(await business.innerText(), /第二台设备的附件/)
      await page.unroute(originalFiles)
    }
    await business.getByRole('button', { name: '重试', exact: true }).click()
    await business.locator('[data-record-detail="' + f.reference.recordId + '"]').waitFor()
    assert.equal(
      page.url(),
      sourceConversation,
      'opening a message reference keeps its conversation visible',
    )
    await business.getByText('原设备名称', { exact: true }).first().waitFor()
    assert.ok(await business.evaluate((pane) => pane.scrollWidth <= pane.clientWidth + 2))
    assert.equal(
      await editor.isVisible(),
      false,
      'the full-width panel covers the conversation input',
    )
    assert.ok(
      await business.evaluate((pane) => {
        const rect = pane.getBoundingClientRect()
        return pane.contains(
          pane.ownerDocument.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height * 0.85),
        )
      }),
      'the lower part of the open panel receives pointer input',
    )
    if (evidence) {
      await page.locator('[data-environment-files]').screenshot({
        path: resolve(evidence, 'current-chat-business-record-narrow.png'),
        animations: 'disabled',
      })
    }
    await business.getByRole('button', { name: '返回业务', exact: true }).click()
    await business.locator('[data-record-detail]').waitFor({ state: 'detached' })
    assert.equal(page.url(), sourceConversation)
    const businessTab = page.getByRole('tab', { name: f.team.name, exact: true })
    await businessTab
      .locator('..')
      .getByRole('button', { name: '关闭 ' + f.team.name })
      .press('Enter')
    await business.waitFor({ state: 'detached' })
    assert.ok(await editor.isVisible())
    assert.equal(
      await link.evaluate((element) => element === element.ownerDocument.activeElement),
      true,
    )
    await page.goto(f.base + '/#conversation=' + previous.id)
    await editor.waitFor()
    assert.equal(await editor.innerText(), '保留先前的工作')
  },
)
