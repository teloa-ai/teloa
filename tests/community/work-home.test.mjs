import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import {
  activateTeamEmployee,
  publishRecords,
  recordSource,
  recordTeam,
} from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'the home keeps the original empty state and composer in each supported language',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const locales = [
      ['zh-CN', '从第一项工作开始', '发送消息'],
      ['zh-TW', '從第一項工作開始', '傳送訊息'],
      ['en', 'Start with your first piece of work', 'Send message'],
      ['ja', '最初の作業を始めましょう', 'メッセージを送信'],
      ['ko', '첫 작업을 시작해 보세요', '메시지 보내기'],
      ['vi', 'Bắt đầu với công việc đầu tiên', 'Gửi tin nhắn'],
      ['es', 'Empieza con tu primer trabajo', 'Enviar mensaje'],
      ['fr', 'Commencez par votre premier travail', 'Envoyer le message'],
      ['de', 'Beginnen Sie mit Ihrer ersten Arbeit', 'Nachricht senden'],
      ['pt', 'Comece pelo primeiro trabalho', 'Enviar mensagem'],
    ]
    for (const [locale, heading, sendLabel] of locales) {
      const context = await browser.newContext({ locale, viewport: { width: 390, height: 844 } })
      try {
        assert.ok(
          (
            await context.request.post(f.base + '/api/session/login', {
              data: { password: 'synthetic owner' },
            })
          ).ok(),
        )
        const page = await context.newPage()
        const exampleRequests = []
        page.on('request', (request) => {
          if (new URL(request.url()).pathname === '/api/team-examples')
            exampleRequests.push(request.method())
        })
        await page.goto(f.base + '/#home')
        const briefing = page.locator('[data-teloa-home-briefing]')
        const empty = briefing.getByRole('heading', { name: heading, exact: true }).locator('..')
        const description = empty.locator(':scope > p')
        await description.waitFor()
        assert.equal(await empty.locator('ol, details, a, button').count(), 0, locale)
        assert.ok((await description.innerText()).trim(), locale)
        if (locale === 'zh-CN') {
          assert.equal(await page.getByRole('button', { name: /^(看看示例|示例团队)$/ }).count(), 0)
          assert.equal(await description.innerText(), '新建工作后，会话和资料引用会保留在这里。')
          assert.equal(
            await page.getByRole('link', { name: '搭建业务团队', exact: true }).count(),
            0,
          )
        }
        const composer = page.locator('[data-composer-card]')
        await composer.waitFor()
        assert.equal(
          await composer.getByRole('button', { name: sendLabel, exact: true }).count(),
          1,
          locale,
        )
        const hint = await composer.locator('[data-composer-placeholder]').innerText()
        assert.deepEqual(exampleRequests, [], locale)
        assert.equal(await composer.getByRole('textbox').getAttribute('aria-label'), hint)
        if (locale === 'zh-TW') assert.equal(hint, '描述你想建立的內容，/ 呼叫指令，@ 檔案或對話')
        if (locale !== 'en') assert.doesNotMatch(hint, /^Describe what you want to build/)
        assert.ok(
          await page.evaluate(
            () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
          ),
        )
        if (locale === 'zh-CN' && process.env.TELOA_UI_EVIDENCE) {
          await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
          for (const [label, width, height] of [
            ['narrow', 390, 844],
            ['desktop', 1360, 900],
          ]) {
            await page.setViewportSize({ width, height })
            await empty.screenshot({
              path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-first-work-' + label + '.png'),
              animations: 'disabled',
            })
          }
        }
      } finally {
        await context.close()
      }
    }
    assert.deepEqual((await f.json('GET', '/api/work/home')).recent, [])
  },
)

