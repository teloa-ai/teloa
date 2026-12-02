import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { configurePlatformModel, textProvider } from './auxiliary-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { activateDuringFocusRefresh, pressMouseOn } from './pointer-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

const createProject = (f, title, employeeIds = []) =>
  f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: { title, goal: '跟进交付', employeeIds },
  })
const archive = async (f, project) =>
  f.json('POST', '/api/projects/' + project.id + '/changes', {
    requestId: randomUUID(),
    expectedRevision: (await f.json('GET', '/api/projects/' + project.id)).revision,
    change: { kind: 'state', action: 'archive', reason: '本轮已交付' },
  })

test(
  'saved memories open from the original project book, retain their fixed basis and remain withdrawable after archive',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const project = await createProject(f, '交付协调'),
      other = await createProject(f, '其他项目')
    const root = '/api/memories/project/' + project.id
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 860 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const button = (view, name) => view.getByRole('button', { name, exact: true })
    const dialog = (name) => page.getByRole('dialog', { name, exact: true })
    const context = dialog('项目上下文'),
      panel = context.getByRole('region', { name: '已保存记忆' })
    const open = async (p, title) => {
      await page.goto(f.base + '/#projects?project=' + p.id)
      await page.getByRole('heading', { name: title, level: 1 }).waitFor()
      await button(page, '项目上下文').click()
      await panel.waitFor()
    }
    await open(project, '交付协调')
    await button(panel, '添加记忆').click()
    const editor = dialog('添加记忆')
    await editor.getByLabel('记忆标题', { exact: true }).fill('交付日期')
    await editor.getByLabel('记忆正文', { exact: true }).fill('按交付日核对进度。')
    await button(editor, '保存修改').click()
    const row = panel.locator('details').filter({ hasText: '交付日期' })
    await row.locator('summary').press('Enter')
    await row.getByText('按交付日核对进度。', { exact: true }).waitFor()
    const [edition] = (await f.json('GET', root)).items
    assert.equal(edition.scope.id, project.id)
    assert.deepEqual(edition.evidence, [[{ kind: 'owner' }]])
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [name, width, height] of [
        ['desktop', 1366, 860],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await row.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-project-memory-' + name + '.png'),
          animations: 'disabled',
        })
      }
    }
    const correctButton = button(row, '纠正记忆')
    const correct = dialog('纠正记忆')
    const correctBody = correct.getByLabel('记忆正文', { exact: true })
    const checkingCorrection = Promise.withResolvers()
    const releaseCorrection = Promise.withResolvers()
    const correctionRead = (url) => url.pathname === root
    const holdCorrection = async (route) => {
      checkingCorrection.resolve()
      await releaseCorrection.promise
      await route.continue().catch(() => {})
    }
    await pressMouseOn(page, correctButton)
    await page.route(correctionRead, holdCorrection)
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await checkingCorrection.promise
      await correctButton.waitFor({ state: 'detached' })
      await page.mouse.up()
      await correct.waitFor({ timeout: 5000 })
      assert.equal(await correctBody.count(), 0)
    } finally {
      releaseCorrection.resolve()
      await page.unroute(correctionRead, holdCorrection)
    }
    assert.equal(await correctBody.inputValue(), '按交付日核对进度。')
    await correctBody.fill('核对接收日期。')
    await button(correct, '保存修改').click()
    await row.getByText('核对接收日期。', { exact: true }).waitFor()
    await button(row, '查看记忆依据').click()
    const basis = dialog('查看记忆依据')
    await button(basis, '本人提供').click()
    await basis.locator('pre').getByText('核对接收日期。', { exact: true }).waitFor()
    const previous = await f.json('GET', root + '/' + edition.id + '/versions/1')
    assert.equal(previous.body, '按交付日核对进度。')
    const checking = Promise.withResolvers()
    const release = Promise.withResolvers()
    await page.route(
      (url) => url.pathname === root,
      async (route) => {
        checking.resolve()
        await release.promise
        await route.continue().catch(() => {})
      },
      { times: 1 },
    )
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await checking.promise
      await basis.locator('pre').waitFor({ state: 'hidden' })
      assert.ok(
        await basis.isVisible(),
        'the top drawer stays open while its contents are reauthorized',
      )
      await page.keyboard.press('Escape')
      await basis.waitFor({ state: 'hidden' })
      assert.ok(await context.isVisible(), 'Escape dismisses only the evidence drawer')
    } finally {
      release.resolve()
    }
    await basis.waitFor({ state: 'hidden' })
    await button(row, '纠正记忆').click()
    await correct.waitFor()
    await archive(f, project)
    await button(panel, '添加记忆').waitFor({ state: 'detached' })
    await correct.waitFor({ state: 'hidden' })
    assert.equal(await button(panel, '添加记忆').count(), 0)
    assert.equal(await button(row, '纠正记忆').count(), 0)
    await button(row, '撤回记忆').click()
    const withdraw = dialog('撤回记忆')
    await button(withdraw, '取消').click()
    assert.equal((await f.json('GET', root)).items.length, 1)
    await button(row, '撤回记忆').click()
    await button(withdraw, '撤回记忆').click()
    await row.waitFor({ state: 'detached' })
    assert.equal((await f.api('GET', root + '/' + edition.id + '/versions/1')).status, 404)
    await page.keyboard.press('Escape')
    await open(other, '其他项目')
    await panel.getByText('暂无内容', { exact: true }).waitFor()
    assert.equal(await panel.locator('details').count(), 0)
  },
)

