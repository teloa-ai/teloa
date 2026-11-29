import assert from 'node:assert/strict'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import {
  contentDigest,
  requestProof,
  sha256,
} from '../../packages/teloa/protocol/lib/node/index.js'

async function ownerPage(browser, base) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 880 },
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  await openWorkbenchPage(page, base, 'signed-out')
  await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
  await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
  await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
  await page.locator('[data-composer-input]').waitFor()
  return page
}

test(
  'Firefox recovers a reviewed publication after losing its receipt and withdraws exactly the selected copy',
  { timeout: 120000 },
  async (t) => {
    const { ctx, json, base, api, endpoint, closePeers, holdSuccessfulResponses } =
      await protocolFixture(t, {
        pairAssistant: false,
      })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const a = await recordTeam(json, '原报告团队'),
      b = await recordTeam(json, '接收报告团队'),
      peers = []
    let browser
    closePeers(async () => {
      await browser?.close()
      for (const peer of peers) await peer.stop()
    })
    for (const team of [a, b]) peers.push((await activateTeamEmployee(json, team, endpoint)).peer)
    const { task, fact } = await sourceReport(ctx, json, a)
    browser = await launchLoopbackFirefox()
    const page = await ownerPage(browser, base)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const taskPage = base + '/#tasks?' + new URLSearchParams({ team: a.id, item: task.taskId })
    const releaseDetails = Promise.withResolvers()
    const choices = (url) =>
      url.pathname === '/api/teams/' + a.id + '/materials' && url.searchParams.has('asEmployee')
    const responsibility = (url) =>
      url.pathname === '/api/teams/' + a.id + '/assignments/' + task.taskId + '/responsibility'
    await page.route(
      (url) => choices(url) || responsibility(url),
      async (route) => {
        await releaseDetails.promise
        await route.continue()
      },
    )
    async function sourcePanel() {
      await page.goto(taskPage)
      const preview = page.locator('[data-report-preview]').first()
      await preview.hover()
      await page.mouse.down()
      await page.mouse.move(1, 1)
      await page.mouse.up()
      assert.equal(await page.locator('[data-artifact-close]').count(), 0)
      await preview.hover()
      await page.mouse.down()
      const available = Promise.all(
        [choices, responsibility].map((matches) =>
          page.waitForResponse((res) => matches(new URL(res.url())) && res.ok()),
        ),
      )
      releaseDetails.resolve()
      await available
      await page.waitForFunction(
        () =>
          globalThis.document.querySelector('select[aria-label="选择资料"]')?.disabled === false,
      )
      await page.evaluate(
        () =>
          new Promise((done) =>
            globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done)),
          ),
      )
      await page.mouse.up()
      await page.locator('[data-artifact-reader][data-artifact-version="1"]').waitFor()
      await page.locator('[data-artifact-reader] summary[aria-label="更多"]').click()
      await page.getByRole('menuitem', { name: '发布与发布记录' }).click()
      return page.getByRole('dialog', { name: '发布与发布记录', exact: true })
    }
    const panel = await sourcePanel()
    await panel.getByLabel('业务范围', { exact: true }).selectOption(b.id)
    await panel.getByRole('checkbox', { name: '准许交接的材料.txt' }).check()
    await panel.getByRole('button', { name: '核对发布内容' }).click()
    await panel.getByText('以这个版本作复核。', { exact: true }).waitFor()
    assert.equal(await panel.getByText(/原团队的其他材料/).count(), 0)
    const posted = []
    await page.route('**/api/publications', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const attempt = posted.push(route.request().postDataJSON().requestId)
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      if (attempt === 1)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'receipt_unavailable' }),
        })
      return route.fulfill({ response })
    })
    const missingReceipt = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === '/api/publications' &&
        r.status() === 503,
    )
    await panel.getByRole('button', { name: '确认发布', exact: true }).click()
    await missingReceipt
    assert.equal((await json('GET', '/api/publications')).items.length, 1)
    await panel.getByRole('button', { name: '核对原发布请求' }).waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.goto(base + '/#materials', { waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: '发布记录', exact: true }).click()
    const lookup = page.waitForResponse(
      (r) =>
        r.request().method() === 'GET' &&
        new URL(r.url()).pathname === '/api/publications/receipts/publish/' + posted[0],
    )
    await page.getByRole('button', { name: '核对原发布请求' }).click()
    await page.getByRole('button', { name: '核对原发布请求' }).waitFor({ state: 'hidden' })
    assert.equal(posted.length, 1)
    const [first] = (await json('GET', '/api/publications')).items
    assert.ok(first)
    const found = await lookup
    assert.deepEqual(await found.json(), { state: 'received', id: first.id, digest: first.digest })
    const readUrl = new URL(found.url())
    assert.equal((await api('GET', readUrl.pathname + readUrl.search, undefined, '')).status, 401)
    assert.equal(
      (await api('GET', readUrl.pathname + readUrl.search + '&asEmployee=' + b.employees[0].id))
        .status,
      403,
    )
    assert.equal((await api('GET', readUrl.pathname + '?proof=' + '0'.repeat(64))).status, 409)
    assert.equal(
      (await api('POST', '/api/publications?asEmployee=' + b.employees[0].id, {})).status,
      403,
    )
    assert.equal((await json('GET', '/api/publications')).items.length, 1)
    await page.getByRole('link', { name: '打开发布副本' }).click()
    const reader = page.locator('[data-published-copy]')
    await reader.getByRole('button', { name: '准许交接的材料.txt' }).click()
    assert.equal(await reader.locator('pre').innerText(), '准许交接的材料')
    assert.equal(await reader.getByText(/原团队的其他材料/).count(), 0)
    const employeeTab = await page.context().newPage()
    await employeeTab.goto(
      base +
        '/#materials?' +
        new URLSearchParams({
          view: 'publications',
          employee: b.employees[0].id,
          id: first.id,
          team: b.id,
        }),
    )
    await employeeTab
      .locator('[data-published-copy]')
      .getByText('以这个版本作复核。', { exact: true })
      .waitFor()
    assert.equal(await employeeTab.getByRole('button', { name: '撤回这份发布副本' }).count(), 0)
    const recordPage =
      base +
      '/#business?' +
      new URLSearchParams({
        team: a.id,
        section: 'data',
        record: fact.recordId,
        version: fact.recordVersionId,
        fact: fact.id,
      })
    const recordTab = await page.context().newPage()
    await recordTab.goto(recordPage)
    await recordTab.getByRole('button', { name: '发布这份记录' }).click()
    const record = recordTab.getByRole('dialog', { name: '发布这份记录' })
    await record.getByLabel('业务范围', { exact: true }).selectOption(b.id)
    await record.getByRole('checkbox', { name: '严重程度', exact: true }).check()
    await record.getByRole('button', { name: '核对发布内容' }).click()
    await record.getByText('high', { exact: true }).waitFor()
    const recordWrites = []
    await recordTab.route('**/api/publications', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      recordWrites.push(route.request().postDataJSON())
      if (recordWrites.length === 1)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: '{"error":"offline"}',
        })
      await route.continue()
    })
    await record.getByRole('button', { name: '确认发布', exact: true }).click()
    const checkRecord = record.getByRole('button', { name: '核对原发布请求', exact: true })
    await checkRecord.click()
    const retry = record.getByRole('button', { name: '按原内容重新发布', exact: true })
    await retry.waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [label, width, height] of [
        ['desktop', 1280, 880],
        ['narrow', 390, 844],
      ]) {
        await recordTab.setViewportSize({ width, height })
        await record.screenshot({
          path: join(
            process.env.TELOA_UI_EVIDENCE,
            'current-publication-recovery-' + label + '.png',
          ),
          animations: 'disabled',
        })
      }
      await recordTab.setViewportSize({ width: 1280, height: 880 })
    }
    assert.equal(recordWrites.length, 1)
    assert.equal((await json('GET', '/api/publications')).items.length, 1)
    await retry.click()
    await record.getByText('已发布', { exact: true }).waitFor()
    assert.equal(recordWrites.length, 2)
    assert.deepEqual(recordWrites[0], recordWrites[1])
    await record.getByRole('button', { name: '打开发布副本' }).click()
    await recordTab.locator('[data-published-copy]').getByText('high', { exact: true }).waitFor()
    await recordTab
      .getByRole('dialog', { name: '打开发布副本' })
      .getByRole('button', { name: '关闭', exact: true })
      .click()
    await record.getByRole('button', { name: '关闭', exact: true }).click()
    assert.equal(
      await recordTab.locator('[data-record-detail]').getAttribute('data-record-detail'),
      fact.recordId,
    )
    await page.bringToFront()
    const holdDetail = Promise.withResolvers(),
      checking = Promise.withResolvers()
    let holdReads = false
    await page.route(
      (url) => url.pathname === '/api/publications/' + first.id,
      async (route) => {
        if (holdReads && route.request().method() === 'GET') {
          checking.resolve()
          await holdDetail.promise
        }
        await route.continue()
      },
    )
    const withdraw = reader.getByRole('button', { name: '撤回这份发布副本' })
    await page.bringToFront()
    await pressMouseOn(page, withdraw)
    holdReads = true
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await checking.promise
    try {
      await page.getByText('以这个版本作复核。', { exact: true }).waitFor({ state: 'hidden' })
    } finally {
      holdDetail.resolve()
    }
    await reader.getByText('以这个版本作复核。', { exact: true }).waitFor()
    await page.mouse.up()
    const withdrawals = []
    await page.route('**/api/publications/' + first.id + '/withdraw', async (route) => {
      withdrawals.push(route.request().postDataJSON())
      if (withdrawals.length === 2) {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
      }
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"error":"receipt_unavailable"}',
      })
    })
    const checkWithdrawal = reader.getByRole('button', { name: '核对原撤回请求', exact: true })
    const confirmWithdrawal = reader.getByRole('button', { name: '确认撤回发布副本' })
    await pressMouseOn(page, confirmWithdrawal)
    const verifyingCopy = holdSuccessfulResponses('GET', '/api/publications/' + first.id)
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      assert.equal(await verifyingCopy.received, 200)
      await reader.getByText('以这个版本作复核。', { exact: true }).waitFor({ state: 'hidden' })
      assert.deepEqual(withdrawals, [])
      await page.mouse.up()
      await pressMouseOn(page, checkWithdrawal.and(page.locator(':enabled')))
    } finally {
      verifyingCopy.release()
    }
    await reader.getByText('以这个版本作复核。', { exact: true }).waitFor()
    const receiptPath = '/api/publications/receipts/withdraw/' + withdrawals[0].requestId
    const withdrawalReceipt = (r) =>
      r.request().method() === 'GET' && new URL(r.url()).pathname === receiptPath
    const [originalReceipt] = await Promise.all([
      page.waitForResponse(withdrawalReceipt),
      page.mouse.up(),
    ])
    assert.equal(originalReceipt.status(), 200)
    assert.deepEqual(await originalReceipt.json(), { state: 'missing' })
    const resubmit = reader.getByRole('button', { name: '按原内容重新撤回', exact: true })
    await resubmit.waitFor()
    assert.equal(withdrawals.length, 1)
    assert.equal(
      (await api('GET', '/api/publications/' + first.id + '?asEmployee=' + b.employees[0].id))
        .status,
      200,
    )
    await resubmit.click()
    await resubmit.waitFor({ state: 'hidden' })
    const confirmedWithdrawal = page.waitForResponse(withdrawalReceipt)
    await checkWithdrawal.click()
    assert.deepEqual(await (await confirmedWithdrawal).json(), {
      state: 'received',
      id: first.id,
      digest: first.digest,
    })
    await checkWithdrawal.waitFor({ state: 'hidden' })
    assert.equal(withdrawals.length, 2)
    assert.deepEqual(withdrawals[0], withdrawals[1])
    await reader.getByText(/已撤回/).waitFor()
    await employeeTab.locator('[data-published-copy]').waitFor({ state: 'hidden' })
    await employeeTab.getByRole('alert').filter({ hasText: 'publication_withdrawn' }).waitFor()
    assert.equal(
      (await api('GET', '/api/publications/' + first.id + '?asEmployee=' + b.employees[0].id))
        .status,
      410,
    )
    const copies = (await json('GET', '/api/publications?state=available')).items
    assert.equal(copies.length, 1)
    assert.deepEqual((await json('GET', '/api/publications/' + copies[0].id)).content.fields, {
      severity: 'high',
    })
    assert.deepEqual(errors, [])
  },
)

