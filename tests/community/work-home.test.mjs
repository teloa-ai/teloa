import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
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
  'the empty home offers all first-work routes in each supported language',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const locales = [
      ['zh-CN', '配置模型', '发送消息'],
      ['zh-TW', '設定模型', '傳送訊息'],
      ['en', 'Set up a model', 'Send message'],
      ['ja', 'モデルを設定する', 'メッセージを送信'],
      ['ko', '모델 설정', '메시지 보내기'],
      ['vi', 'Thiết lập mô hình', 'Gửi tin nhắn'],
      ['es', 'Configurar un modelo', 'Enviar mensaje'],
      ['fr', 'Configurer un modèle', 'Envoyer le message'],
      ['de', 'Modell einrichten', 'Nachricht senden'],
      ['pt', 'Configurar um modelo', 'Enviar mensagem'],
    ]
    for (const [locale, label, sendLabel] of locales) {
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
        await page.goto(f.base + '/#home')
        const guide = page.locator('[data-teloa-home-briefing] ol').first()
        const setup = guide.getByRole('link', { name: label, exact: true })
        await setup.waitFor()
        const composer = page.locator('[data-composer-card]')
        await composer.waitFor()
        assert.equal(
          await composer.getByRole('button', { name: sendLabel, exact: true }).count(),
          1,
          locale,
        )
        const hint = await composer.locator('[data-composer-placeholder]').innerText()
        assert.equal(await composer.getByRole('textbox').getAttribute('aria-label'), hint)
        if (locale === 'zh-TW') assert.equal(hint, '描述你想建立的內容，/ 呼叫指令，@ 檔案或對話')
        if (locale !== 'en') assert.doesNotMatch(hint, /^Describe what you want to build/)
        assert.equal(await setup.getAttribute('href'), '#settings?section=models')
        assert.equal(await guide.locator(':scope > li').count(), 3)
        const alternatives = guide.locator('..').locator(':scope > details')
        const summary = alternatives.locator('summary')
        if (locale === 'zh-CN') {
          // Expanding the preceding guide with a keyboard moves the pressed summary.
          const assignment = guide.locator('details summary')
          await summary.hover()
          await page.mouse.down()
          await assignment.press('Enter')
          assert.equal(await guide.locator('details').evaluate((item) => item.open), true)
          await page.mouse.up()
        } else await summary.click()
        assert.equal(await alternatives.evaluate((item) => item.open), true, locale)
        const links = alternatives.getByRole('link')
        assert.equal(await links.count(), 12, locale)
        if (locale === 'zh-CN') {
          await summary.press('Enter')
          assert.equal(await alternatives.evaluate((item) => item.open), false)
          await summary.hover()
          await page.mouse.down()
          await page.mouse.move(1, 1)
          await page.mouse.up()
          assert.equal(await alternatives.evaluate((item) => item.open), false)
          await summary.press('Space')
          assert.equal(await alternatives.evaluate((item) => item.open), true)
        }
        for (const text of await links.allTextContents())
          assert.ok(text.trim() && !text.includes('firstWork.'))
        assert.ok(
          await page.evaluate(
            () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
          ),
        )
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
    assert.deepEqual(directoryRequests, [])
    await briefing.getByText('交办第一件事', { exact: true }).click()
    const releaseDirectory = Promise.withResolvers()
    await page.route(directoryModule, async (route) => {
      await releaseDirectory.promise
      await route.continue()
    })
    try {
      await briefing.getByRole('link', { name: 'Teloa 助手', exact: true }).click()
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
    await briefing.getByRole('button', { name: '一起处理' }).click()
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
    await showHome()
    await page.locator('[data-conversation-session="' + primary.id + '"]').waitFor()
    await page.locator('[data-composer-input]').fill('来自首页的私人问题')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await page.locator('[role=log]').getByText('已保存的合成回复').waitFor()
    assert.equal(new URL(page.url()).hash, '#conversation=' + primary.id)
    assert.deepEqual(
      (await json('GET', '/conversations/' + primary.id + '/messages')).messages.map((m) => m.body),
      ['来自首页的私人问题', '已保存的合成回复'],
    )
    assert.equal((await json('GET', '/conversations/' + blank.id + '/messages')).messages.length, 2)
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
