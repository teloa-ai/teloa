import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { contentDigest, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

test('reading the primary assistant does not create it; backward and forward history retain the same scoped message IDs', async (t) => {
  const { json, api, ctx } = await protocolFixture(t, { pairAssistant: false })
  assert.deepEqual(await json('GET', '/conversations/assistant'), { id: null })
  const adHoc = await json('POST', '/conversations', {})
  assert.deepEqual(await json('GET', '/conversations/assistant'), { id: null })
  const { id } = await json('POST', '/conversations/assistant', {})
  assert.equal((await json('GET', '/conversations/assistant')).id, id)
  const seed = (team) =>
    ctx.database.pool.query(
      "INSERT INTO conversation_messages(id,conversation_id,role,body) SELECT gen_random_uuid(),$1,'user','synthetic-'||n FROM generate_series(1,103) n ORDER BY n",
      [team],
    )
  await seed(id)
  await seed(adHoc.id)
  const path = '/conversations/' + id + '/messages'
  const newest = await json('GET', path + '?before=latest')
  assert.equal(newest.hasMore, true)
  assert.equal(newest.messages[0].body, 'synthetic-4')
  const earlier = await json('GET', path + '?before=' + newest.messages[0].cursor)
  assert.deepEqual(
    earlier.messages.map((m) => m.body),
    ['synthetic-1', 'synthetic-2', 'synthetic-3'],
  )
  assert.equal(earlier.hasMore, false)
  const forward = await json('GET', path + '?after=' + earlier.cursor)
  assert.deepEqual(forward.messages, newest.messages)
  for (const query of ['?after=2&before=1', '?before=abc', '?before=9223372036854775808'])
    assert.equal((await api('GET', path + query)).status, 400)
  assert.equal((await api('GET', path + '?before=latest', undefined, '')).status, 401)
  assert.equal(
    (await api('GET', '/conversations/' + randomUUID() + '/messages?before=latest')).status,
    404,
  )
})

test(
  'copies confirmed private messages with their original attachment scope and reconciles the copy receipt',
  { timeout: 95000 },
  async (t) => {
    const f = await pairedEnvironments(t)
    const source = f.conversation.id
    const uploadRoot = f.root + '/attachment-uploads'
    const attachment = Buffer.from('immutable synthetic attachment')
    const digest = sha256(attachment)
    const file = await f.json('POST', uploadRoot, {
      requestId: randomUUID(),
      name: '资料.txt',
      mediaType: 'text/plain',
      bytes: attachment.length,
      digest,
    })
    const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
    const cookie = login.headers.get('set-cookie').split(';')[0]
    const put = await fetch(f.base + uploadRoot + '/' + file.id + '/parts/0', {
      method: 'PUT',
      headers: {
        cookie,
        'content-type': 'application/octet-stream',
        'content-digest': contentDigest(digest),
      },
      body: attachment,
    })
    assert.ok(put.ok)
    await f.json('POST', uploadRoot + '/' + file.id + '/complete', {})
    await f.json('POST', '/api/work/conversations/' + source + '/presentation', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'rename', title: '可复制的私人对话' },
    })
    await f.json('POST', f.root + '/messages', {
      requestId: randomUUID(),
      text: '先保存这一轮的私人原话',
      attachments: [file.id],
    })
    const history = await until(
      () => f.json('GET', f.root + '/messages'),
      (value) => value.latestExecution?.state === 'completed',
      'source reply confirmed',
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(14000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#conversations', { waitUntil: 'domcontentloaded' })
    const copyPath = '/api/work/conversations/' + source + '/copies'
    const sent = []
    await page.route(f.base + copyPath, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      sent.push(route.request().postDataJSON())
      if (sent.length !== 1) return route.continue()
      const committed = await route.fetch()
      assert.ok(committed.ok())
      await committed.dispose()
      await route.abort('connectionreset')
    })
    const row = page.locator('[data-session-id="' + source + '"]')
    const directory = page.locator('[data-teloa-pane="directory"]')
    async function copy() {
      await row.getByRole('button', { name: '管理「可复制的私人对话」', exact: true }).click()
      await directory.getByRole('button', { name: '创建副本', exact: true }).click()
    }
    await copy()
    await directory.getByRole('alert').waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await copy()
    const receipt = await f.json('GET', copyPath + '/' + sent[0].requestId)
    assert.equal(sent.length, 1)
    const target = receipt.conversationId,
      path = '/conversations/' + target + '/messages'
    await page.waitForURL((url) => url.hash.includes(target))
    const copied = await f.json('GET', path)
    assert.deepEqual(
      copied.messages.map((row) => [row.body, row.role]),
      history.messages.map((row) => [row.body, row.role]),
    )
    assert.ok(copied.messages.every((row) => !row.executionId))
    assert.deepEqual(copied.messages[0].attachments, history.messages[0].attachments)
    const attachmentId = copied.messages[0].attachments[0].id
    assert.equal((await f.api('GET', '/api/files/' + attachmentId, undefined, '')).status, 401)
    assert.deepEqual(
      Buffer.from(await (await f.api('GET', '/api/files/' + attachmentId)).arrayBuffer()),
      attachment,
    )
    assert.equal(copied.latestExecution, null)
    await f.json('POST', path, { requestId: randomUUID(), text: '从副本问第二句' })
    await until(
      () => f.json('GET', path),
      (value) => value.latestExecution?.state === 'completed',
      'independent copy reply',
    )
    assert.equal(f.turns.length, 2)
    assert.equal(f.turns[1].prior, undefined)
    assert.notEqual(f.turns[1].native, f.turns[0].native)
    assert.match(f.turns[1].text, /先保存这一轮的私人原话/u)
    assert.deepEqual((await f.json('GET', f.root + '/messages')).messages, history.messages)
  },
)

