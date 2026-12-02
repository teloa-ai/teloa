import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { join, resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { configurePlatformModel, textProvider } from './auxiliary-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { pressDuringGroupHistoryCheck } from './pointer-fixture.mjs'
import { until } from './compose-project.mjs'

const digest = (text) => createHash('sha256').update(text).digest('hex')
const edit = (revision, change, requestId = randomUUID()) => ({
  requestId,
  expectedRevision: revision,
  change,
})
async function replyFixture(t, driver) {
  const f = await pairedEnvironments(t, undefined, driver)
  const team = await recordTeam(f.json, 'Cross-team review'),
    another = await recordTeam(f.json, 'Other team')
  async function make(name) {
    return f.json('POST', '/api/groups', {
      requestId: randomUUID(),
      name,
      employeeIds: [team.employees[0].id, another.employees[0].id],
    })
  }
  const group = await make('排班讨论'),
    other = await make('另一工作群'),
    root = '/api/groups/' + group.id
  async function post(groupRoot, body) {
    return f.json('POST', groupRoot + '/messages', {
      requestId: randomUUID(),
      body,
      attachments: [],
    })
  }
  const source = await post(root, '请确认周一的值班安排。')
  const unselected = 'Unselected private context marker',
    secret = await post(root, unselected)
  return {
    ...f,
    team,
    another,
    group,
    other,
    root,
    source,
    secret,
    unselected,
    list: root + '/messages/' + source.id + '/reply-drafts',
    item: (id) => root + '/reply-drafts/' + id,
  }
}
test(
  'pinned DSH drafts from the private source, versions stay private, and the group receives one reviewed reply',
  { timeout: 80000 },
  async (t) => {
    const prompts = []
    const endpoint = await textProvider(t, () => ({
      stream: true,
      text: '模型提出的草稿，尚待核对。',
    }))
    let driver
    const f = await replyFixture(t, async (turn, name) => {
      prompts.push({ name, body: turn.text })
      for (const key of [
        'workspace',
        'materials',
        'environmentTools',
        'nativeSessionId',
        'sharedFiles',
      ])
        assert.equal(turn[key], undefined)
      assert.equal(turn.model?.name, 'fixture')
      return driver.answerQuestion(turn)
    })
    const { json, api, ctx } = f
    driver = createDshDriver({
      workspace: f.dir,
      home: join(f.dir, 'private-model'),
      modelKey: async () => {
        throw Error('The configured account must serve this question')
      },
    })
    await configurePlatformModel(json, endpoint.url)
    await json('POST', '/conversations/' + f.conversation.id + '/context', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'environment', environmentId: f.container.id },
    })
    const ownerInput = { requestId: randomUUID() }
    assert.equal((await api('GET', f.list, undefined, '')).status, 401)
    assert.equal((await api('GET', f.list + '?asEmployee=' + f.team.employees[0].id)).status, 403)
    const [initial, again] = await Promise.all([
      json('POST', f.list, ownerInput),
      json('POST', f.list, ownerInput),
    ])
    assert.deepEqual(initial, again)
    const next = await json('POST', f.list, { requestId: randomUUID() })
    assert.equal(next.id, initial.id)
    const id = initial.id,
      path = f.item(id),
      changes = path + '/changes',
      questions = path + '/questions',
      employee = '?asEmployee=' + f.team.employees[0].id
    const history = async () => (await json('GET', f.root + '/messages' + employee)).messages
    assert.equal((await history()).length, 2)
    assert.equal(
      (await api('GET', '/api/groups/' + f.other.id + '/reply-drafts/' + id)).status,
      404,
    )
    const get = () => json('GET', path),
      v1 = await get()
    assert.equal(v1.draft.sourceText, '请确认周一的值班安排。')
    const asking = {
      requestId: randomUUID(),
      expectedRevision: 1,
      instruction: '请拟一段简短回复。',
    }
    const asked = await json('POST', questions, asking)
    const arrived = await until(
      get,
      (r) => r.answer?.state === 'completed',
      'draft returned from private node',
    )
    assert.equal(arrived.answer.id, asked.id)
    assert.equal(arrived.draft.body, '')
    assert.equal(arrived.answer.body, '模型提出的草稿，尚待核对。')
    assert.equal(prompts.length, 1)
    assert.ok(prompts[0].body.includes(v1.draft.sourceText))
    assert.ok(!prompts[0].body.includes('Unselected private context marker'))
    assert.equal(prompts[0].name, f.container.name)
    assert.equal(endpoint.requests.length, 1)
    const query = endpoint.requests[0].body
    assert.equal(query.tools?.length ?? 0, 0)
    assert.equal(query.messages.filter((m) => m.role === 'user').at(-1).content, prompts[0].body)
    assert.ok(!JSON.stringify(query.messages).includes(f.unselected))
    assert.equal((await json('POST', questions, asking)).id, asked.id)
    assert.equal(prompts.length, 1)
    assert.equal(
      (await api('POST', questions, { ...asking, instruction: 'Other instructions' })).status,
      409,
    )
    assert.deepEqual(
      (await history()).map((m) => m.id),
      [f.source.id, f.secret.id],
    )
    const saved = await json('POST', changes, edit(1, { kind: 'edit', body: '本人核对的初稿' }))
    assert.equal(saved.revision, 2)
    assert.equal(
      (await api('POST', changes, edit(1, { kind: 'edit', body: '过期草稿' }))).status,
      409,
    )
    const returned = await json(
      'POST',
      changes,
      edit(2, { kind: 'return', reason: '写清交接时刻' }),
    )
    assert.equal(returned.state, 'returned')
    assert.equal(
      (await api('POST', changes, edit(3, { kind: 'send', bodyDigest: digest('本人核对的初稿') })))
        .status,
      409,
    )
    const finalBody = '已确认周一值班，九点交接。'
    await json('POST', changes, edit(3, { kind: 'edit', body: finalBody }))
    assert.equal(
      (await api('POST', changes, edit(4, { kind: 'send', bodyDigest: digest('different') })))
        .status,
      409,
    )
    assert.equal(
      (
        await api(
          'POST',
          changes + employee,
          edit(4, { kind: 'send', bodyDigest: digest(finalBody) }),
        )
      ).status,
      403,
    )
    const sending = edit(4, { kind: 'send', bodyDigest: digest(finalBody) })
    const [sent, retry] = await Promise.all([
      json('POST', changes, sending),
      json('POST', changes, sending),
    ])
    assert.deepEqual(sent, retry)
    assert.equal(sent.state, 'sent')
    assert.ok(sent.sentMessageId)
    assert.equal((await api('POST', changes, { ...sending, requestId: randomUUID() })).status, 409)
    assert.deepEqual(
      (await history()).map((m) => m.body),
      [v1.draft.sourceText, 'Unselected private context marker', finalBody],
    )
    assert.equal((await history()).at(-1).id, sent.sentMessageId)
    assert.equal((await history()).at(-1).author.kind, 'owner')
    assert.equal((await json('GET', '/api/groups/' + f.other.id + '/messages')).messages.length, 0)
    assert.deepEqual(
      (await json('GET', path + '/editions')).editions.map((v) => v.state),
      ['sent', 'draft', 'returned', 'draft', 'draft'],
    )
    assert.equal((await api('GET', path + '/editions' + employee)).status, 403)
    assert.equal((await json('POST', f.list, ownerInput)).id, id)
    const fresh = await json('POST', f.list, { requestId: randomUUID() })
    assert.notEqual(fresh.id, id)
    await f.container.stop()
    const freshPath = f.item(fresh.id)
    assert.equal(
      (await api('POST', freshPath + '/questions', { ...asking, requestId: randomUUID() })).status,
      503,
    )
    assert.equal(
      (
        await json(
          'POST',
          freshPath + '/changes',
          edit(1, { kind: 'edit', body: '离线时本人仍可改稿' }),
        )
      ).revision,
      2,
    )
    assert.equal(endpoint.requests.length, 1)
    const hidden = (
      await ctx.database.pool.query(
        'SELECT conversation_id AS id FROM group_reply_questions WHERE draft_id=$1',
        [id],
      )
    ).rows[0].id
    assert.equal((await api('GET', '/conversations/' + hidden + '/messages')).status, 404)
    assert.ok(!(await json('GET', '/api/work/conversations')).items.some((v) => v.id === hidden))
  },
)

