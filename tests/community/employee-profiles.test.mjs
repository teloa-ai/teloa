import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { TeloaClient } from '../../packages/teloa/sdk/index.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'

const pathFor = (who) => '/api/teams/' + who.team.id + '/employees/' + who.employee.id + '/profile'
const fields = ({ name, duties, scope, avatarKey }) => ({ name, duties, scope, avatarKey })
test(
  'employee role editions are local to the employee, pin conversations and tasks, and require a fresh external grant for duty changes',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const runs = [],
      directInputs = []
    const a = await f.staff('第一分析组', {
      driver: async (input) => {
        const block = input.text.split('\nWork context: ')[1]
        if (block) {
          const context = JSON.parse(block)
          runs.push(context)
          return JSON.stringify({
            action: 'submit',
            report: {
              title: 'Synthetic report',
              body: context.employee.duties,
              basis: context.source.basis,
              evidence: [],
              gaps: [],
            },
          })
        }
        const context = JSON.parse(
          input.text.split('conversation history.\n')[1].split('\n\nUser message:')[0],
        )
        directInputs.push(context)
        return 'Local role: ' + context.employee.duties
      },
    })
    const b = await f.staff('第二分析组'),
      path = pathFor(a),
      other = pathFor(b)
    const get = () => f.json('GET', path)
    const original = await get(),
      b0 = await f.json('GET', other)
    assert.equal(original.revision, 0)
    const unchanged = { ...fields(original), expectedRevision: 0, requestId: randomUUID() }
    assert.deepEqual(await f.json('PUT', path, unchanged), { revision: 0 })
    assert.deepEqual(original.template, b0.template)
    assert.notEqual(a.employee.identityId, b.employee.identityId)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + a.employee.id)).status, 403)
    assert.equal((await f.api('GET', path.replace(a.team.id, b.team.id))).status, 404)
    const config = {
      requestId: randomUUID(),
      name: 'Synthetic reader',
      permissions: ['read', 'execute'],
      delivery: 'owner',
      maxConcurrent: 2,
      expiresInDays: 1,
    }
    const route = '/api/employee-integrations'
    const offered = async () =>
      (await f.json('GET', route)).employees.find((e) => e.id === a.employee.id)
    const grant = (versionId) =>
      f.json('POST', route, {
        ...config,
        requestId: randomUUID(),
        employees: [{ id: a.employee.id, versionId }],
      })
    const originalId = (await offered()).versionId,
      old = await grant(originalId)
    const identityOnly = {
      ...fields(original),
      name: '蓝组分析员',
      avatarKey: 'bot:star4:ink',
      expectedRevision: 0,
      requestId: randomUUID(),
    }
    assert.equal(
      (await f.api('PUT', path, { ...identityOnly, avatarKey: 'unknown:avatar' })).status,
      422,
    )
    assert.equal((await f.api('PUT', path, { ...identityOnly, duties: 'a\0b' })).status, 422)
    const direct = await f.open(a)
    await f.send(direct.id, 'Message before display rename')
    await f.json('PUT', path, identityOnly)
    assert.equal((await offered()).versionId, originalId)
    const first = await f.send(direct.id, 'First role')
    assert.equal(first.reply.body, 'Local role: ' + original.duties)
    assert.ok(
      directInputs.at(-1).history.some((entry) => entry.text === 'Message before display rename'),
    )
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '合成评审项目', goal: '按交办版本调查', employeeIds: [a.employee.id] },
    })
    const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: a.employee.id,
      title: '评审旧版职责',
      goal: '按交办版本调查',
      criteria: '提交依据',
    })
    const change = {
      ...fields(await get()),
      duties: 'Only this team checks revised readings',
      scope: 'Synthetic records in the first team',
      expectedRevision: 1,
      requestId: randomUUID(),
    }
    const attempts = await Promise.all(
      [change, { ...change, requestId: randomUUID() }].map((input) => f.api('PUT', path, input)),
    )
    assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409])
    const current = await get()
    assert.equal(current.revision, 2)
    assert.deepEqual(await f.json('PUT', path, unchanged), { revision: 0 })
    const history = await f.json('GET', path + '/history')
    assert.deepEqual(
      history.items.map((e) => [e.revision, e.name, e.duties]),
      [
        [2, identityOnly.name, change.duties],
        [1, identityOnly.name, original.duties],
        [0, original.name, original.duties],
      ],
    )
    assert.equal(history.nextBefore, null)
    assert.deepEqual(
      (await f.json('GET', path + '/history?before=2')).items.map((e) => e.revision),
      [1, 0],
    )
    assert.equal((await f.api('GET', path + '/history?before=0')).status, 400)
    assert.equal((await f.api('GET', path + '/history?asEmployee=' + a.employee.id)).status, 403)
    assert.deepEqual(await f.json('GET', other), b0)
    assert.deepEqual(current.template, original.template)
    assert.equal(
      (await f.json('GET', '/api/teams/' + a.team.id)).resources.find(
        (r) => r.id === a.employee.resourceId,
      ).resource.definition.duties,
      original.duties,
    )
    assert.deepEqual(await f.json('PUT', path, identityOnly), { revision: 1 })
    assert.equal(
      (await f.api('PUT', path, { ...identityOnly, name: 'Changed replay' })).status,
      409,
    )
    const roster = await f.json(
      'GET',
      '/api/work/team-directory?view=employees&q=' + encodeURIComponent(change.duties),
    )
    assert.deepEqual(
      roster.items.map((e) => [e.id, e.avatarKey]),
      [[a.employee.id, identityOnly.avatarKey]],
    )
    const next = await f.send(direct.id, 'Second role')
    assert.equal(next.reply.body, 'Local role: ' + change.duties)
    const saved = (
      await f.ctx.database.pool.query(
        'SELECT role FROM employee_dialogue_roles WHERE execution_id=$1',
        [first.r.executionId],
      )
    ).rows[0].role
    assert.equal(saved.duties, original.duties)
    const account = await offered()
    assert.notEqual(account.versionId, originalId)
    const callers = (await f.json('GET', route)).items
    assert.equal(callers.find((c) => c.id === old.caller.id).employees[0].active, false)
    const stale = await f.api('POST', route, {
      ...config,
      employees: [{ id: a.employee.id, versionId: originalId }],
    })
    assert.equal(stale.status, 409)
    const fresh = await grant(account.versionId)
    assert.equal(fresh.caller.employees[0].active, true)
    const client = new TeloaClient({ baseUrl: f.base, apiKey: old.apiKey })
    await assert.rejects(
      () =>
        client.startWork(
          { employeeId: a.employee.id, input: 'Start from old grant' },
          { requestId: randomUUID() },
        ),
      (error) => error.status === 409,
    )
    const worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    try {
      await until(
        () => f.json('GET', '/api/teams/' + a.team.id + '/assignments/' + task.taskId),
        (v) => v.state === 'awaiting-review',
        'task uses pinned employee duties',
      )
      assert.equal(runs[0].employee.duties, original.duties)
      const grantedClient = new TeloaClient({ baseUrl: f.base, apiKey: fresh.apiKey })
      const work = await grantedClient.startWork(
        { employeeId: a.employee.id, input: 'Check revised scope' },
        { requestId: randomUUID() },
      )
      assert.equal(work.employeeVersionId, account.versionId)
      assert.equal(work.employeeVersion, account.version)
      await until(
        async () => runs,
        (items) => items.some((item) => item.employee.duties === change.duties),
        'new work runs current local duties',
      )
    } finally {
      await worker.close()
    }
    await f.json('POST', '/api/teams/' + a.team.id + '/lifecycle', {
      expectedRevision: 0,
      requestId: randomUUID(),
      action: 'archive',
    })
    // Updating a display name is not intake. The archived team still rejects new direct work.
    assert.deepEqual(
      await f.json('PUT', path, {
        ...change,
        name: '归档后的显示名称',
        expectedRevision: 2,
        requestId: randomUUID(),
      }),
      { revision: 3 },
    )
    assert.equal(
      (
        await f.api('POST', '/conversations/' + direct.id + '/messages', {
          requestId: randomUUID(),
          text: 'New intake',
        })
      ).status,
      409,
    )
    assert.deepEqual(await f.json('PUT', path, identityOnly), { revision: 1 })
  },
)

