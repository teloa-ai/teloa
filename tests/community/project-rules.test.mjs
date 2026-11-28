import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

const project = (f, title, employeeIds = []) =>
  f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: {
      title,
      goal: '核对项目交付',
      employeeIds,
      ...(employeeIds.length > 1 ? { leaderId: employeeIds[0] } : {}),
    },
  })
const create = (topic, body) => ({ action: 'create', topic, body, requestId: randomUUID() })
const revise = (ruleId, expectedVersion, body) => ({
  action: 'revise',
  ruleId,
  expectedVersion,
  body,
  requestId: randomUUID(),
})
const withdraw = (ruleId, expectedVersion) => ({
  action: 'withdraw',
  ruleId,
  expectedVersion,
  requestId: randomUUID(),
})

test(
  'owner-confirmed project rules reach each member in that project and a withdrawal removes the text from later inputs',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const a = await f.staff('计划组'),
      b = await f.staff('交付组')
    const p = await project(f, '交付协调', [a.employee.id, b.employee.id]),
      other = await project(f, '其他交付', [a.employee.id])
    const root = '/api/projects/' + p.id + '/rules',
      elsewhere = '/api/projects/' + other.id + '/rules'
    const cmd = create('验收 A', '复核时保留原始日期。')
    const [one, replayed] = await Promise.all([
      f.json('POST', root, cmd),
      f.json('POST', root, cmd),
    ])
    assert.deepEqual(one, replayed)
    assert.equal(one.requestId, cmd.requestId)
    assert.equal(one.version, 1)
    assert.equal((await f.api('POST', root, { ...cmd, body: '不同操作' })).status, 409)
    assert.equal((await f.api('POST', root, create('验收 Ａ', '重复主题。'))).status, 409)
    assert.equal((await f.api('GET', elsewhere + '/' + one.ruleId)).status, 404)
    assert.equal(
      (await f.api('GET', root + '/requests/' + cmd.requestId + '?asEmployee=' + a.employee.id))
        .status,
      403,
    )
    assert.equal(
      (await f.api('POST', root + '?asEmployee=' + b.employee.id, create('无授权', '内容'))).status,
      403,
    )
    const privateChat = await f.open(a),
      same = await f.open(a, other.id)
    const ca = await f.json('POST', a.root, {
        mode: 'new',
        requestId: randomUUID(),
        projectId: p.id,
        projectOptions: { title: '复核交付', includeMemory: false },
      }),
      cb = await f.open(b, p.id)
    async function delivered(chat) {
      await f.send(chat.id, '请核对交付。')
      const turn = f.seen.at(-1).text
      return { input: JSON.parse(turn.split('\n')[1]), turn }
    }
    for (const chat of [ca, cb]) {
      const { input, turn } = await delivered(chat)
      assert.deepEqual(input.project.rules, [
        { id: one.ruleId, topic: cmd.topic, body: cmd.body, version: 1 },
      ])
      assert.match(turn, /owner-confirmed project rules/)
    }
    assert.equal((await delivered(privateChat)).input.project, null)
    assert.equal((await delivered(same)).input.project.rules, undefined)
    const v2 = await f.json('POST', root, revise(one.ruleId, 1, '交付前标明核准时间。'))
    assert.equal(v2.version, 2)
    assert.equal((await f.api('POST', root, withdraw(one.ruleId, 1))).status, 409)
    const second = await delivered(ca)
    assert.equal(second.input.project.rules[0].version, 2)
    assert.ok(!second.turn.includes(cmd.body))
    const remove = withdraw(one.ruleId, 2)
    const gone = await f.json('POST', root, remove)
    assert.equal(gone.version, 3)
    assert.deepEqual(await f.json('GET', root + '/requests/' + remove.requestId), gone)
    assert.deepEqual(await f.json('GET', root + '/requests/' + cmd.requestId), one)
    assert.deepEqual(await f.json('GET', root + '/' + one.ruleId), {
      id: one.ruleId,
      topic: cmd.topic,
      body: null,
      version: 3,
    })
    assert.equal((await f.json('GET', root)).total, 1)
    const later = await delivered(cb)
    assert.equal(later.input.project.rules, undefined)
    assert.ok(!later.turn.includes(cmd.body) && !later.turn.includes('交付前标明核准时间。'))
    const replacement = await f.json('POST', root, create(cmd.topic, '这是本人新建的规则。'))
    assert.notEqual(replacement.ruleId, one.ruleId)
    await f.json('POST', '/api/projects/' + p.id + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'state', action: 'archive', reason: '完成' },
    })
    assert.equal((await f.api('POST', root, create('归档新规则', '正文'))).status, 409)
    assert.equal((await f.json('POST', root, withdraw(replacement.ruleId, 1))).version, 2)
  },
)