test(
  'two Firefox sessions compare, return and confirm an edited reply, recovering the exact posted message after losing its acknowledgement',
  { timeout: 100000 },
  async (t) => {
    const releaseAnswer = Promise.withResolvers()
    t.after(() => releaseAnswer.resolve())
    let questions = 0
    const f = await replyFixture(t, async () => {
      questions++
      await releaseAnswer.promise
      return '助手拟稿，只有本人能看到。'
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    async function login(width) {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width, height: 870 },
      })
      assert.ok(
        (
          await context.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      const page = await context.newPage()
      page.setDefaultTimeout(13000)
      const [history] = await Promise.all([
        page.waitForResponse((r) => new URL(r.url()).pathname === f.root + '/messages' && r.ok(), {
          timeout: 30000,
        }),
        openWorkbenchPage(page, f.base + '/#groups?group=' + f.group.id, 'signed-in'),
      ])
      assert.ok((await history.json()).messages.some((message) => message.id === f.source.id))
      return page
    }
    const owner = await login(1366),
      reader = await login(390)
    const row = owner.locator('[data-group-message="' + f.source.id + '"]'),
      drawer = owner.getByRole('dialog', { name: '回复草稿', exact: true })
    async function enter() {
      await row.hover()
      await row.getByRole('button', { name: '起草回复', exact: true }).click()
    }
    await reader.getByRole('combobox', { name: '查看范围' }).selectOption(f.team.employees[0].id)
    await reader.locator('[data-group-message="' + f.source.id + '"]').waitFor()
    assert.equal(await reader.getByRole('button', { name: '起草回复', exact: true }).count(), 0)
    await owner.bringToFront()
    await enter()
    await drawer
      .getByRole('textbox', { name: '回复正文', exact: true })
      .fill('关闭后保留的私人草稿')
    if (process.env.TELOA_UI_EVIDENCE) {
      await drawer.getByText('来源消息', { exact: true }).click()
      await drawer.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-group-reply-composer.png'),
        animations: 'disabled',
      })
    }
    await owner.setViewportSize({ width: 390, height: 844 })
    const replyBody = drawer.getByRole('textbox', { name: '回复正文', exact: true })
    const bounds = await replyBody.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390)
    await replyBody.focus()
    await owner.keyboard.press('End')
    assert.equal(await replyBody.inputValue(), '关闭后保留的私人草稿')
    if (process.env.TELOA_UI_EVIDENCE)
      await drawer.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-group-reply-composer-narrow.png'),
        animations: 'disabled',
      })
    await drawer.getByRole('button', { name: '关闭并保留输入', exact: true }).click()
    await owner.setViewportSize({ width: 1366, height: 870 })
    assert.equal((await f.json('GET', f.list)).drafts.length, 0)
    const [ownerHistory] = await Promise.all([
      owner.waitForResponse(
        (response) => {
          const url = new URL(response.url())
          return (
            url.pathname === f.root + '/messages' &&
            !url.searchParams.has('asEmployee') &&
            response.ok()
          )
        },
        { timeout: 30000 },
      ),
      owner.reload({ waitUntil: 'domcontentloaded' }),
    ])
    const original = (await ownerHistory.json()).messages.find(
      (message) => message.id === f.source.id,
    )
    assert.ok(original?.body)
    await pressDuringGroupHistoryCheck(
      owner,
      row.getByRole('button', { name: '起草回复', exact: true }),
      {
        groupId: f.group.id,
        revealFrom: row.getByText(original.body, { exact: true }),
      },
    )
    assert.equal(
      await drawer.getByRole('textbox', { name: '回复正文', exact: true }).inputValue(),
      '关闭后保留的私人草稿',
    )
    await owner.evaluate(() => {
      const original = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key.includes(':group-reply:')) throw new DOMException('Full', 'QuotaExceededError')
        return original.call(this, key, value)
      }
    })
    await drawer
      .getByRole('textbox', { name: '回复正文', exact: true })
      .fill('存储空间不足时保留的输入')
    await drawer.getByRole('alert').filter({ hasText: '浏览器暂时无法保存输入' }).waitFor()
    await drawer.getByRole('button', { name: '关闭并保留输入', exact: true }).click()
    await enter()
    assert.equal(
      await drawer.getByRole('textbox', { name: '回复正文', exact: true }).inputValue(),
      '存储空间不足时保留的输入',
    )
    await drawer.getByRole('button', { name: '保存为私人草稿', exact: true }).click()
    const draft = await until(
      () => f.json('GET', f.list),
      (r) => r.drafts.length === 1,
      'private reply created',
    )
    const item = f.item(draft.drafts[0].id)
    const itemRead = (url) => url.pathname === item
    let delayedAnswers = 0
    // Install the route before the post can start a read that outlives the pending reply.
    await owner.route(itemRead, async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      if (body.answer?.state === 'completed') {
        delayedAnswers++
        // A real completed read may take longer than the draft's next scheduled check.
        await delay(1200)
      }
      await route.fulfill({ response }).catch(() => {})
    })
    await drawer.getByRole('button', { name: '请助手起草', exact: true }).click()
    await drawer.getByText('助手正在起草…', { exact: true }).waitFor()
    releaseAnswer.resolve()
    await drawer.getByText('助手拟稿，只有本人能看到。', { exact: true }).waitFor()
    await owner.unroute(itemRead)
    assert.ok(delayedAnswers > 0)
    assert.equal(questions, 1)
    assert.equal(await reader.getByText('助手拟稿，只有本人能看到。', { exact: true }).count(), 0)
    await drawer.getByRole('button', { name: '放入编辑区', exact: true }).click()
    const held = Promise.withResolvers(),
      releaseRead = Promise.withResolvers()
    await owner.route(itemRead, async (route) => {
      held.resolve()
      await releaseRead.promise
      await route.continue().catch(() => {})
    })
    try {
      const saved = owner.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === item + '/changes' &&
          response.request().method() === 'POST',
      )
      await drawer.getByRole('button', { name: '保存为私人草稿', exact: true }).click()
      const receipt = await (await saved).json()
      await held.promise
      await owner.evaluate(
        () =>
          new Promise((r) =>
            globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(r)),
          ),
      )
      assert.equal(receipt.revision, 2)
      assert.equal(
        await drawer.getByRole('button', { name: '退回修改', exact: true }).isDisabled(),
        true,
      )
      assert.equal(
        await drawer.getByRole('textbox', { name: '回复正文', exact: true }).inputValue(),
        '助手拟稿，只有本人能看到。',
      )
    } finally {
      releaseRead.resolve()
      await owner.unroute(itemRead)
    }
    await drawer.getByRole('button', { name: '退回修改', exact: true }).click()
    await drawer.getByRole('textbox', { name: '修改意见', exact: true }).fill('写清具体时刻。')
    await drawer.getByRole('button', { name: '确认退回', exact: true }).click()
    await drawer.getByText('修改意见 · 写清具体时刻。', { exact: true }).waitFor()
    const final = '周一九点交接，已核对。'
    const editor = drawer.getByRole('textbox', { name: '回复正文', exact: true })
    await editor.fill(final)
    let stored = (await f.json('GET', item)).draft
    await f.json(
      'POST',
      item + '/changes',
      edit(stored.revision, { kind: 'edit', body: '另一个设备的稿件' }),
    )
    await drawer.getByRole('button', { name: '使用最新版本', exact: true }).click()
    assert.equal(await editor.inputValue(), final)
    await drawer.getByRole('button', { name: '保存为私人草稿', exact: true }).click()
    await until(
      () => f.json('GET', item),
      (v) => v.draft.body === final,
      'reviewed revision saved',
    )
    assert.deepEqual(
      (await f.json('GET', f.root + '/messages?asEmployee=' + f.team.employees[0].id)).messages.map(
        (m) => m.id,
      ),
      [f.source.id, f.secret.id],
    )
    const send = drawer.getByRole('button', { name: '确认发送', exact: true })
    assert.ok(await send.isDisabled())
    await drawer.getByRole('checkbox', { name: '我已核对发到「排班讨论」的正文' }).check()
    if (process.env.TELOA_UI_EVIDENCE)
      await drawer.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-group-reply-review.png'),
        animations: 'disabled',
      })
    await owner.setViewportSize({ width: 390, height: 844 })
    await send.scrollIntoViewIfNeeded()
    const target = await send.boundingBox()
    assert.ok(target && target.x >= 0 && target.x + target.width <= 390)
    if (process.env.TELOA_UI_EVIDENCE)
      await drawer.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-group-reply-review-narrow.png'),
        animations: 'disabled',
      })
    let lost = false
    await owner.route('**' + item + '/changes', async (route) => {
      if (route.request().postDataJSON().change.kind === 'send' && !lost) {
        lost = true
        const done = await route.fetch()
        assert.ok(done.ok())
        await done.dispose()
        return route.abort('connectionreset')
      }
      return route.continue()
    })
    await send.click()
    await drawer.getByRole('button', { name: '查看群内消息' }).waitFor()
    assert.ok(lost)
    await reader.getByText(final, { exact: true }).waitFor()
    stored = (await f.json('GET', item)).draft
    await drawer.getByRole('button', { name: '查看群内消息' }).click()
    await owner.waitForFunction(
      (id) => globalThis.document.activeElement?.getAttribute('data-group-message') === id,
      stored.sentMessageId,
    )
    await owner.reload()
    await enter()
    await drawer.getByRole('button', { name: '查看群内消息' }).waitFor()
    await drawer.getByRole('button', { name: '版本记录' }).click()
    await drawer.getByText('v1', { exact: true }).waitFor()
    assert.equal(
      (await f.json('GET', f.root + '/messages')).messages.filter((m) => m.body === final).length,
      1,
    )
    assert.equal(await reader.getByText('另一个设备的稿件', { exact: true }).count(), 0)
    await drawer.getByRole('button', { name: '另起草一份' }).click()
    await drawer
      .getByRole('textbox', { name: '回复正文', exact: true })
      .fill('仅存在本次登录的输入')
    assert.ok(
      await owner.evaluate(() =>
        Object.keys(sessionStorage).some((k) => k.includes(':group-reply:')),
      ),
    )
    const signedOut = await owner.context().request.post(f.base + '/api/session/logout')
    assert.equal(signedOut.status(), 200)
    await owner.locator('header').getByRole('button', { name: '登录', exact: true }).waitFor()
    assert.deepEqual(
      await owner.evaluate(() =>
        Object.keys(sessionStorage).filter((k) => k.includes(':group-reply:')),
      ),
      [],
    )
  },
)
