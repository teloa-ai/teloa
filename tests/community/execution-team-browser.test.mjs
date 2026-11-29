import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { until } from './compose-project.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { answer } from './model-response.mjs'

test(
  'the original employee title bar follows the live DSH checklist and keeps a finished checklist on its original reply',
  { timeout: 180000 },
  async (t) => {
    const finish = Promise.withResolvers()
    // Release the model before the fixture waits for its DSH process at teardown.
    t.after(() => finish.resolve())
    const f = await employeeDialogueFixture(t)
    let requests = 0
    const model = createServer(async (req, res) => {
      const body = []
      for await (const chunk of req) body.push(chunk)
      const input = JSON.parse(Buffer.concat(body))
      const ordinal = ++requests
      if (ordinal === 3) await finish.promise
      answer(
        res,
        input.model,
        ordinal === 1
          ? {
              tool: 'team_task_create',
              args: { subject: '核对两份公开样本', description: '比较样本编号与登记日期。' },
            }
          : ordinal === 2
            ? {
                tool: 'spawn_teammate',
                args: {
                  name: '样本校对员',
                  task_id: 'task-1',
                  prompt: '对照本次交代的两个公开编号。',
                },
              }
            : ordinal === 3
              ? '两个编号已核对。'
              : ordinal === 4
                ? '样本核对已记录。'
                : '新消息已收到。',
      )
    })
    model.listen(0, '127.0.0.1')
    await once(model, 'listening')
    t.after(async () => {
      model.closeAllConnections()
      await new Promise((done) => model.close(done))
    })
    const directory = await realpath(f.dir)
    const employee = await f.staff('样本审核', {
      modelUrl: 'http://127.0.0.1:' + model.address().port + '/v1',
      driver: createDshDriver({
        workspace: directory,
        home: join(directory, 'private-runtime'),
        modelKey: async () => '',
      }),
    })
    const dialogue = await f.open(employee)
    const other = await f.open(employee, undefined, 'new')
    const root = '/conversations/' + dialogue.id
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(17000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const editor = page.locator('[data-composer-input]')
    const historyPath = root + '/messages?after=0'
    const privateAssistant = f.holdSuccessfulResponses('POST', '/conversations/assistant')
    const held = f.holdSuccessfulResponses('GET', historyPath)
    let initial
    try {
      const [context] = await Promise.all([
        page.waitForResponse(f.base + root + '/context', { timeout: 30000 }),
        page.goto(f.base + '/#conversation=' + dialogue.id, { waitUntil: 'domcontentloaded' }),
      ])
      assert.equal(context.status(), 200)
      const place = await context.json()
      assert.equal(place.employee.id, employee.employee.id)
      assert.equal(place.environmentId, employee.environment)
      assert.equal(await held.received, 200)
      await editor.waitFor({ state: 'attached' })
      assert.equal(await editor.isVisible(), false)
      assert.equal(requests, 0)
      initial = page.waitForResponse(f.base + historyPath, { timeout: 30000 })
    } finally {
      privateAssistant.release()
      held.release()
    }
    const received = await initial
    assert.equal(received.status(), 200)
    const history = await received.json()
    assert.equal(history.conversationId, dialogue.id)
    assert.deepEqual(history.messages, [])
    await editor.fill('请核对两个公开的样本。')
    await page.getByRole('button', { name: '发送消息' }).click()
    await until(
      () => requests,
      (count) => count >= 3,
      'DSH created the checklist and reached the held model response',
    )
    const first = await until(
      () => f.json('GET', root + '/messages'),
      (v) => v.latestExecution?.id,
      'current execution',
    )
    const id = first.latestExecution.id
    const entry = page.getByRole('button', { name: '执行小组', exact: true })
    const panel = page.getByRole('dialog', { name: '执行小组' })
    await entry.focus()
    await page.keyboard.press('Enter')
    await panel.getByText('核对两份公开样本', { exact: true }).waitFor()
    await panel.getByRole('heading', { name: /分工清单/ }).waitFor()
    const member = panel.getByRole('button', { name: /样本校对员/ })
    await member.getByText('运行中').waitFor()
    assert.ok(await member.isDisabled())
    assert.ok(
      await panel.evaluate(
        (element) =>
          Boolean(element.closest('[data-guest-workbench]')) &&
          element.ownerDocument.defaultView.getComputedStyle(element, '::before').backdropFilter !==
            'none',
      ),
    )
    assert.ok(
      await panel.getByRole('button', { name: new RegExp(employee.employee.name) }).isDisabled(),
    )
    for (const [size, width, height] of [
      ['desktop', 1366, 900],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await until(
        async () => panel.boundingBox(),
        (b) => b && b.x >= 0 && b.x + b.width <= width,
        'visible execution team',
      )
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await panel.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'live-execution-team-' + size + '.png'),
          animations: 'disabled',
        })
      }
    }
    await page.setViewportSize({ width: 1366, height: 900 })
    finish.resolve()
    await page.getByText('样本核对已记录。', { exact: true }).waitFor()
    await member.getByText('空闲').waitFor()
    await panel.getByRole('button', { name: '回到主聊继续交办' }).click()
    await panel.waitFor({ state: 'hidden' })
    assert.ok(await editor.evaluate((element) => element === element.ownerDocument.activeElement))
    assert.equal(requests, 4)
    await editor.fill('再问一件独立的事。')
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.getByText('新消息已收到。', { exact: true }).waitFor()
    await entry.click()
    await panel.getByText('尚未建立分工清单。').waitFor()
    assert.equal(await panel.getByText('核对两份公开样本').count(), 0)
    await page.keyboard.press('Escape')
    await employee.stop()
    const suffix = '/executions/' + id + '/team'
    const original = await f.json('GET', root + suffix)
    const otherRun = randomUUID()
    const teamUrl = f.base + root + suffix
    let readMode = 'offline'
    await page.route(teamUrl, (route) => {
      assert.equal(route.request().method(), 'GET')
      if (readMode === 'offline')
        return route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
      if (readMode === 'other')
        return route.fulfill({ json: { ...original, executionId: otherRun } })
      return route.continue()
    })
    const modelCalls = requests
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: '查看本次分工' }).click()
    const historic = page.getByRole('dialog', { name: '查看本次分工' })
    const retry = historic.getByRole('button', { name: '重试', exact: true })
    await retry.waitFor()
    const readExecution = (execution) =>
      page.waitForResponse(async (response) => {
        if (response.url() !== teamUrl || !response.ok()) return false
        return (await response.json().catch(() => null))?.executionId === execution
      })
    readMode = 'other'
    const [wrong] = await Promise.all([readExecution(otherRun), retry.press('Enter')])
    assert.equal((await wrong.json()).executionId, otherRun)
    assert.equal(await historic.getByText('核对两份公开样本', { exact: true }).count(), 0)
    readMode = 'original'
    const [restored] = await Promise.all([readExecution(id), retry.press('Enter')])
    assert.equal((await restored.json()).executionId, id)
    await historic.getByText('核对两份公开样本', { exact: true }).waitFor()
    await retry.waitFor({ state: 'hidden' })
    assert.ok(await historic.evaluate((panel) => panel === panel.ownerDocument.activeElement))
    assert.equal((await f.api('GET', root + suffix, undefined, '')).status, 401)
    assert.equal(
      (await f.api('GET', root + suffix + '?asEmployee=' + employee.employee.id)).status,
      403,
    )
    assert.equal((await f.api('GET', '/conversations/' + other.id + suffix)).status, 404)
    assert.equal((await f.api('GET', '/api/work/tasks/' + randomUUID() + suffix)).status, 404)
    assert.equal((await f.json('GET', root + suffix)).view.tasks[0].subject, '核对两份公开样本')
    const placeCheck = f.holdSuccessfulResponses('GET', root + '/context')
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      assert.equal(await placeCheck.received, 200)
      await page.getByRole('button', { name: '查看本次分工' }).press('Enter')
      await historic.getByText('核对两份公开样本', { exact: true }).waitFor()
      assert.equal(await editor.getAttribute('aria-disabled'), 'true')
      await historic.getByRole('button', { name: '回到主聊继续交办' }).press('Enter')
      await historic.waitFor({ state: 'hidden' })
      assert.ok(
        await editor.evaluate((el) => el === el.ownerDocument.activeElement),
        'returning to the main chat focuses its waiting composer',
      )
      await page.keyboard.type('x')
      assert.equal((await editor.innerText()).trim(), '')
      assert.equal(requests, modelCalls)
    } finally {
      placeCheck.release()
    }
    await readInProductLanguages(browser, await page.context().storageState(), page.url(), root, id)
    assert.equal(requests, modelCalls)
  },
)

