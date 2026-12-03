import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { access, readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { terminalInputQueue } from '../../packages/teloa/workbench/src/client/terminals/terminal-input.ts'
import { terminalPart, terminalWindow } from '../../packages/teloa/protocol/lib/index.js'

test('PTY input keeps multibyte pastes and resizes ordered inside one acknowledged attachment', () => {
  const sent = []
  const queue = terminalInputQueue((frame) => sent.push(frame))
  assert.ok(queue.write('a'))
  assert.ok(queue.resize(90, 24))
  assert.ok(queue.resize(92, 24))
  const pasted = '甲'.repeat(Math.floor(terminalPart / 3)) + '🎨尾'
  assert.ok(queue.write(pasted))
  assert.ok(queue.write('。'))
  assert.deepEqual(sent, [{ type: 'write', text: 'a', sequence: 1 }])
  assert.equal(queue.acknowledge(2), false)
  assert.ok(queue.acknowledge(1))
  assert.deepEqual(sent[1], { type: 'resize', cols: 92, rows: 24, sequence: 2 })
  assert.ok(queue.acknowledge(2))
  assert.ok(queue.acknowledge(3))
  assert.equal(
    sent
      .slice(2)
      .map((frame) => frame.text)
      .join(''),
    pasted + '。',
  )
  assert.ok(sent.slice(2).every((frame) => Buffer.byteLength(frame.text) <= terminalPart))
  assert.ok(sent.slice(2).every((frame) => frame.text.isWellFormed()))
  assert.ok(queue.write('pending'))
  assert.equal(queue.write('x'.repeat(terminalWindow)), false)
  queue.discardQueued()
  assert.ok(queue.acknowledge(4))
  assert.equal(sent.length, 4)
})

test(
  'six Firefox tabs keep one chat stream and approve work during a stalled manual terminal',
  { timeout: 125000 },
  async (t) => {
    let phase = 'preparing paired environments'
    t.after(() => {
      if (phase) t.diagnostic('Last terminal check: ' + phase)
    })
    const questions = []
    const releaseReply = Promise.withResolvers()
    const f = await pairedEnvironments(
      t,
      () => releaseReply.promise,
      async (turn) => {
        questions.push(JSON.parse(turn.text))
        return 'A private explanation.'
      },
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    try {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1320, height: 820 },
      })
      const errors = []
      context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)))
      await context.addInitScript(() => {
        const changes = []
        const observe = (notice) => {
          if (notice?.type === 'change') changes.push(notice.change)
        }
        globalThis.receivedWorkbenchChanges = changes
        const NativeChannel = globalThis.BroadcastChannel
        globalThis.BroadcastChannel = class extends NativeChannel {
          constructor(name) {
            super(name)
            if (name.startsWith('teloa-workbench:'))
              this.addEventListener('message', ({ data }) => observe(data?.notice))
          }
        }
        const Native = globalThis.EventSource,
          active = new Set()
        globalThis.EventSource = class extends Native {
          constructor(...args) {
            super(...args)
            active.add(this)
            this.addEventListener('change', (event) => observe(JSON.parse(event.data)))
          }
          close() {
            active.delete(this)
            super.close()
          }
        }
        globalThis.openWorkbenchStreams = () =>
          [...active].filter((s) => s.url.includes('/workbench/events') && s.readyState === 1)
            .length
        const Socket = globalThis.WebSocket
        const meter = {
          hold: false,
          debt: 0,
          loseEnterAck: false,
          unconfirmedSequence: 0,
          writesAfterEnter: 0,
          lostAcks: 0,
          holdInputAcks: false,
          heldInputAcks: [],
          releaseInputAcks() {
            this.holdInputAcks = false
            for (const [socket, data] of this.heldInputAcks.splice(0)) {
              if (socket.readyState === Socket.OPEN)
                socket.dispatchEvent(new globalThis.MessageEvent('message', { data }))
            }
          },
          bytes: 0,
          socket: null,
          flush: () => {
            meter.hold = false
            if (meter.debt)
              Socket.prototype.send.call(
                meter.socket,
                JSON.stringify({ type: 'credit', bytes: meter.debt }),
              )
            meter.debt = 0
          },
        }
        globalThis.terminalMeter = meter
        globalThis.WebSocket = class extends Socket {
          constructor(...args) {
            super(...args)
            if (this.url.endsWith('/workbench/terminal')) {
              meter.socket = this
              this.addEventListener('message', (e) => {
                if (typeof e.data !== 'string') meter.bytes += e.data.byteLength ?? e.data.size
                else if (meter.holdInputAcks && JSON.parse(e.data).type === 'ack') {
                  meter.heldInputAcks.push([this, e.data])
                  e.stopImmediatePropagation()
                } else if (meter.loseEnterAck) {
                  const frame = JSON.parse(e.data)
                  if (frame.type === 'ack' && frame.sequence === meter.unconfirmedSequence) {
                    meter.lostAcks++
                    e.stopImmediatePropagation()
                  }
                }
              })
            }
          }
          send(value) {
            if (this.url.endsWith('/workbench/terminal') && typeof value === 'string') {
              const frame = JSON.parse(value)
              if (meter.loseEnterAck && frame.type === 'write') {
                if (meter.unconfirmedSequence) meter.writesAfterEnter++
                else if (frame.text.includes('\r')) meter.unconfirmedSequence = frame.sequence
              }
              if (meter.hold && frame.type === 'credit') {
                meter.debt += frame.bytes
                return
              }
            }
            return super.send(value)
          }
        }
      })
      const login = await context.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
      assert.ok(login.ok())
      phase = 'opening six conversations'
      const tabs = await Promise.all(
        Array.from({ length: 6 }, async () => {
          const p = await context.newPage()
          p.setDefaultTimeout(12000)
          const [placement] = await Promise.all([
            p.waitForResponse(f.base + f.root + '/context', { timeout: 45000 }),
            p.goto(f.base + '/#conversation=' + f.conversation.id, {
              waitUntil: 'commit',
              timeout: 45000,
            }),
          ])
          assert.ok(placement.ok())
          assert.equal(placement.request().method(), 'GET')
          assert.equal((await placement.json()).environmentId, f.personal.id)
          await p.locator('[data-conversation-place="' + f.conversation.id + '"]').waitFor()
          return p
        }),
      )
      const [page, chat, approval] = tabs,
        streams = async () =>
          (
            await Promise.all(tabs.map((p) => p.evaluate(() => globalThis.openWorkbenchStreams())))
          ).reduce((a, b) => a + b, 0)
      await until(streams, (n) => n === 1, 'one shared SSE')
      phase = 'opening the terminal and its side chat'
      await page.getByRole('button', { name: '工具侧栏', exact: true }).click()
      const files = page.locator('[data-environment-files]'),
        button = (loc, name) => loc.getByRole('button', { name, exact: true })
      await button(files, '新建终端').click()
      const terminal = files.locator('[data-sidebar-terminal]'),
        input = page.getByRole('textbox', { name: '终端输入' })
      await page.waitForSelector('[data-terminal-state=connected]')
      const command = async (text) => {
        await input.focus()
        await input.pressSequentially(text, { delay: 20 })
        await input.press('Enter')
      }
      await command("printf 'one\\n' >> ui-once; printf 'chosen-%s\\nselection%s\\n' quote example")
      await terminal
        .locator('.xterm-rows')
        .getByText('chosen-quote', { exact: true })
        .first()
        .waitFor()
      await button(terminal, '问一下').click()
      const side = page.locator('[data-private-side-chat]'),
        field = side.getByLabel('选中要使用的原文')
      await field.evaluate((el) => {
        const start = el.value.indexOf('chosen-quote')
        if (start < 0) throw Error('missing terminal quote')
        el.setSelectionRange(start, start + 12)
        el.dispatchEvent(new Event('select', { bubbles: true }))
      })
      await button(side, '问一下').click()
      await side.getByRole('blockquote').getByText('chosen-quote', { exact: true }).waitFor()
      await side.getByRole('textbox', { name: '就选中的内容提问' }).fill('What does that mean?')
      await button(side, '发送问题').click()
      await side.getByText('A private explanation.', { exact: true }).waitFor()
      await button(side, '关闭').click()
      assert.equal(questions.length, 1)
      assert.equal(questions[0].excerpt, 'chosen-quote')
      const excerpt = 'selectionexample'
      const excerptCell = terminal
        .locator('.xterm-rows')
        .getByText(excerpt, { exact: true })
        .first()
      const point = await excerptCell.evaluate((cell) => {
        const range = cell.ownerDocument.createRange()
        range.selectNodeContents(cell)
        const box = range.getBoundingClientRect()
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      })
      await page.mouse.dblclick(point.x, point.y)
      await button(terminal, '问一下').click()
      assert.equal(await field.inputValue(), excerpt)
      assert.deepEqual(await field.evaluate((el) => [el.selectionStart, el.selectionEnd]), [
        0,
        excerpt.length,
      ])
      await button(side, '关闭').click()
      await files.getByRole('tab', { name: '终端 1', exact: true }).dblclick()
      await files.getByRole('textbox', { name: '终端名称' }).fill('测试终端')
      await files.getByRole('textbox', { name: '终端名称' }).press('Enter')
      await files.getByRole('tab', { name: '测试终端' }).waitFor()
      const separator = files.getByRole('separator')
      const before = (await files.boundingBox()).width
      await separator.focus()
      await separator.press('ArrowLeft')
      assert.ok((await files.boundingBox()).width > before)
      await page.evaluate(() => {
        globalThis.terminalMeter.hold = true
        globalThis.terminalMeter.holdInputAcks = true
      })
      const baseline = process.memoryUsage().rss
      await command("head -c 33554432 /dev/zero | tr '\\000' 'x'; touch terminal-output-finished")
      await page.waitForFunction(() => globalThis.terminalMeter.heldInputAcks.length > 0)
      assert.equal(
        await terminal.getAttribute('data-terminal-state'),
        'connected',
        'ordinary typing must survive delayed acknowledgements on the same terminal',
      )
      await page.evaluate(() => globalThis.terminalMeter.releaseInputAcks())
      phase = 'waiting for the terminal output window to fill'
      await page.waitForFunction(() => globalThis.terminalMeter.debt >= 60000)
      const bytes = await page.evaluate(() => globalThis.terminalMeter.bytes)
      phase = 'sending a chat while terminal output is stalled'
      const text = '保持连接的合成对话'
      const releaseHistory = Promise.withResolvers()
      let held = false
      const historyPath = (url) =>
        url.pathname === f.root + '/messages' && url.searchParams.has('after')
      const holdHistory = async (route) => {
        if (held || route.request().method() !== 'GET') return route.continue()
        held = true
        await releaseHistory.promise
        await route.fulfill({ status: 503, json: { error: 'synthetic_history_unavailable' } })
      }
      await chat.route(historyPath, holdHistory)
      try {
        await chat.locator('[data-composer-input]').fill(text)
        const [sent] = await Promise.all([
          chat.waitForResponse(
            (response) =>
              response.url() === f.base + f.root + '/messages' &&
              response.request().method() === 'POST',
          ),
          button(chat, '发送消息').click(),
        ])
        assert.ok(sent.ok(), 'the browser submits the message before waiting for its reply')
        const { executionId } = await sent.json()
        await until(() => held, Boolean, 'the sender starts reading history')
        releaseReply.resolve()
        const { messages } = await until(
          () => f.json('GET', f.root + '/messages'),
          ({ messages }) => messages.some((message) => message.body === 'personal default'),
          'the platform stores the original Node reply before the history read fails',
        )
        const [prompt, reply] = messages
        assert.equal(messages.length, 2)
        assert.equal(prompt.body, text)
        assert.equal(prompt.executionId, executionId)
        assert.equal(reply.executionId, executionId)
        await chat.waitForFunction(
          ({ messageId, executionId }) => {
            const changes = globalThis.receivedWorkbenchChanges
            return (
              changes.some(
                (change) => change.kind === 'messageChanged' && change.messageId === messageId,
              ) &&
              changes.some(
                (change) =>
                  change.kind === 'executionChanged' &&
                  change.executionId === executionId &&
                  change.state === 'completed',
              )
            )
          },
          { messageId: reply.id, executionId },
        )
        phase = 'reconciling confirmed chat after its earlier history read fails'
        releaseHistory.resolve()
        await chat
          .locator('[data-message-id="' + reply.id + '"]')
          .filter({ hasNot: chat.locator('[data-streaming]') })
          .locator('[data-message-body]')
          .getByText('personal default', { exact: true })
          .waitFor()
        assert.equal(f.turns.length, 1)
      } finally {
        releaseHistory.resolve()
        releaseReply.resolve()
        await chat.unroute(historyPath, holdHistory)
      }
      phase = 'approving work while terminal output is stalled'
      const grant = await f.json('POST', '/api/tool-grants', {
        tool: 'synthetic',
        action: 'review',
        target: 'fixture',
        account: 'owner',
        environmentId: f.personal.id,
      })
      const work = await f.json('POST', f.root + '/work', {
        requestId: randomUUID(),
        title: '合成终端联验',
        parameters: { value: 1 },
        grantId: grant.id,
      })
      await approval.evaluate(() => {
        globalThis.location.hash = 'attention'
      })
      await approval
        .locator('[data-attention-id="' + work.approvalId + '"]')
        .getByRole('button')
        .click()
      await button(approval.getByRole('dialog'), '允许一次').click()
      const approved = await until(
        () => f.json('GET', '/api/approvals/' + work.approvalId),
        (w) => w.approval === 'approved',
        'approval with a slow terminal',
      )
      assert.equal(approved.digest, work.digest)
      assert.equal(await streams(), 1)
      await assert.rejects(access(join(f.personal.directory, 'terminal-output-finished')))
      assert.ok((await page.evaluate(() => globalThis.terminalMeter.bytes)) - bytes <= 8192)
      const rssGrowth = Math.max(0, process.memoryUsage().rss - baseline)
      assert.ok(
        rssGrowth < 100 * 1024 * 1024,
        'platform test process RSS remained bounded: ' + rssGrowth,
      )
      await input.focus()
      await page.keyboard.press('Control+c')
      await page.evaluate(() => globalThis.terminalMeter.flush())
      await command("printf 'resumed-%s\\n' input")
      await terminal
        .locator('.xterm-rows')
        .getByText('resumed-input', { exact: true })
        .first()
        .waitFor()
      const id = await terminal.getAttribute('data-sidebar-terminal')
      await page.evaluate(() => {
        globalThis.terminalMeter.loseEnterAck = true
      })
      await command("printf 'single\\n' >> uncertain-input")
      await until(
        () => readFile(join(f.personal.directory, 'uncertain-input'), 'utf8').catch(() => ''),
        (s) => s === 'single\n',
        'input executed without its browser acknowledgement',
      )
      await page.waitForFunction(() => globalThis.terminalMeter.lostAcks > 0)
      await command('touch discarded-input')
      assert.equal(await page.evaluate(() => globalThis.terminalMeter.writesAfterEnter), 0)
      phase = 'reconnecting after losing an input acknowledgement'
      await page.evaluate(() => globalThis.terminalMeter.socket.close())
      await page.evaluate(() => {
        globalThis.terminalMeter.loseEnterAck = false
      })
      await button(terminal, '重新连接').waitFor()
      await page.getByRole('combobox', { name: '执行环境' }).selectOption(f.container.id)
      await button(terminal, '重新连接').click()
      await page.waitForSelector('[data-terminal-state=connected]')
      assert.equal(await terminal.getAttribute('data-sidebar-terminal'), id)
      await button(terminal, '起始目录 · ' + basename(f.personal.directory)).click()
      const originalLocation = page.getByRole('tooltip').filter({ hasText: f.personal.directory })
      await originalLocation.waitFor()
      assert.ok((await originalLocation.innerText()).includes('执行环境 · personal'))
      await page.keyboard.press('Escape')
      await originalLocation.waitFor({ state: 'hidden' })
      await command('echo reconnect-ready > terminal-reconnected')
      await until(
        () => readFile(join(f.personal.directory, 'terminal-reconnected'), 'utf8').catch(() => ''),
        (s) => s === 'reconnect-ready\n',
        'new user input reached the original PTY after reconnect',
      )
      await assert.rejects(access(join(f.personal.directory, 'discarded-input')), {
        code: 'ENOENT',
      })
      assert.equal(await readFile(join(f.personal.directory, 'ui-once'), 'utf8'), 'one\n')
      assert.equal(
        await readFile(join(f.personal.directory, 'uncertain-input'), 'utf8'),
        'single\n',
      )
      await page.getByLabel('会话选项', { exact: true }).click()
      await page.getByRole('menuitem', { name: '侧聊记录' }).click()
      await button(side, 'chosen-quote').click()
      await side.getByText('A private explanation.', { exact: true }).waitFor()
      assert.ok(
        !(await f.json('GET', f.root + '/messages')).messages.some((m) =>
          m.body.includes('chosen-quote'),
        ),
      )
      await button(side.locator('[data-role=assistant]'), '带回主聊').press('Enter')
      await side.getByLabel('选中要使用的原文').evaluate((field) => {
        const selected = 'explanation.'
        const offset = field.value.indexOf(selected)
        if (offset < 0) throw Error('original side answer unavailable')
        field.focus()
        field.setSelectionRange(offset, offset + selected.length)
        field.dispatchEvent(new Event('select', { bubbles: true }))
      })
      await button(side, '带回主聊').click()
      await side.getByText('选段已带回主聊。', { exact: true }).waitFor()
      const returned = (await f.json('GET', f.root + '/messages')).messages.map((row) => row.body)
      assert.equal(returned.filter((text) => text === 'explanation.').length, 1)
      assert.ok(
        returned.every(
          (text) => !text.includes('chosen-quote') && !text.includes('A private explanation.'),
        ),
      )
      assert.equal(questions.length, 1)
      assert.deepEqual(errors, [])
      t.diagnostic(
        'Six Firefox tabs, one shared SSE. Platform test process RSS growth ' +
          rssGrowth +
          ' bytes while terminal credits were held.',
      )
      phase = ''
    } finally {
      releaseReply.resolve()
      await browser.close()
    }
  },
)