test(
  'the original project rule controls retain a draft, recover a saved revision and withdraw only after confirmation',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const p = await project(f, '交付协调'),
      other = await project(f, '分开的项目'),
      root = '/api/projects/' + p.id + '/rules'
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 860 },
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    const button = (from, name) => from.getByRole('button', { name, exact: true })
    const drawer = page.getByRole('dialog', { name: '项目上下文' }),
      rules = drawer.getByRole('region', { name: '规则', exact: true })
    const show = async (id, title) => {
      await page.goto(f.base + '/#projects?project=' + id)
      await page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor()
      await button(page, '项目上下文').click()
      await button(rules, '添加规则').waitFor()
    }
    await show(p.id, '交付协调')
    await button(rules, '添加规则').click()
    await rules.getByLabel('主题', { exact: true }).fill('交付标准')
    await rules.getByLabel('正文', { exact: true }).fill('交付前请两位负责人核对。')
    assert.equal((await f.json('GET', root)).total, 0)
    const remembered = () =>
      page.evaluate(() =>
        Object.entries(globalThis.sessionStorage)
          .filter(([key]) => key.startsWith('teloa:project-rules:'))
          .map(([key, v]) => [key, JSON.parse(v)]),
      )
    const before = await remembered()
    assert.equal(before[0]?.[1].body, '交付前请两位负责人核对。')
    await page.reload()
    await button(page, '项目上下文').click()
    await button(rules, '添加规则').waitFor()
    assert.deepEqual(await remembered(), before)
    assert.equal(
      await rules.getByLabel('正文', { exact: true }).inputValue(),
      '交付前请两位负责人核对。',
    )
    const save = button(rules, '保存')
    await save.click({ trial: true })
    const reading = Promise.withResolvers(),
      release = Promise.withResolvers()
    const holdRefresh = async (route) => {
      if (route.request().method() === 'GET') {
        reading.resolve()
        await release.promise
      }
      await route.continue()
    }
    await page.route('**' + root, holdRefresh)
    try {
      await save.hover()
      await page.mouse.down()
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await reading.promise
      assert.equal(
        await save.isEnabled(),
        true,
        'refreshing the directory keeps a new rule draft submittable',
      )
      const reply = page.waitForResponse(
        (r) => new URL(r.url()).pathname === root && r.request().method() === 'POST',
      )
      await page.mouse.up()
      assert.ok((await reply).ok())
    } finally {
      release.resolve()
      await page.unrouteAll({ behavior: 'wait' })
    }
    await rules.getByText('已保存 · v1', { exact: true }).waitFor()
    const [{ id }] = (await f.json('GET', root)).items
    const row = rules.locator('details').filter({ hasText: '交付标准' })
    await row.locator('summary').click()
    const edit = button(row, '编辑')
    const refreshWhileOpening = f.holdSuccessfulResponses('GET', root)
    try {
      await edit.hover()
      await page.mouse.down()
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await refreshWhileOpening.received
      assert.equal(
        await edit.isEnabled(),
        true,
        'refreshing a visible rule permits opening its draft',
      )
      await page.mouse.up()
      await rules.getByLabel('正文', { exact: true }).waitFor()
      assert.equal((await f.json('GET', root + '/' + id)).version, 1)
    } finally {
      refreshWhileOpening.release()
    }
    const body = rules.getByLabel('正文', { exact: true })
    await body.fill('改为逐版核对交付编号。')
    await f.json('POST', root, revise(id, 1, '另一端已补充验收时间。'))
    await button(rules, '按当前版本继续草稿').waitFor()
    assert.equal(await button(rules, '保存').isDisabled(), true)
    assert.equal(await body.inputValue(), '改为逐版核对交付编号。')
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [name, width, height] of [
        ['desktop', 1366, 860],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await rules.locator('form').screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-project-rules-' + name + '.png'),
          animations: 'disabled',
        })
      }
    }
    await button(rules, '按当前版本继续草稿').click()
    let sent
    await page.route('**' + root, async (route) => {
      if (route.request().method() !== 'POST' || sent) return route.continue()
      sent = route.request().postDataJSON().requestId
      assert.ok((await route.fetch()).ok())
      await route.abort()
    })
    await button(rules, '保存').click()
    await button(rules, '核对上次结果').waitFor()
    await page.reload()
    await button(page, '项目上下文').click()
    await button(rules, '添加规则').waitFor()
    await button(rules, '核对上次结果').click()
    await rules.getByText('已保存 · v3', { exact: true }).waitFor()
    assert.equal((await f.json('GET', root + '/requests/' + sent)).version, 3)
    await row.locator('summary').click()
    await button(row, '撤回').click()
    await button(rules, '丢弃草稿').click()
    assert.equal((await f.json('GET', root + '/' + id)).version, 3)
    await button(row, '撤回').click()
    await button(rules.locator('form'), '撤回').click()
    await rules.getByRole('status').filter({ hasText: '已撤回 · v4' }).waitFor()
    await page.keyboard.press('Escape')
    await show(other.id, '分开的项目')
    assert.equal(await rules.locator('details').count(), 0)
    assert.equal((await f.json('GET', root + '/' + id)).body, null)
    const otherRoot = '/api/projects/' + other.id + '/rules'
    const attempts = []
    const otherCommand = create('另一条规则', '来自同一项目的另一份回执。')
    let allowResend = false
    await page.route('**' + otherRoot, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      attempts.push(route.request().postDataJSON().requestId)
      if (!allowResend) return route.abort()
      assert.ok((await route.fetch()).ok())
      const unrelated = await f.json('GET', otherRoot + '/requests/' + otherCommand.requestId)
      return route.fulfill({ json: unrelated })
    })
    await button(rules, '添加规则').click()
    await rules.getByLabel('主题', { exact: true }).fill('交付编号')
    await rules.getByLabel('正文', { exact: true }).fill('附上本次交付编号。')
    await Promise.all([
      page.waitForEvent('requestfailed', {
        predicate: (request) =>
          request.method() === 'POST' && new URL(request.url()).pathname === otherRoot,
      }),
      button(rules, '保存').click(),
    ])
    await button(rules, '核对上次结果').click()
    await rules.getByText('尚未查到原回执。', { exact: true }).waitFor()
    assert.equal((await f.json('GET', otherRoot)).total, 0)
    assert.equal(attempts.length, 1)
    await f.json('POST', otherRoot, otherCommand)
    allowResend = true
    await button(rules, '重新发送原操作').click()
    const saved = rules.getByText('已保存 · v1', { exact: true })
    await rules.getByRole('alert').or(saved).waitFor()
    assert.equal(await saved.count(), 0, 'another new rule cannot confirm the original draft')
    assert.equal((await remembered())[0][1].requestId, attempts[0])
    await button(rules, '核对上次结果').click()
    await saved.waitFor()
    assert.deepEqual(attempts, [attempts[0], attempts[0]])
    assert.equal((await f.json('GET', otherRoot)).total, 2)
  },
)