test(
  'after archiving the primary chat, the home and an already open mini chat use the same new conversation',
  { timeout: 100000 },
  async (t) => {
    const f = await pairedEnvironments(t)
    const originalId = f.conversation.id
    const presentation = '/api/work/conversations/' + originalId + '/presentation'
    await f.json('POST', presentation, {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'rename', title: '旧主聊验收' },
    })
    await f.json('POST', f.root + '/messages', {
      requestId: randomUUID(),
      text: '原主聊消息',
    })
    const original = await until(
      () => f.json('GET', f.root + '/messages'),
      (value) => value.latestExecution?.state === 'completed',
      'original primary turn completion',
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({ locale: 'zh-CN' })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const home = await context.newPage(),
      directory = await context.newPage()
    home.setDefaultTimeout(15000)
    directory.setDefaultTimeout(15000)
    await Promise.all([
      home.goto(f.base + '/', { waitUntil: 'domcontentloaded' }),
      directory.goto(f.base + '/#conversations', { waitUntil: 'domcontentloaded' }),
    ])
    const button = (scope, name) => scope.getByRole('button', { name, exact: true })
    await button(directory, '显示 Teloa 助手悬浮入口').click()
    await button(directory.locator('[data-assistant-companion]'), '继续对话').click()
    const panel = directory.locator('[data-assistant-mini-chat]')
    await panel.getByText('原主聊消息', { exact: true }).waitFor()
    const composer = panel.getByRole('textbox')
    await composer.fill('留在原主聊的小窗草稿')
    const pane = directory.locator('[data-teloa-pane="directory"]')
    await button(
      pane.locator('[data-session-id="' + originalId + '"]'),
      '管理「旧主聊验收」',
    ).click()
    await button(pane, '归档会话').click()
    const archived = await until(
      () => f.json('GET', presentation),
      (value) => value.archived,
      'original main chat archived',
    )
    assert.deepEqual([archived.archived, archived.isPrimary], [true, false])
    await panel.getByText('原主聊消息', { exact: true }).waitFor({ state: 'hidden' })
    await directory.locator('[data-assistant-mini-chat][data-phase="ready"]').waitFor()
    assert.equal(await composer.inputValue(), '')
    await composer.fill('新主聊小窗消息')
    await composer.press('Enter')
    await panel.getByText('新主聊小窗消息', { exact: true }).waitFor()
    const { id: replacement } = await f.json('GET', '/conversations/assistant')
    assert.notEqual(replacement, originalId)
    assert.equal((await f.json('GET', '/conversations')).conversations.length, 1)
    const full = home.locator('[data-composer-input]')
    await full.fill('新主聊首页消息')
    await full.press('Enter')
    await panel.getByText('新主聊首页消息', { exact: true }).waitFor()
    assert.equal((await f.json('GET', '/conversations/assistant')).id, replacement)
    assert.deepEqual((await f.json('GET', f.root + '/messages')).messages, original.messages)
    const restored = await f.json('POST', presentation, {
      requestId: randomUUID(),
      expectedRevision: archived.revision,
      change: { kind: 'restore' },
    })
    assert.deepEqual([restored.archived, restored.isPrimary], [false, false])
    assert.equal((await f.json('GET', '/conversations/assistant')).id, replacement)
  },
)