test(
  'the project memory editor distinguishes two editions of the same document and drops the open basis when the selected share is removed',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '项目小组'),
      staff = await activateTeamEmployee(f.json, team, f.endpoint)
    f.closePeers(() => staff.peer.stop())
    const p = await createProject(f, '范围核对', [staff.employee.id]),
      materials = '/api/projects/' + p.id + '/materials'
    const one = await f.json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      format: 'text',
      title: '日程依据',
      body: '第一版约定周五。',
    })
    const two = await f.json('POST', '/api/materials/' + one.documentId + '/versions', {
      requestId: randomUUID(),
      expectedVersion: 1,
      format: 'text',
      title: '日程依据',
      body: '第二版约定周四。',
    })
    const editions = [one, two].map(({ documentId, version, digest }) => ({
      documentId,
      version,
      digest,
    }))
    const linked = await f.json('POST', materials, {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'add', editions },
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#projects?project=' + p.id)
    await page.getByRole('button', { name: '项目上下文', exact: true }).click()
    const panel = page.getByRole('region', { name: '已保存记忆' })
    await panel.getByRole('button', { name: '添加记忆' }).click()
    const editor = page.getByRole('dialog', { name: '添加记忆' })
    await editor.getByLabel('记忆标题', { exact: true }).fill('周五交付')
    await editor.getByLabel('记忆正文', { exact: true }).fill('按第一版安排跟进。')
    await editor.getByRole('combobox').first().selectOption('material')
    const picker = editor.getByRole('combobox', { name: '选择资料' }),
      scope = editor.getByRole('combobox', { name: '资料范围' })
    const first = picker.getByRole('option', { name: /日程依据 · v1/ }),
      second = picker.getByRole('option', { name: /日程依据 · v2/ })
    await second.waitFor({ state: 'attached' })
    assert.notEqual(await first.getAttribute('value'), await second.getAttribute('value'))
    await picker.selectOption(await first.getAttribute('value'))
    await scope.selectOption('team')
    assert.equal(await picker.inputValue(), '')
    assert.equal(await editor.getByRole('button', { name: '保存修改' }).isDisabled(), true)
    await scope.selectOption('project')
    await first.waitFor({ state: 'attached' })
    await picker.selectOption(await first.getAttribute('value'))
    await editor.getByRole('button', { name: '保存修改' }).click()
    const row = panel.locator('details').filter({ hasText: '周五交付' })
    const root = '/api/memories/project/' + p.id
    await editor.waitFor({ state: 'hidden' })
    await activateDuringFocusRefresh(page, row.locator('summary'), 'Enter', root)
    await row.getByRole('button', { name: '查看记忆依据' }).click()
    const basis = page.getByRole('dialog', { name: '查看记忆依据' })
    await basis.getByRole('button', { name: /v1/ }).click()
    await basis.locator('pre').getByText('第一版约定周五。', { exact: true }).waitFor()
    const [note] = (await f.json('GET', root)).items
    assert.deepEqual(note.evidence, [[{ kind: 'material', ...editions[0] }]])
    const share = (await f.json('GET', materials)).items.find((m) => m.version === 1)
    await f.json('POST', materials, {
      requestId: randomUUID(),
      expectedRevision: linked.revision,
      change: { kind: 'remove', shareId: share.id },
    })
    await basis.waitFor({ state: 'hidden' })
    await row.waitFor({ state: 'detached' })
    assert.equal((await f.json('GET', root)).items.length, 0)
    assert.deepEqual(
      (await f.json('GET', materials)).items.map((m) => m.version),
      [2],
    )
  },
)