test(
  'the open conversation presents a Node file only after registration and restores the same reader after publication',
  { timeout: 90000 },
  async (t) => {
    const {
      ctx,
      base,
      api,
      json,
      journal,
      pairing,
      endpoint,
      closePeers,
      holdSuccessfulResponses,
    } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const target = await recordTeam(json, '文件接收方'),
      conversation = await json('POST', '/conversations', {})
    const peer = await openPeer(endpoint, pairing, journal.key)
    let browser, contextRead, publicationHistory
    closePeers(async () => {
      contextRead?.release()
      publicationHistory?.release()
      await browser?.close()
      await peer.stop()
    })
    const run = await json('POST', '/conversations/' + conversation.id + '/messages', {
      requestId: randomUUID(),
      text: '整理一份合成摘要',
    })
    journal.admit(pairing.binding, await peer.receive('command'))
    async function emit(data, execution = run.executionId) {
      const event = journal.append(pairing.binding, execution, data)
      peer.send(event)
      assert.equal((await peer.receive('received')).through, event.seq)
    }
    await emit({ kind: 'started' })
    const bytes = Buffer.from('登记后的固定文件正文。')
    async function upload(name, bytes) {
      const file = { id: randomUUID(), bytes: bytes.length, digest: sha256(bytes) }
      peer.send({
        type: 'fileOffer',
        executionId: run.executionId,
        file,
        purpose: { kind: 'attachment', name },
      })
      const grant = await peer.receive('fileGrant')
      for (const [method, suffix, body] of [
        ['PUT', 'parts/0', bytes],
        ['POST', 'complete', undefined],
      ]) {
        const path = '/node/files/' + file.id + '/' + suffix,
          digest = sha256(body ?? '')
        const response = await fetch(base + path, {
          method,
          headers: {
            authorization: 'Bearer ' + grant.token,
            'x-teloa-proof': requestProof(journal.key, grant.token, method, path, digest),
            ...(body ? { 'content-digest': contentDigest(digest) } : {}),
          },
          ...(body ? { body } : {}),
        })
        assert.equal(response.status, 200)
      }
      assert.deepEqual((await peer.receive('fileReceipt')).file, file)
      return file
    }
    const file = await upload('摘要.txt', bytes)
    browser = await launchLoopbackFirefox()
    const page = await ownerPage(browser, base)
    const contextPath = '/conversations/' + conversation.id + '/context'
    contextRead = holdSuccessfulResponses('GET', contextPath)
    const [initial] = await Promise.all([
      page.waitForResponse(
        (r) => new URL(r.url()).pathname === '/conversations/' + conversation.id + '/files',
      ),
      page.goto(base + '/#conversation=' + conversation.id, { waitUntil: 'domcontentloaded' }),
    ])
    assert.deepEqual((await initial.json()).items, [])
    assert.equal(await contextRead.received, 200)
    assert.equal(await page.getByRole('button', { name: '摘要.txt' }).count(), 0)
    await page.getByLabel('会话选项', { exact: true }).click()
    const outputsAction = page.getByRole('menuitem', { name: '工作成果' })
    await outputsAction.hover()
    await page.mouse.down()
    const loaded = page.waitForResponse((r) => new URL(r.url()).pathname === contextPath && r.ok())
    contextRead.release()
    await loaded
    // The assistant's additional menu entry becomes available between press and release.
    await page.getByRole('button', { name: '语音输入', exact: true }).waitFor()
    await page.mouse.up()
    const outputs = page.getByRole('dialog').filter({ hasText: '当前工作还没有成果' })
    await outputs.waitFor()
    await emit({ kind: 'outputCommitted', file })
    const diagnostics = await api('GET', '/conversations/' + conversation.id + '/diagnostic')
    assert.equal(diagnostics.status, 200)
    const diagnosticText = await diagnostics.text()
    assert.match(diagnosticText, /"type":"outputCommitted"/)
    for (const hidden of ['摘要.txt', bytes.toString('utf8'), file.digest, file.id])
      assert.ok(!diagnosticText.includes(hidden))
    await page.getByRole('dialog').getByRole('button', { name: '摘要.txt', exact: true }).click()
    await page
      .locator('[data-evidence-id] pre')
      .filter({ hasText: '登记后的固定文件正文。' })
      .waitFor()
    publicationHistory = holdSuccessfulResponses(
      'GET',
      '/api/publications?' + new URLSearchParams({ source: 'file', origin: file.id }),
    )
    await page.getByRole('button', { name: '发布与发布记录' }).click()
    const panel = page.getByRole('dialog', { name: '发布与发布记录' })
    await panel.getByLabel('业务范围', { exact: true }).selectOption(target.id)
    await panel.getByRole('button', { name: '核对发布内容' }).click()
    await panel.getByText(new RegExp(file.digest)).waitFor()
    await panel.getByRole('button', { name: '确认发布', exact: true }).click()
    const openCopy = panel.getByRole('button', { name: '打开发布副本' })
    await openCopy.hover()
    await page.mouse.down()
    assert.equal(await publicationHistory.received, 200)
    publicationHistory.release()
    await panel.getByRole('heading', { name: '摘要.txt', exact: true }).waitFor()
    await page.mouse.up()
    const copy = page.locator('[data-published-copy]')
    await copy.getByRole('button', { name: '摘要.txt' }).click()
    assert.equal(await copy.locator('pre').innerText(), '登记后的固定文件正文。')
    await page
      .getByRole('dialog', { name: '打开发布副本' })
      .getByRole('button', { name: '关闭', exact: true })
      .click()
    await panel.getByRole('button', { name: '关闭', exact: true }).click()
    const original = page.getByRole('dialog', { name: '工作成果', exact: true })
    assert.equal(await original.locator('pre').innerText(), '登记后的固定文件正文。')
    await original.getByRole('button', { name: '关闭产物面板' }).click()
    const options = page.getByLabel('会话选项', { exact: true })
    await options.focus()
    await options.press('Enter')
    await page.getByRole('menuitem', { name: '新建工作会话' }).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(new URL(page.url()).hash, '#conversation=' + conversation.id)
    await page
      .locator('[data-conversation-files]')
      .getByRole('button', { name: '摘要.txt' })
      .click()
    const earlyReader = page.getByRole('dialog', { name: '工作成果' })
    await earlyReader.locator('pre').filter({ hasText: bytes.toString() }).waitFor()
    const reclassified = page.waitForResponse(
      (r) => new URL(r.url()).searchParams.get('view') === 'withoutReply' && r.ok(),
    )
    await emit({
      kind: 'messageCommitted',
      messageId: run.replyMessageId,
      text: '摘要已整理。正文另提到的 guessed.txt 仍是普通文字。',
    })
    assert.deepEqual((await (await reclassified).json()).items, [])
    assert.equal(await earlyReader.locator('pre').innerText(), bytes.toString())
    await earlyReader.getByRole('button', { name: '关闭产物面板' }).click()
    const replyFiles = page.locator('[data-reply-files="' + run.replyMessageId + '"]')
    await replyFiles.getByRole('button', { name: '摘要.txt', exact: true }).waitFor()
    await page.locator('[data-conversation-files]').waitFor({ state: 'hidden' })
    assert.equal(await replyFiles.getByRole('button', { name: 'guessed.txt' }).count(), 0)
    const data = Buffer.from([0, 255, 127, 8, 37])
    const attachment = await upload('evidence.bin', data)
    assert.equal(await replyFiles.getByRole('button', { name: 'evidence.bin' }).count(), 0)
    await emit({ kind: 'outputCommitted', file: attachment })
    await replyFiles.getByText('本轮文件 · 2').waitFor()
    await emit({ kind: 'completed' })
    const second = await json('POST', '/conversations/' + conversation.id + '/messages', {
      requestId: randomUUID(),
      text: '单独核对第二轮',
    })
    journal.admit(pairing.binding, await peer.receive('command'))
    await emit({ kind: 'started' }, second.executionId)
    await emit(
      {
        kind: 'messageCommitted',
        messageId: second.replyMessageId,
        text: '这里只提到 摘要.txt，没有交付文件。',
      },
      second.executionId,
    )
    await emit({ kind: 'completed' }, second.executionId)
    await peer.stop()
    // Keep the synthetic outage in the new document. In-flight reads from the
    // previous document can finish or disappear independently during reload.
    await page.addInitScript(
      (filePath) => {
        let unavailable = true
        const fetch = globalThis.fetch.bind(globalThis)
        globalThis.fetch = (input, options) => {
          const url = new URL(
            input instanceof Request ? input.url : input,
            globalThis.location.href,
          )
          if (unavailable && url.origin === globalThis.location.origin && url.pathname === filePath)
            return Promise.resolve(
              Response.json({ error: 'file_list_unavailable' }, { status: 503 }),
            )
          return fetch(input, options)
        }
        globalThis.document.addEventListener(
          'click',
          (event) => {
            if (event.target.closest?.('[data-reply-files-error] button')) unavailable = false
          },
          true,
        )
      },
      '/conversations/' + conversation.id + '/reply-files',
    )
    const [history] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url())
        return (
          url.origin === base &&
          url.pathname === '/conversations/' + conversation.id + '/messages' &&
          url.searchParams.get('after') === '0' &&
          response.request().method() === 'GET'
        )
      }),
      page.reload({ waitUntil: 'domcontentloaded' }),
    ])
    assert.equal(history.status(), 200)
    const restored = (await history.json()).messages
    assert.ok(restored.some((message) => message.id === second.replyMessageId))
    await page.locator('[data-message-id="' + second.replyMessageId + '"]').waitFor()
    const retryFiles = page.locator('[data-reply-files-error]').getByRole('button')
    await retryFiles.waitFor()
    const [retried] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url())
        return (
          url.origin === base &&
          url.pathname === '/conversations/' + conversation.id + '/reply-files' &&
          response.request().method() === 'GET'
        )
      }),
      retryFiles.click(),
    ])
    assert.equal(retried.status(), 200)
    const filePage = await retried.json()
    assert.equal(filePage.conversationId, conversation.id)
    assert.deepEqual(
      filePage.items.map((item) => item.messageId),
      [run.replyMessageId, run.replyMessageId],
    )
    await replyFiles.getByRole('button', { name: 'evidence.bin' }).waitFor()
    assert.equal(await page.locator('[data-reply-files]').count(), 1)
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      const title = replyFiles.getByRole('button', { name: '摘要.txt', exact: true })
      await title.scrollIntoViewIfNeeded()
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await replyFiles.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-reply-files-' + width + '.png'),
        })
      }
      await title.click()
      const reader = page.getByRole('dialog', { name: '工作成果', exact: true })
      await reader.locator('pre').filter({ hasText: bytes.toString() }).waitFor()
      await reader.getByRole('button', { name: '关闭产物面板' }).click()
    }
    const offlineDownload = page.waitForEvent('download')
    await replyFiles.getByRole('link', { name: /evidence\.bin/ }).click()
    assert.deepEqual(await readFile(await (await offlineDownload).path()), data)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole('button', { name: '工作概览', exact: true }).click()
    const card = page
      .locator('[data-work-overview] [data-teloa-artifact-row]')
      .filter({ hasText: 'evidence.bin' })
    await card.getByRole('button').first().click()
    await page.getByRole('dialog').getByRole('heading', { name: 'evidence.bin' }).waitFor()
    await page
      .getByRole('dialog')
      .locator('[data-evidence-id="' + attachment.id + '"]')
      .waitFor()
    await page.locator('[data-artifact-close]').click()
    const downloaded = page.waitForEvent('download')
    await card.getByRole('button').last().click()
    const result = await downloaded
    assert.equal(result.suggestedFilename(), 'evidence.bin')
    assert.deepEqual(await readFile(await result.path()), data)
    const [published] = (await json('GET', '/api/publications')).items
    const [detached] = (await json('GET', '/api/publications/' + published.id)).content.files
    // Make the original upload eligible for collection. The copy keeps the verified bytes.
    await ctx.database.pool.query(
      "UPDATE execution_files SET linked_at=NULL,touched_at=now()-interval '2 days' WHERE id=$1",
      [file.id],
    )
    await ctx.database.pool.query(
      "UPDATE execution_file_grants SET expires_at=now()-interval '1 second' WHERE file_id=$1",
      [file.id],
    )
    await ctx.files.collect()
    assert.equal((await api('GET', '/api/files/' + file.id)).status, 404)
    assert.deepEqual(
      Buffer.from(
        await (
          await api('GET', '/api/publications/' + published.id + '/files/' + detached.id)
        ).arrayBuffer(),
      ),
      bytes,
    )
    const group = await json('POST', '/api/groups', {
      requestId: randomUUID(),
      name: '摘要交接',
      employeeIds: [target.employees[0].id],
    })
    const root = '/api/groups/' + group.id
    const posted = await json('POST', root + '/messages', {
      requestId: randomUUID(),
      body: '',
      publishedArtifacts: [{ id: published.id, digest: published.digest }],
    })
    await page.goto(base + '/#groups?group=' + group.id)
    await page
      .locator('[data-group-message]')
      .getByRole('button', { name: /摘要\.txt/ })
      .click()
    const groupCopy = page.getByRole('dialog', { name: '摘要.txt', exact: true })
    const preview = groupCopy.getByRole('button', { name: '摘要.txt', exact: true })
    const receiptPath = root + '/messages/' + posted.id + '/published-artifacts/' + published.id
    const copyFile = receiptPath + '/files/' + detached.id
    const fileReads = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === copyFile) fileReads.push(request.method())
    })
    await preview.hover()
    await page.mouse.down()
    const held = holdSuccessfulResponses('GET', receiptPath)
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      assert.equal(await held.received, 200)
      await preview.waitFor({ state: 'hidden' })
      await page.mouse.up()
      assert.equal(await page.getByRole('dialog').locator('pre').count(), 0)
      assert.deepEqual(fileReads, [])
    } finally {
      held.release()
    }
    assert.equal(await groupCopy.locator('pre').innerText(), '登记后的固定文件正文。')
    assert.equal(
      (await json('GET', root + '/published-artifacts')).items[0].digest,
      published.digest,
    )
    const exported = page.waitForEvent('download')
    await groupCopy.locator('a[download]').click()
    assert.deepEqual(await readFile(await (await exported).path()), bytes)
    await json('POST', '/api/publications/' + published.id + '/withdraw', {
      requestId: randomUUID(),
      digest: published.digest,
    })
    await page.getByRole('alert').filter({ hasText: '该成果不可用' }).waitFor()
    assert.equal(await page.getByRole('dialog').locator('pre').count(), 0)
    assert.equal((await api('GET', copyFile)).status, 410)
  },
)