test(
  'Firefox resumes the original chat from settings, reconciles a lost send receipt, and preserves both drafts',
  { timeout: 115000 },
  async (t) => {
    const gate = Promise.withResolvers()
    const f = await pairedEnvironments(t, async (turn) => {
      turn.onText('小窗里的临时回复')
      await gate.promise
      return '从设置收到的正式回复'
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    try {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1370, height: 900 },
      })
      await context.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
      const page = await context.newPage(),
        full = await context.newPage(),
        errors = []
      for (const p of [page, full]) {
        p.setDefaultTimeout(12000)
        p.on('pageerror', (e) => errors.push(e.message))
      }
      const button = (scope, name) => scope.getByRole('button', { name, exact: true })
      const openMain = f.base + '/#conversation=' + f.conversation.id
      await Promise.all([
        page.goto(openMain, { waitUntil: 'domcontentloaded' }),
        full.goto(openMain, { waitUntil: 'domcontentloaded' }),
      ])
      const composer = page.locator('[data-composer-input]')
      await page.locator('[data-conversation-place]').waitFor()
      await composer.fill('完整会话原有的草稿')
      await button(page, '设置').click()
      await button(page, '显示 Teloa 助手悬浮入口').click()
      const pet = page.locator('[data-assistant-companion]'),
        panel = page.locator('[data-assistant-mini-chat]')
      await button(pet, '继续对话').click()
      const input = panel.getByRole('textbox')
      await panel
        .locator('details')
        .getByText(/Docker/)
        .waitFor()
      const requests = []
      await page.route('**' + f.root + '/messages', async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        requests.push(route.request().postDataJSON())
        if (requests.length === 1) {
          await route.fetch()
          return route.abort('failed')
        }
        return route.continue()
      })
      await input.fill('从设置询问同一个助手')
      await input.press('Enter')
      await panel
        .getByRole('alert')
        .getByText(/发送回执/)
        .waitFor()
      await panel.locator('[data-state=streaming]').getByText('小窗里的临时回复').waitFor()
      await full.locator('[data-streaming]').getByText('小窗里的临时回复').waitFor()
      await button(panel, '发送').click()
      await until(
        () => requests.length,
        (n) => n === 2,
        'explicit receipt retry',
      )
      assert.equal(requests[0].requestId, requests[1].requestId)
      gate.resolve()
      await panel.getByRole('log').getByText('从设置收到的正式回复', { exact: true }).waitFor()
      await full.getByRole('log').getByText('从设置收到的正式回复', { exact: true }).waitFor()
      const durable = await f.json('GET', f.root + '/messages')
      assert.deepEqual(
        durable.messages.map((x) => x.body),
        ['从设置询问同一个助手', '从设置收到的正式回复'],
      )
      for (const item of durable.messages) {
        assert.equal(await panel.locator('[data-message-id="' + item.id + '"]').count(), 1)
        assert.equal(await full.locator('[data-message-id="' + item.id + '"]').count(), 1)
      }
      assert.equal(f.turns.length, 1)
      assert.equal((await f.json('GET', '/conversations')).conversations.length, 1)
      const desktop = page.viewportSize()
      for (const [label, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await panel.getByRole('log').getByText('从设置收到的正式回复', { exact: true }).waitFor()
        await until(
          () =>
            panel.evaluate((el) => {
              const rect = el.getBoundingClientRect()
              return (
                rect.left >= 0 &&
                rect.top >= 0 &&
                rect.right <= globalThis.innerWidth &&
                rect.bottom <= globalThis.innerHeight &&
                el.scrollWidth <= el.clientWidth
              )
            }),
          Boolean,
          'whole quick chat within the ' + label + ' viewport',
          5000,
        )
        if (process.env.TELOA_UI_EVIDENCE) {
          await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
          await panel.screenshot({
            path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-quick-chat-' + label + '.png'),
            mask: [panel.locator('details > summary')],
            maskColor: '#dedbd6',
            animations: 'disabled',
          })
        }
      }
      await page.setViewportSize(desktop)
      await input.fill('保留小窗草稿')
      await button(panel, '关闭小窗').click()
      await button(pet, '继续对话').click()
      assert.equal(await panel.getByRole('textbox').inputValue(), '保留小窗草稿')
      await button(panel, '打开完整会话').click()
      await panel.getByText(/完整会话已有草稿/).waitFor()
      await page.locator('[data-conversation-place="' + f.conversation.id + '"]').waitFor()
      await until(
        () => composer.innerText(),
        (value) => value === '完整会话原有的草稿',
        'original draft after main conversation mounts',
      )
      await composer.fill('')
      await button(panel, '打开完整会话').click()
      await panel.waitFor({ state: 'detached' })
      await until(
        () => composer.innerText(),
        (x) => x === '保留小窗草稿',
        'quick draft handed to original composer',
      )
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.locator('[data-conversation-place]').waitFor()
      assert.equal(await composer.innerText(), '保留小窗草稿')
      await button(page, '隐藏 Teloa 助手悬浮入口').click()
      assert.equal(await pet.count(), 0)
      assert.deepEqual(errors, [])
    } finally {
      gate.resolve()
      await browser.close()
    }
  },
)