test(
  'original home opens real work, keeps personal chat in its own thread and excludes example work',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, api, json, endpoint, pairing, journal, closePeers } =
      await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const calls = []
    const node = new TeloaNode(journal, pairing, async (turn) => {
      calls.push(turn.text)
      return '已保存的合成回复'
    })
    const online = Promise.withResolvers(),
      abort = new AbortController()
    const connected = node.connect(endpoint, online.resolve, abort.signal)
    void connected.catch(() => {})
    let browser, employeePeer
    closePeers(async () => {
      await browser?.close()
      await employeePeer?.stop()
      abort.abort()
      await connected.catch(() => {})
      await node.stop()
    })
    await Promise.race([
      online.promise,
      connected.then(() => {
        throw Error('closed before admission')
      }),
    ])
    const home = () => json('GET', '/api/work/home')
    assert.equal((await api('GET', '/api/work/home', undefined, '')).status, 401)
    const primary = await json('POST', '/conversations/assistant', {})
    const blank = await json('POST', '/conversations', {})
    const statePath = '/conversations/' + primary.id + '/composer-state'
    assert.deepEqual(await json('GET', statePath), {
      hasMessages: false,
      latestExecution: null,
      failedInput: null,
    })
    assert.equal((await api('GET', statePath, undefined, '')).status, 401)
    assert.equal((await api('GET', statePath + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal(
      (await api('GET', '/conversations/' + randomUUID() + '/composer-state')).status,
      404,
    )
    assert.deepEqual(await home(), {
      taskCount: 0,
      planCount: 0,
      employeeTasks: 0,
      employees: 0,
      recent: [],
    })
    const sample = (await json('GET', '/api/team-examples')).examples[0]
    await json('POST', '/api/team-examples', { requestId: randomUUID(), package: sample.package })
    assert.deepEqual(await home(), {
      taskCount: 0,
      planCount: 0,
      employeeTasks: 0,
      employees: 0,
      recent: [],
    })
    browser = await launchLoopbackFirefox()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const directoryModule = /\/assets\/ConversationDirectory-[^/]+\.js$/
    const directoryRequests = []
    page.on('request', (request) => {
      if (directoryModule.test(request.url())) directoryRequests.push(request.url())
    })
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    const briefing = page.locator('[data-teloa-home-briefing]')
    await briefing.getByRole('heading', { name: '继续工作' }).waitFor()
    await briefing.getByRole('button', { name: '任务 0 项' }).waitFor()
    assert.equal(await page.getByRole('button', { name: /^(看看示例|示例团队)$/ }).count(), 0)
    assert.deepEqual(directoryRequests, [])
    const releaseDirectory = Promise.withResolvers()
    await page.route(directoryModule, async (route) => {
      await releaseDirectory.promise
      await route.continue()
    })
    try {
      await page.goto(base + '/#assistant', { waitUntil: 'commit' })
      await page.locator('[data-conversation-directory]').getByRole('status').waitFor()
      await page.locator('[data-conversation-session="' + primary.id + '"]').waitFor()
      assert.equal(directoryRequests.length, 1)
    } finally {
      releaseDirectory.resolve()
    }
    await page
      .locator('[data-conversation-directory] [data-session-id="' + primary.id + '"]')
      .waitFor()
    assert.deepEqual(calls, [])
    await page.locator('aside nav').getByRole('button', { name: '工作台', exact: true }).click()
    await briefing.getByRole('button', { name: '查看待办' }).click()
    await page.getByRole('heading', { name: '没有需要你处理的事项' }).waitFor()
    const team = await recordTeam(json, '首页合成团队')
    const source = await recordSource(json, team, '合成来源')
    const worker = await activateTeamEmployee(json, team, endpoint)
    employeePeer = worker.peer
    const type = team.resources.find((r) => r.resource.kind === 'record-type')
    await json(
      'POST',
      '/api/teams/' + team.id + '/employees/' + worker.employee.id + '/record-grants',
      { recordTypeId: type.id, sourceId: source.id, evidence: true },
    )
    const [fact] = await publishRecords(ctx, json, team, source, [
      {
        externalId: 'home-example',
        fields: { title: '首页核验', severity: 'high', status: 'open' },
      },
    ])
    const plan = team.resources.find((r) => r.resource.kind === 'plan')
    const task = await json('POST', '/api/teams/' + team.id + '/assignments', {
      requestId: randomUUID(),
      action: 'assign',
      planId: plan.id,
      factId: fact.id,
      goal: '核对合成记录',
    })
    await json('POST', '/conversations/' + blank.id + '/messages', {
      requestId: randomUUID(),
      text: '独立的合成对话',
    })
    await until(
      () => json('GET', '/conversations/' + blank.id + '/messages'),
      (v) => v.messages.length === 2,
      'confirmed second conversation',
    )
    const summary = await home()
    assert.deepEqual(
      [summary.taskCount, summary.planCount, summary.employeeTasks, summary.employees],
      [1, 1, 1, 1],
    )
    assert.deepEqual(
      summary.recent.map((r) => [r.kind, r.id]),
      [
        ['conversation', blank.id],
        ['task', task.taskId],
      ],
    )
    const showHome = () =>
      page
        .locator('aside nav')
        .getByRole('button', { name: /^工作台(?:\s|$)/ })
        .click()
    await showHome()
    await briefing.getByRole('button', { name: '任务 1 项' }).waitFor()
    assert.equal(await briefing.getByRole('link', { name: '配置模型', exact: true }).count(), 0)
    const openTitle = (title) => briefing.getByRole('button', { name: new RegExp(title) })
    const taskOwner = page
      .locator('[data-task-directory-mode="tasks"] article dl')
      .filter({
        has: page.getByText('当前负责', { exact: true }),
      })
      .getByRole('definition')
    assert.equal(summary.recent[1].ownerHandles, false)
    await openTitle(summary.recent[1].title)
      .getByText(team.name + ' · ' + worker.employee.name, { exact: true })
      .waitFor()
    await openTitle(summary.recent[1].title).click()
    await page
      .locator('[data-task-directory-mode="tasks"] article')
      .getByRole('heading', { name: summary.recent[1].title, exact: true })
      .waitFor()
    assert.equal(await taskOwner.innerText(), worker.employee.name)
    await json(
      'POST',
      '/api/teams/' + team.id + '/assignments/' + task.taskId + '/delivery/commands',
      {
        requestId: randomUUID(),
        action: 'take-over',
      },
    )
    await showHome()
    await openTitle(summary.recent[1].title)
      .getByText(team.name + ' · 本人', { exact: true })
      .waitFor()
    const afterTakeover = await home()
    assert.equal(afterTakeover.recent.find((row) => row.id === task.taskId).ownerHandles, true)
    assert.equal(afterTakeover.employeeTasks, 0)
    await briefing.getByRole('button', { name: '查看自动化' }).click()
    await page.locator('[data-task-directory-mode="plans"]').waitFor()
    await showHome()
    await openTitle('独立的合成对话').click()
    await page.locator('[role=log]').getByText('已保存的合成回复').waitFor()
    assert.equal(new URL(page.url()).hash, '#conversation=' + blank.id)
    const editor = page.locator('[data-composer-input]')
    const draft = '这是独立对话的草稿'
    await editor.fill(draft)
    const homeReads = []
    const trackHomeRead = (request) => {
      const url = new URL(request.url())
      if (request.method() === 'GET' && /\/(messages|context-inspection)$/.test(url.pathname))
        homeReads.push(url.pathname)
    }
    const primaryLookup = '**/conversations/assistant'
    const releaseLookup = Promise.withResolvers()
    await page.route(primaryLookup, async (route) => {
      await releaseLookup.promise
      await route.continue()
    })
    page.on('request', trackHomeRead)
    try {
      await showHome()
      await briefing.waitFor()
      assert.doesNotMatch(await editor.innerText(), new RegExp(draft))
      assert.equal(await page.getByRole('button', { name: '会话统计', exact: true }).count(), 0)
    } finally {
      releaseLookup.resolve()
      await page.unroute(primaryLookup)
    }
    await page.locator('[data-conversation-session="' + primary.id + '"]').waitFor()
    await page.getByRole('button', { name: '选择模型', exact: true }).waitFor()
    assert.deepEqual(homeReads, [])
    page.off('request', trackHomeRead)
    await editor.fill('来自首页的私人问题')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await page.locator('[role=log]').getByText('已保存的合成回复').waitFor()
    assert.equal(new URL(page.url()).hash, '#conversation=' + primary.id)
    assert.deepEqual(
      (await json('GET', '/conversations/' + primary.id + '/messages')).messages.map((m) => m.body),
      ['来自首页的私人问题', '已保存的合成回复'],
    )
    assert.equal((await json('GET', '/conversations/' + blank.id + '/messages')).messages.length, 2)
    const primaryState = await json('GET', statePath)
    assert.deepEqual(Object.keys(primaryState).sort(), [
      'failedInput',
      'hasMessages',
      'latestExecution',
    ])
    assert.equal(primaryState.hasMessages, true)
    assert.equal(primaryState.latestExecution.state, 'completed')
    await showHome()
    await openTitle('独立的合成对话').click()
    await editor.getByText(draft, { exact: true }).waitFor()
    await showHome()
    await page.reload()
    await openTitle('来自首页的私人问题').waitFor()
    assert.equal(await page.locator('[role=log]').count(), 0)
    assert.equal(await page.getByRole('heading', { name: '今天想完成什么？' }).count(), 1)
    assert.equal(calls.length, 2)
    const grant = await json('POST', '/api/tool-grants', {
      tool: 'synthetic-review',
      action: 'register',
      target: 'fixture',
      account: 'owner',
      environmentId: pairing.binding.environmentId,
    })
    const assistantTitle = '核对本人交办的合成样本'
    const assistantTask = await json('POST', '/conversations/' + primary.id + '/work', {
      requestId: randomUUID(),
      title: assistantTitle,
      parameters: { sample: 1 },
      grantId: grant.id,
    })
    await page.reload()
    await openTitle(assistantTitle).getByText('通用团队 · Teloa 助手', { exact: true }).waitFor()
    await briefing.getByRole('button', { name: '任务 2 项' }).click()
    const listOwner = (id, text) =>
      page.locator('[data-teloa-entry="' + id + '"]').getByRole('cell', { name: text, exact: true })
    await listOwner(task.taskId, '本人').waitFor()
    await listOwner(assistantTask.taskId, 'Teloa 助手').waitFor()
    await page.getByRole('button', { name: assistantTitle, exact: true }).click()
    await taskOwner.getByText('Teloa 助手', { exact: true }).waitFor()
    await showHome()
    await page.setViewportSize({ width: 390, height: 844 })
    await briefing.getByRole('button', { name: '一起处理' }).waitFor()
    assert.ok(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    )
    await briefing.getByRole('button', { name: '一起处理' }).click()
    await page.getByRole('heading', { name: '需要你', exact: true }).waitFor()
    assert.deepEqual(errors, [])
  },
)