test(
  'a required rule collection over the execution input limit stays editable and no model or assignment starts',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      staff = await f.staff('交付团队')
    const p = await project(f, '多项交付规范', [staff.employee.id]),
      root = '/api/projects/' + p.id
    const chat = await f.open(staff, p.id)
    // Seed independently valid active editions. Together they exceed both published prompt envelopes.
    await f.ctx.database.pool.query(
      `WITH inserted AS (
     INSERT INTO project_rules(id,project_id,topic,topic_key,version,active)
     SELECT gen_random_uuid(),$1,'交付规则 '||n,'rule-'||n,1,true FROM generate_series(1,132) n RETURNING id,project_id
   ) INSERT INTO project_rule_versions(rule_id,version,body,author_id,request_id)
     SELECT r.id,1,repeat('x',16000),p.owner_id,gen_random_uuid() FROM inserted r JOIN projects p ON p.id=r.project_id`,
      [p.id],
    )
    const dir = await f.json('GET', root + '/rules')
    assert.equal(dir.total, 132)
    assert.equal(dir.items.length, 50)
    const next = await f.json('GET', root + '/rules?cursor=' + dir.next)
    assert.equal(next.items.length, 50)
    assert.equal(new Set([...dir.items, ...next.items].map((r) => r.id)).size, 100)
    const message = { requestId: randomUUID(), text: '核对交付。' }
    const work = {
      requestId: randomUUID(),
      employeeId: staff.employee.id,
      expectedRevision: 0,
      title: '交付',
      goal: '核对交付',
      criteria: '保留依据',
    }
    for (const [where, body] of [
      ['/conversations/' + chat.id + '/messages', message],
      [root + '/tasks', work],
    ]) {
      const response = await f.api('POST', where, body)
      assert.equal(response.status, 422)
      assert.equal((await response.json()).error, 'project_required_context_too_large')
    }
    assert.equal(f.seen.length, 0)
    assert.equal((await f.api('GET', root + '/tasks/receipts/' + work.requestId)).status, 404)
    assert.equal(
      (await f.json('POST', root + '/rules', revise(dir.items[0].id, 1, '已精简。'))).version,
      2,
    )
    const last = await f.json('GET', root + '/rules?cursor=' + next.next)
    for (const rule of [...dir.items.slice(1), ...next.items, ...last.items])
      await f.json('POST', root + '/rules', withdraw(rule.id, rule.version))
    await f.send(chat.id, message.text, message.requestId)
    assert.ok(f.seen[0].text.includes('已精简。'))
    const assigned = await f.json('POST', root + '/tasks', work)
    assert.deepEqual(await f.json('GET', root + '/tasks/receipts/' + work.requestId), assigned)
  },
)