test(
  'the floating assistant stays on its primary chat over another conversation, pages older history, and clears drafts on sign-out',
  { timeout: 90000 },
  async (t) => {
    const f = await pairedEnvironments(t)
    const other = await f.json('POST', '/conversations', {})
    await f.ctx.database.pool.query(
      "INSERT INTO conversation_messages(id,conversation_id,role,body) SELECT gen_random_uuid(),$1,'user','original-historical-'||n FROM generate_series(1,102) n ORDER BY n",
      [f.conversation.id],
    )
    await f.ctx.database.pool.query(
      "INSERT INTO conversation_messages(id,conversation_id,role,body) VALUES(gen_random_uuid(),$1,'user','Only in the other conversation')",
      [other.id],
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    try {
      const context = await browser.newContext({
        locale: 'en',
        viewport: { width: 1300, height: 950 },
      })
      await context.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      await page.goto(f.base + '/#conversation=' + other.id, { waitUntil: 'domcontentloaded' })
      const full = page.locator('[data-authenticated-conversation]')
      await full
        .getByRole('log')
        .getByText('Only in the other conversation', { exact: true })
        .waitFor()
      await page.getByRole('button', { name: 'Show floating Teloa assistant', exact: true }).click()
      await page
        .locator('[data-assistant-companion]')
        .getByRole('button', { name: 'Continue conversation', exact: true })
        .click()
      const quick = page.locator('[data-assistant-mini-chat]')
      await quick.getByText('original-historical-102', { exact: true }).waitFor()
      assert.equal(await quick.getByText('original-historical-1', { exact: true }).count(), 0)
      const draft = 'Only for this signed-in session'
      await quick.getByRole('textbox').fill(draft)
      const cursors = []
      let refuseEarlier = false
      await page.route(
        (url) =>
          url.pathname === f.root + '/messages' &&
          url.searchParams.has('before') &&
          url.searchParams.get('before') !== 'latest',
        (route) => {
          cursors.push(new URL(route.request().url()).searchParams.get('before'))
          if (refuseEarlier)
            return route.fulfill({ status: 403, json: { error: 'fixture_history_forbidden' } })
          return cursors.length === 1
            ? route.fulfill({ status: 503, json: { error: 'fixture_history_unavailable' } })
            : route.continue()
        },
      )
      await quick.getByRole('button', { name: 'Load earlier messages' }).press('Enter')
      await quick.getByRole('alert').waitFor()
      assert.equal(
        await quick.getByText('original-historical-102', { exact: true }).count(),
        1,
        'a temporary error on the earlier page keeps confirmed messages visible',
      )
      assert.equal(await quick.getByRole('textbox').inputValue(), draft)
      await quick.getByRole('button', { name: 'Retry', exact: true }).press('Enter')
      await quick.getByText('original-historical-1', { exact: true }).waitFor()
      assert.equal(cursors.length, 2)
      assert.equal(cursors[1], cursors[0], 'retry reads the same earlier page')
      assert.equal(await quick.getByRole('alert').count(), 0)
      assert.equal(
        await quick.getByText('Only in the other conversation', { exact: true }).count(),
        0,
      )
      assert.equal(new URL(page.url()).hash, '#conversation=' + other.id)
      await page.route('**' + f.root + '/messages', async (route) => {
        if (route.request().method() === 'POST') {
          const place = await f.json('GET', f.root + '/context')
          await f.json('POST', f.root + '/context', {
            requestId: randomUUID(),
            expectedRevision: place.revision,
            change: { kind: 'environment', environmentId: f.container.id },
          })
        }
        return route.continue()
      })
      await quick.getByRole('textbox').press('Enter')
      await quick.getByText(/conversation settings changed/i).waitFor()
      assert.equal(await quick.getByRole('textbox').inputValue(), draft)
      assert.equal(f.turns.length, 0)
      await quick.getByRole('button', { name: 'Close quick chat', exact: true }).click()
      await page
        .locator('[data-assistant-companion]')
        .getByRole('button', { name: 'Continue conversation', exact: true })
        .click()
      await quick.getByText('original-historical-102', { exact: true }).waitFor()
      refuseEarlier = true
      await quick.getByRole('button', { name: 'Load earlier messages' }).press('Enter')
      await quick
        .getByRole('alert')
        .filter({ hasText: 'Could not load the conversation.' })
        .waitFor()
      assert.equal(await quick.locator('[data-message-id]').count(), 0)
      await full.locator('[data-composer-input]').fill('Draft of the other conversation')
      assert.equal((await context.request.post(f.base + '/api/session/logout')).status(), 200)
      await page.locator('header').getByRole('button', { name: 'Log in', exact: true }).waitFor()
      assert.equal(await quick.count(), 0)
      assert.equal(
        await page.getByText('Only in the other conversation', { exact: true }).count(),
        0,
      )
      assert.deepEqual(
        await page.evaluate(() =>
          Object.keys(sessionStorage).filter((k) => k.startsWith('teloa:draft:')),
        ),
        [],
      )
    } finally {
      await browser.close()
    }
  },
)

test(
  'the original floating launcher and mini-chat can be opened in all ten workbench languages',
  { timeout: 130000 },
  async (t) => {
    const f = await pairedEnvironments(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const versions = [
      ['zh-CN', '显示 Teloa 助手悬浮入口', '继续对话', '小窗对话'],
      ['zh-TW', '顯示 Teloa 助理浮動入口', '繼續對話', '小窗對話'],
      ['en', 'Show floating Teloa assistant', 'Continue conversation', 'Quick chat'],
      ['ja', 'Teloa アシスタントを表示', '会話を続ける', 'クイックチャット'],
      ['ko', 'Teloa 플로팅 도우미 표시', '대화 계속하기', '빠른 대화'],
      ['vi', 'Hiện trợ lý Teloa nổi', 'Tiếp tục trò chuyện', 'Trò chuyện nhanh'],
      ['es', 'Mostrar el asistente flotante de Teloa', 'Continuar conversación', 'Chat rápido'],
      [
        'fr',
        'Afficher l’assistant flottant Teloa',
        'Continuer la conversation',
        'Discussion rapide',
      ],
      ['de', 'Schwebenden Teloa-Assistenten anzeigen', 'Gespräch fortsetzen', 'Schnellchat'],
      ['pt', 'Mostrar o assistente flutuante Teloa', 'Continuar conversa', 'Conversa rápida'],
    ]
    const browser = await launchLoopbackFirefox()
    try {
      for (const [locale, show, launch, title] of versions) {
        const context = await browser.newContext({ locale, viewport: { width: 1280, height: 900 } })
        try {
          const login = await context.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
          assert.equal(login.status(), 200, locale)
          const page = await context.newPage()
          page.setDefaultTimeout(10000)
          await page.goto(f.base + '/#attention', { waitUntil: 'domcontentloaded' })
          await page.getByRole('button', { name: show, exact: true }).click()
          const entry = page
            .locator('[data-assistant-companion]')
            .getByRole('button', { name: launch, exact: true })
          if (locale === 'en') {
            await pressMouseOn(page, entry)
            await page.mouse.move(8, 8)
            await page.mouse.up()
            assert.equal(await page.locator('[data-assistant-mini-chat]').count(), 0)
            const before = await pressMouseOn(page, entry)
            await page.setViewportSize({ width: 1440, height: 900 })
            await page.waitForFunction(
              ({ label, x }) => {
                const control = [
                  ...globalThis.document.querySelectorAll('[data-assistant-companion] button'),
                ].find((b) => b.getAttribute('aria-label') === label)
                return control && Math.abs(control.getBoundingClientRect().x - x) > 40
              },
              { label: launch, x: before.x },
            )
            await page.mouse.up()
          } else await entry.click()
          const dialog = page.getByRole('dialog', { name: 'Teloa · ' + title, exact: true })
          await dialog.getByRole('log', { name: title, exact: true }).waitFor()
          await dialog.locator('textarea:enabled').waitFor()
        } finally {
          await context.close()
        }
      }
      assert.equal(f.turns.length, 0)
    } finally {
      await browser.close()
    }
  },
)