test(
  'Firefox uses the original employee editor and avatar controls and keeps competing drafts on their employee',
  { timeout: 100000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      a = await f.staff('档案编辑甲队'),
      b = await f.staff('档案编辑乙队')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: 'zh-CN',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    const route = (who) =>
      f.base + '/#employees?team=' + who.team.id + '&employee=' + who.employee.id
    const details = page.getByRole('dialog', { name: a.employee.name, exact: true })
    const editor = page.getByRole('dialog', { name: '编辑员工资料' })
    const edit = async () => {
      await page.getByLabel('更多员工操作', { exact: true }).click()
      await page.getByRole('button', { name: '编辑资料', exact: true }).click()
      await editor.waitFor()
    }
    const roster = (url) =>
      url.pathname === '/api/work/team-directory' &&
      url.searchParams.get('view') === 'employees' &&
      url.searchParams.get('team') === a.team.id &&
      url.searchParams.has('sort')
    const releaseRoster = Promise.withResolvers()
    await page.route(roster, async (request) => {
      await releaseRoster.promise
      await request.continue().catch(() => {})
    })
    const openProfile = page.getByRole('button', { name: '打开员工档案' })
    try {
      await page.goto(route(a))
      const { clientX, clientY } = await pressMouseOn(page, openProfile)
      releaseRoster.resolve()
      await page.locator(`[data-roster-id="${a.employee.id}"]`).waitFor()
      await until(
        () =>
          openProfile.evaluate(
            (element, { clientX, clientY }) =>
              !element.contains(element.ownerDocument.elementFromPoint(clientX, clientY)),
            { clientX, clientY },
          ),
        Boolean,
        'loading the team roster moves the pressed profile button',
      )
    } finally {
      releaseRoster.resolve()
      await page.mouse.up()
      await page.unroute(roster)
    }
    await page.waitForURL(route(a) + '&profile=work')
    await details.waitFor()
    await edit()
    await editor.getByLabel('员工名称').fill('待核对的草稿')
    await editor.getByRole('button', { name: '取消', exact: true }).click()
    await edit()
    assert.equal(await editor.getByLabel('员工名称').inputValue(), '待核对的草稿')
    const path = pathFor(a),
      baseline = await f.json('GET', path)
    await f.json('PUT', path, {
      ...fields(baseline),
      name: '另一标签已保存',
      expectedRevision: 0,
      requestId: randomUUID(),
    })
    await editor.getByText('这份档案已有新版本。你的草稿仍然保留。').waitFor()
    assert.equal(await editor.getByLabel('员工名称').inputValue(), '待核对的草稿')
    assert.equal(await editor.getByRole('button', { name: '保存', exact: true }).isDisabled(), true)
    await editor.getByRole('button', { name: '放弃草稿，按当前版本编辑' }).click()
    assert.equal(await editor.getByLabel('员工名称').inputValue(), '另一标签已保存')
    await editor.getByLabel('员工名称').fill('值班资料复核员')
    await editor.getByLabel('岗位使命').fill('核对甲队的每日读数')
    await editor.getByLabel('负责范围').fill('甲队订阅的数据')
    await editor.getByRole('radio', { name: '四角星', exact: true }).click()
    await editor.getByRole('radio', { name: '墨黑', exact: true }).click()
    for (const [width, height, label] of [
      [1366, 900, 'desktop'],
      [390, 844, 'narrow'],
    ]) {
      await page.setViewportSize({ width, height })
      assert.ok(
        await editor.evaluate(
          (el) =>
            el.getBoundingClientRect().width <= globalThis.innerWidth &&
            globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
        ),
      )
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await editor.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-employee-profile-' + label + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await page.setViewportSize({ width: 1366, height: 900 })
    let lost = false
    await page.route('**' + path, async (route) => {
      if (!lost && route.request().method() === 'PUT') {
        lost = true
        assert.ok((await route.fetch()).ok())
        return route.abort('failed')
      }
      return route.continue()
    })
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await editor.getByRole('button', { name: '重试原保存请求' }).click()
    assert.equal(lost, true)
    const renamed = page.getByRole('dialog', { name: '值班资料复核员', exact: true })
    await renamed.getByRole('tab', { name: '能力', exact: true }).click()
    await renamed
      .getByRole('tabpanel', { name: '能力' })
      .getByText('核对甲队的每日读数', { exact: true })
      .waitFor()
    await renamed.locator('[data-avatar="bot:star4:ink"]').waitFor()
    await renamed.getByText('修改记录', { exact: true }).click()
    await renamed
      .locator('[data-profile-edition="0"]')
      .getByText(a.employee.name, { exact: true })
      .waitFor()
    await renamed
      .locator('[data-profile-edition="2"]')
      .getByText('核对甲队的每日读数', { exact: true })
      .waitFor()
    await renamed.getByRole('button', { name: /值班资料复核员/ }).click()
    await page.waitForURL((u) => u.hash.startsWith('#conversation='))
    await page.locator('header [data-avatar="bot:star4:ink"]').waitFor()
    const sourceConversation = page.url()
    await a.stop()
    const identity = page.getByRole('button', { name: '查看档案 · 值班资料复核员', exact: true })
    assert.equal(
      await identity.count(),
      1,
      'the original employee header opens the selected profile',
    )
    const inspector = page.locator('[data-conversation-employee-tab="' + a.employee.id + '"]')
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await identity.press('Enter')
      await inspector.getByRole('heading', { name: '值班资料复核员', exact: true }).waitFor()
      assert.ok(await inspector.evaluate((pane) => pane.scrollWidth <= pane.clientWidth + 2))
      assert.equal(await identity.getAttribute('aria-expanded'), 'true')
      if (process.env.TELOA_UI_EVIDENCE) {
        await page.locator('[data-environment-files]').screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-chat-employee-' + width + '.png'),
          animations: 'disabled',
        })
      }
      await inspector.getByRole('tab', { name: '能力' }).click()
      await inspector
        .getByRole('tabpanel', { name: '能力' })
        .getByText('核对甲队的每日读数', { exact: true })
        .waitFor()
      const sourceTeam = inspector.getByRole('button', { name: a.team.name, exact: true })
      await sourceTeam.click()
      const business = page.locator('[data-conversation-business-tab="' + a.team.id + '"]')
      await business.getByRole('heading', { name: a.team.name, exact: true }).waitFor()
      assert.equal(page.url(), sourceConversation)
      await page
        .getByRole('tab', { name: a.team.name, exact: true })
        .locator('..')
        .getByRole('button', { name: '关闭 ' + a.team.name })
        .press('Enter')
      await business.waitFor({ state: 'detached' })
      assert.equal(
        await inspector.getByRole('tab', { name: '能力' }).getAttribute('aria-selected'),
        'true',
      )
      assert.equal(
        await sourceTeam.evaluate((button) => button === button.ownerDocument.activeElement),
        true,
      )
      assert.equal(page.url(), sourceConversation)
      await page.getByRole('button', { name: '关闭 值班资料复核员', exact: true }).press('Enter')
      await inspector.waitFor({ state: 'detached' })
      assert.equal(
        await identity.evaluate((button) => button === button.ownerDocument.activeElement),
        true,
      )
    }
    const teamDetails = '/api/teams/' + a.team.id
    const otherTeam = await f.json('GET', '/api/teams/' + b.team.id)
    const wrongTeam = (url) => url.pathname === teamDetails
    await page.route(wrongTeam, (route) => route.fulfill({ json: otherTeam }))
    await identity.click()
    await inspector.getByRole('alert').waitFor()
    assert.equal(await inspector.getByRole('tab', { name: '能力' }).count(), 0)
    assert.doesNotMatch(await inspector.innerText(), new RegExp(b.team.name))
    await page.unroute(wrongTeam)
    await inspector.getByRole('button', { name: '重试' }).click()
    await inspector.getByRole('heading', { name: '值班资料复核员', exact: true }).waitFor()
    const otherChat = await f.open(b)
    const otherTerminals = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/conversations/' + otherChat.id + '/terminals')
        otherTerminals.push(request.url())
    })
    await page.evaluate((id) => {
      globalThis.location.hash = 'conversation=' + id
    }, otherChat.id)
    await page.getByRole('button', { name: '查看档案 · ' + b.employee.name, exact: true }).waitFor()
    assert.equal(await inspector.count(), 0)
    assert.equal(await page.locator('[data-environment-files]').count(), 0)
    assert.equal(otherTerminals.length, 0)
    await page.goto(f.base + '/#teams?view=employees')
    const card = page.locator('[data-directory-employee="' + a.employee.id + '"]')
    await card.getByText('值班资料复核员', { exact: true }).waitFor()
    await card.getByText('核对甲队的每日读数', { exact: true }).waitFor()
    await card.locator('[data-avatar="bot:star4:ink"]').waitFor()
    await page.goto(route(b))
    await page.getByRole('button', { name: '打开员工档案' }).click()
    const other = page.getByRole('dialog', { name: b.employee.name, exact: true })
    await other.locator('[data-avatar="general"]').waitFor()
    await edit()
    assert.equal(await editor.getByLabel('员工名称').inputValue(), b.employee.name)
    assert.notEqual(await editor.getByLabel('负责范围').inputValue(), '甲队订阅的数据')
    const german = await browser.newContext({
      locale: 'de',
      storageState: await context.storageState(),
    })
    const translated = await german.newPage()
    await translated.goto(route(a))
    // The roster is navigable by the employee identity regardless of language.
    const localeButton = translated.getByRole('button', {
      name: 'Mitarbeiterprofil öffnen',
      exact: true,
    })
    await localeButton.click()
    await translated.getByLabel('Weitere Mitarbeiteraktionen', { exact: true }).click()
    await translated.getByRole('button', { name: 'Profil bearbeiten', exact: true }).click()
    const germanEditor = translated.getByRole('dialog', {
      name: 'Mitarbeiterprofil bearbeiten',
      exact: true,
    })
    await germanEditor.getByRole('radio', { name: 'Tintenschwarz', exact: true }).waitFor()
    assert.equal(
      await germanEditor.getByLabel('Zuständigkeitsbereich').inputValue(),
      '甲队订阅的数据',
    )
    await german.close()
  },
)