test(
  'archiving a project rejects new memory and extraction, preserves prior receipts and prevents publication from an in-flight model',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '项目资料组')
    const staff = await activateTeamEmployee(f.json, team, f.endpoint)
    f.closePeers(() => staff.peer.stop())
    const project = await createProject(f, '交付项目', [staff.employee.id])
    const root = '/api/memories/project/' + project.id
    const material = await f.json('POST', '/api/materials', {
      requestId: randomUUID(),
      title: '交付日程',
      body: '本轮周五交付。',
      format: 'text',
      source: { kind: 'authored' },
    })
    const source = { documentId: material.documentId, version: 1, digest: material.digest }
    const grant = '/api/teams/' + team.id + '/materials/' + source.documentId
    await f.json('PUT', grant + '/use', {
      expectedRevision: 0,
      use: { mode: 'fixed', version: 1, searchable: false },
    })
    await f.json('PUT', grant + '/employees/' + staff.employee.id, {
      expectedRevision: 0,
      access: 'read',
    })
    const note = {
      requestId: randomUUID(),
      title: '交付日',
      body: '原记录',
      evidence: [[{ kind: 'owner' }]],
    }
    const added = await f.json('POST', root, note),
      changes = root + '/' + added.id + '/changes'
    const correction = {
      action: 'correct',
      requestId: randomUUID(),
      expectedVersion: 1,
      title: note.title,
      body: '核对后的记录',
    }
    const revised = await f.json('POST', changes, correction)
    const sent = Promise.withResolvers(),
      resume = Promise.withResolvers()
    const endpoint = await textProvider(t, async () => {
      sent.resolve()
      await resume.promise
      return { text: JSON.stringify({ title: '模型生成', body: '已过期的回答' }) }
    })
    t.after(() => resume.resolve())
    await configurePlatformModel(f.json, endpoint.url)
    const extraction = {
      requestId: randomUUID(),
      contributorId: staff.employee.id,
      sources: [{ kind: 'material', ...source }],
    }
    const job = await f.json('POST', root + '/extractions', extraction)
    try {
      await sent.promise
      await archive(f, project)
    } finally {
      resume.resolve()
    }
    const after = await until(
      () => f.json('GET', root + '/extractions/' + job.id),
      (r) => r.status === 'failed',
      'archived project extraction receipt',
    )
    assert.equal(after.reason, 'project_archived')
    assert.equal((await f.json('POST', root + '/extractions', extraction)).id, job.id)
    for (const [where, value] of [
      [root, note],
      [changes, { ...correction, expectedVersion: 2 }],
      [root + '/extractions', extraction],
    ]) {
      const denied = await f.api('POST', where, { ...value, requestId: randomUUID() })
      assert.equal(denied.status, 409)
      assert.equal((await denied.json()).error, 'project_archived')
    }
    assert.deepEqual(await f.json('POST', root, note), added)
    assert.deepEqual(await f.json('POST', changes, correction), revised)
    assert.equal(endpoint.requests.length, 1)
    assert.deepEqual(
      (await f.json('GET', root)).items.map((r) => r.body),
      [correction.body],
    )
    await f.json('PUT', grant + '/employees/' + staff.employee.id, {
      expectedRevision: 1,
      access: 'none',
    })
    assert.equal((await f.api('GET', root + '/extractions/' + job.id)).status, 404)
  },
)