async function readInProductLanguages(browser, storageState, url, conversationPath, executionId) {
  const labels = [
    ['zh-CN', '查看本次分工', '分工清单', '回到主聊继续交办'],
    ['zh-TW', '查看本次分工', '分工清單', '回到主對話繼續交辦'],
    ['en', 'View this checklist', 'Task checklist', 'Continue in the main chat'],
    ['ja', '今回の分担を見る', '分担一覧', 'メインの会話に戻って依頼する'],
    ['ko', '이번 작업 분담 보기', '작업 분담 목록', '기본 대화로 돌아가 업무 맡기기'],
    [
      'vi',
      'Xem phân công lần này',
      'Danh sách phân công',
      'Quay lại cuộc trò chuyện chính để giao việc',
    ],
    [
      'es',
      'Ver este reparto de tareas',
      'Lista de tareas',
      'Volver al chat principal para encargar trabajo',
    ],
    [
      'fr',
      'Voir cette répartition',
      'Liste des tâches',
      'Revenir à la conversation principale pour confier une tâche',
    ],
    [
      'de',
      'Diese Aufgabenverteilung ansehen',
      'Aufgabenliste',
      'Im Hauptchat weitere Aufgaben vergeben',
    ],
    [
      'pt',
      'Ver esta distribuição de tarefas',
      'Lista de tarefas',
      'Voltar à conversa principal para atribuir trabalho',
    ],
  ]
  for (const [locale, title, tasks, back] of labels) {
    const context = await browser.newContext({ locale, storageState })
    try {
      const page = await context.newPage()
      page.setDefaultTimeout(10000)
      let receipt
      page.on('response', (response) => {
        const address = new URL(response.url())
        if (address.pathname === conversationPath + '/executions/' + executionId + '/team')
          receipt ??= response
      })
      const [history] = await Promise.all([
        page.waitForResponse(
          (response) => {
            const address = new URL(response.url())
            return (
              address.pathname === conversationPath + '/messages' &&
              address.searchParams.get('after') === '0'
            )
          },
          { timeout: 30000 },
        ),
        page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }),
      ])
      assert.equal(history.status(), 200, locale)
      const reply = (await history.json()).messages.find(
        (message) => message.executionId === executionId && message.role === 'assistant',
      )
      assert.ok(
        reply?.hasExecutionTeam,
        locale + ': the saved assistant reply identifies its execution team',
      )
      const historicalAction = page.getByRole('button', { name: title, exact: true })
      const row = page.locator('[data-message-id="' + reply.id + '"]').filter({
        has: page.getByText('样本核对已记录。', { exact: true }),
      })
      await row.waitFor({ timeout: 30000 })
      assert.equal(await row.getAttribute('data-message-id'), reply.id, locale)
      assert.equal(
        receipt,
        undefined,
        'opening a conversation must not request the historical checklist',
      )
      const [opened] = await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname ===
              conversationPath + '/executions/' + executionId + '/team' &&
            response.request().method() === 'GET',
        ),
        historicalAction.press('Enter'),
      ])
      assert.equal(opened.status(), 200, locale)
      const checklist = await opened.json()
      assert.equal(checklist.executionId, executionId, locale)
      assert.deepEqual(
        checklist.view.tasks.map((item) => item.subject),
        ['核对两份公开样本'],
        locale,
      )
      const panel = page.getByRole('dialog', { name: title, exact: true })
      await panel.getByRole('heading', { name: tasks }).waitFor()
      await panel.getByText('核对两份公开样本', { exact: true }).waitFor()
      assert.ok(
        await panel.getByRole('button', { name: /样本校对员/ }).isDisabled(),
        locale + ': the temporary teammate is read-only',
      )
      await panel.getByRole('button', { name: back, exact: true }).press('Enter')
      await panel.waitFor({ state: 'hidden' })
      assert.ok(
        await page
          .locator('[data-composer-input]')
          .evaluate((input) => input === input.ownerDocument.activeElement),
        locale + ': return to the main chat focuses the composer',
      )
    } catch (error) {
      throw new Error('Historical execution team in ' + locale + ': ' + error.message, {
        cause: error,
      })
    } finally {
      await context.close()
    }
  }
}
