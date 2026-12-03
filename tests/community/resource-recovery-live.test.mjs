import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { appendWorkbenchChange } from '../../packages/teloa/platform/lib/domains/events/index.js'
import { contentDigest, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { until } from './compose-project.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'the original recovery dock reads accepted attachment failures and restores only the selected text',
  { timeout: 150000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const conversation = (await f.json('POST', '/conversations/assistant')).id
    const root = '/conversations/' + conversation
    const recovery = root + '/resource-recovery'
    const other = (await f.json('POST', '/conversations')).id
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const desktop = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    const mobile = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    for (const page of [desktop, mobile]) {
      assert.ok(
        (
          await page.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
    }
    const open = async (page, id) => {
      await page.goto(f.base + '/#conversation=' + id, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-conversation-session="' + id + '"]').waitFor()
    }
    const first = await f.json('POST', root + '/messages', {
      requestId: randomUUID(),
      text: '正常办理的请求',
    })
    await until(
      () => f.json('GET', '/executions/' + first.executionId),
      (r) => r.state === 'completed',
      'control conversation turn',
    )
    const fileName = '验收用附件.txt'
    const bytes = Buffer.from(
      'This synthetic attachment must never appear in the recovery records.',
    )
    const requests = []
    const damaged = new Set()
    const readDuringDelivery = new Set()
    const content = f.ctx.files.content
    const part = content.part.bind(content)
    content.part = async (file, number) => {
      const result = await part(file, number)
      if (!damaged.has(file.id)) return result
      readDuringDelivery.add(file.id)
      return Buffer.alloc(result.length, 88)
    }
    async function loseAttachment(number) {
      const uploadRoot = root + '/attachment-uploads'
      const upload = await f.json('POST', uploadRoot, {
        requestId: randomUUID(),
        name: fileName,
        mediaType: 'text/plain',
        bytes: bytes.length,
        digest: sha256(bytes),
      })
      const path = uploadRoot + '/' + upload.id
      assert.ok(
        (
          await desktop.request.put(f.base + path + '/parts/0', {
            data: bytes,
            headers: {
              'content-type': 'application/octet-stream',
              'content-digest': contentDigest(sha256(bytes)),
            },
          })
        ).ok(),
      )
      assert.equal((await f.json('POST', path + '/complete', {})).complete, true)
      const { rows } = await f.ctx.database.pool.query(
        'SELECT file_id FROM conversation_attachment_uploads WHERE id=$1',
        [upload.id],
      )
      const file = join(f.dir, 'sealed', rows[0].file_id, 'content')
      const text = '核对第 ' + number + ' 份合成清单。'
      const input = { requestId: randomUUID(), text, attachments: [upload.id] }
      if (number === 1) {
        await rename(file, file + '.held')
        assert.equal((await f.api('POST', root + '/messages', input)).status, 409)
        assert.deepEqual((await f.json('GET', recovery)).items, [])
        await rename(file + '.held', file)
      }
      damaged.add(rows[0].file_id)
      const run = await f.json('POST', root + '/messages', input)
      const history = await until(
        () => f.json('GET', root + '/messages'),
        (h) => h.latestExecution?.id === run.executionId && h.latestExecution.state === 'failed',
        'accepted message with failed attachment delivery',
      )
      assert.equal(history.latestExecution.reason, 'message_attachments_unavailable')
      assert.equal((await f.json('POST', root + '/messages', input)).executionId, run.executionId)
      const message = history.messages.find((m) => m.id === run.inputMessageId)
      requests.push({
        executionId: run.executionId,
        messageId: message.id,
        cursor: message.cursor,
        turn: number + 1,
        sentAt: message.createdAt,
        text,
        attachmentCount: 1,
      })
    }
    await open(desktop, conversation)
    await loseAttachment(1)
    const composerState = await f.json('GET', root + '/composer-state')
    assert.equal(composerState.hasMessages, true)
    assert.equal(composerState.latestExecution.reason, 'message_attachments_unavailable')
    assert.deepEqual(composerState.failedInput, {
      id: requests[0].messageId,
      executionId: requests[0].executionId,
    })
    const summary = desktop.locator('summary').filter({ hasText: '资料读取失败记录' })
    await summary.press('Enter')
    const earliest = desktop.getByRole('region', { name: '资料失败 · 第 2 轮', exact: true })
    await earliest.getByText(requests[0].text, { exact: true }).waitFor()
    await earliest.getByText('未能读取这条消息的附件。', { exact: true }).waitFor()
    const editor = desktop.locator('[data-composer-input][contenteditable=true]')
    await editor.fill('保留本人正在写的草稿')
    assert.ok(await earliest.getByRole('button', { name: '恢复到输入框' }).isDisabled())
    await desktop.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => {
            globalThis.recoveredClipboard = text
          },
        },
      })
    })
    await earliest.getByRole('button', { name: '复制文字' }).press('Enter')
    await desktop.waitForFunction(
      (text) => globalThis.recoveredClipboard === text,
      requests[0].text,
    )
    assert.equal(await editor.innerText(), '保留本人正在写的草稿')
    await editor.fill('')
    await earliest.getByRole('button', { name: '恢复到输入框' }).press('Enter')
    assert.equal(await editor.innerText(), requests[0].text)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await summary.locator('..').screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'live-resource-recovery-desktop.png'),
      })
    }
    for (let n = 2; n <= 11; n++) await loseAttachment(n)
    const newest = await f.json('GET', recovery)
    assert.equal(newest.conversationId, conversation)
    assert.deepEqual(newest.items, requests.slice(1).reverse())
    assert.equal(newest.next, requests[1].cursor)
    assert.deepEqual((await f.json('GET', recovery + '?before=' + newest.next)).items, [
      requests[0],
    ])
    assert.equal((await f.api('GET', recovery + '?before=invalid')).status, 400)
    assert.equal((await f.api('GET', recovery + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', recovery, undefined, '')).status, 401)
    assert.deepEqual(
      (await f.json('GET', '/conversations/' + other + '/resource-recovery')).items,
      [],
    )
    assert.equal(f.privateRuns.length, 1)
    assert.equal(readDuringDelivery.size, requests.length)
    f.ctx.nodes.closeConnections()
    await until(
      () => f.json('GET', '/api/deployment/components'),
      (info) =>
        info.targets.some((item) => item.nodeId === f.pairing.binding.nodeId && !item.online),
      'original Node is offline',
    )
    await desktop.close()
    await open(mobile, conversation)
    await mobile.getByText('资料读取失败记录 · 10', { exact: true }).press('Enter')
    const recent = mobile.getByRole('region', { name: '资料失败 · 第 12 轮', exact: true })
    await recent.getByText(requests.at(-1).text, { exact: true }).waitFor()
    if (process.env.TELOA_UI_EVIDENCE)
      await recent.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'live-resource-recovery-narrow.png'),
      })
    const old = mobile.getByRole('region', { name: '资料失败 · 第 2 轮', exact: true })
    const dock = recent.locator('xpath=ancestor::details')
    const older = dock.getByRole('button', { name: '更早记录' })
    const head = f.holdSuccessfulResponses('GET', recovery)
    try {
      const refresh = dock.getByRole('button', { name: '刷新', exact: true })
      await refresh.press('Enter')
      assert.equal(await head.received, 200)
      await refresh.focus()
      assert.ok(
        await refresh.evaluate((button) => button.ownerDocument.activeElement === button),
        'refresh remains a keyboard target while the page is being checked',
      )
      await mobile.keyboard.press('Enter')
      assert.ok(await dock.evaluate((panel) => panel.open))
      assert.ok(
        await older.isEnabled(),
        'checking the first page still allows opening the older accepted requests',
      )
      const earlierPath = recovery + '?before=' + newest.next
      const pending = f.holdSuccessfulResponses('GET', earlierPath)
      const nextResponse = mobile.waitForResponse((r) => r.url() === f.base + earlierPath && r.ok())
      void nextResponse.catch(() => {})
      try {
        await older.press('Enter')
        assert.equal(await pending.received, 200)
        // A delayed notice for an already failed earlier execution arrives while the user is paging.
        const refreshedMessages = mobile.waitForResponse(
          (r) => r.url().startsWith(f.base + root + '/messages?after=') && r.ok(),
        )
        await f.ctx.database.transaction((c) =>
          appendWorkbenchChange(c, f.pairing.binding.workspaceId, {
            kind: 'executionChanged',
            conversationId: conversation,
            executionId: requests[0].executionId,
            state: 'failed',
          }),
        )
        await refreshedMessages
        assert.equal(
          pending.wasCancelled(),
          false,
          'a background notice must not discard the open page request',
        )
      } finally {
        pending.release()
      }
      const next = await nextResponse
      assert.deepEqual((await next.json()).items, [requests[0]])
    } finally {
      head.release()
    }
    await old.getByText(requests[0].text, { exact: true }).waitFor()
    const [rechecked] = await Promise.all([
      mobile.waitForResponse((r) => r.url() === f.base + recovery && r.ok()),
      dock.getByRole('button', { name: '刷新', exact: true }).press('Enter'),
    ])
    assert.equal((await rechecked.json()).conversationId, conversation)
    await dock.locator('[aria-busy="false"]').waitFor()
    await old.getByText(requests[0].text, { exact: true }).waitFor()
    await old.getByRole('button', { name: '恢复到输入框' }).press('Enter')
    assert.equal(await mobile.locator('[data-composer-input]').innerText(), requests[0].text)
    await open(mobile, other)
    assert.equal(await mobile.locator('summary').filter({ hasText: '资料读取失败记录' }).count(), 0)
    const history = (await f.json('GET', root + '/messages')).messages
    assert.equal(history.filter((item) => item.role === 'user').length, 12)
    assert.equal(f.privateRuns.length, 1)
  },
)
