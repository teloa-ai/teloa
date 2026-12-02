import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

const create = (f, title, employeeIds = [], extra = {}) =>
  f.json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: { title, goal: '核对交付约定', employeeIds, ...extra },
  })
const request = (version, body) => ({ requestId: randomUUID(), expectedVersion: version, body })

test(
  'a project brief follows the original save and reaches only new work of the selected project',
  { timeout: 120000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const outOfScope = '保留原始资料，不修改供应记录。'
    const staff = await f.staff('项目核对组'),
      project = await create(f, '甲项目', [staff.employee.id], { outOfScope }),
      other = await create(f, '乙项目', [staff.employee.id])
    const path = '/api/projects/' + project.id + '/background',
      elsewhere = '/api/projects/' + other.id + '/background'
    assert.deepEqual(await f.json('GET', path), { projectId: project.id, version: 0, body: '' })
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal(
      (await f.api('POST', path + '?asEmployee=' + staff.employee.id, request(0, 'ab'))).status,
      403,
    )
    const input = request(0, '第一版：交付清单附上验收日期。')
    const [a, b] = await Promise.all([f.json('POST', path, input), f.json('POST', path, input)])
    assert.deepEqual(a, b)
    assert.equal(a.version, 1)
    assert.equal((await f.api('POST', path, { ...input, body: '另一个操作' })).status, 409)
    assert.equal((await f.api('POST', path, request(0, '旧草稿'))).status, 409)
    assert.equal((await f.api('GET', elsewhere + '/requests/' + input.requestId)).status, 404)
    const conversation = await f.json('POST', staff.root, {
      requestId: randomUUID(),
      mode: 'new',
      projectId: project.id,
      projectOptions: { title: '核对原约定', includeMemory: false },
    })
    async function delivered(id) {
      await f.send(id, '请说明工作范围')
      const turn = f.seen.at(-1).text
      return JSON.parse(turn.split('\n')[1])
    }
    const scoped = (await delivered(conversation.id)).project
    assert.deepEqual(scoped.background, a)
    assert.equal(scoped.outOfScope, outOfScope)
    const elsewhereContext = (await delivered((await f.open(staff, other.id)).id)).project
    assert.equal(elsewhereContext.background, undefined)
    assert.equal(elsewhereContext.outOfScope, undefined)
    assert.equal((await delivered((await f.open(staff)).id)).project, null)
    const second = await f.json('POST', path, request(1, '第二版：另附负责人。'))
    assert.deepEqual((await delivered(conversation.id)).project.background, second)
    assert.deepEqual(await f.json('GET', path + '/requests/' + input.requestId), a)
    assert.equal((await f.json('POST', path, request(2, ''))).version, 3)
    assert.equal((await delivered(conversation.id)).project.background, undefined)
    await f.json('POST', '/api/projects/' + project.id + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'state', action: 'archive', reason: '已办理完毕' },
    })
    assert.equal((await f.api('POST', path, request(3, '归档后草稿'))).status, 409)
    assert.deepEqual(await f.json('POST', path, input), a)
  },
)

test(
  'the project context drawer retains a draft during a concurrent edit and recovers a lost save on narrow and desktop screens',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const project = await create(f, '交付协调'),
      other = await create(f, '设备点验')
    const path = '/api/projects/' + project.id + '/background'
    const otherBrief = await f.json(
      'POST',
      '/api/projects/' + other.id + '/background',
      request(0, '另一项目的设备资料只用于点验。'),
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 860 },
      colorScheme: 'light',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const button = (from, name) => from.getByRole('button', { name, exact: true })
    const drawer = page.getByRole('dialog', { name: '项目上下文' })
    const address = f.base + '/#projects?project=' + project.id
    async function openDrawer() {
      await button(page, '项目上下文').click()
      await drawer.getByRole('heading', { name: '简报' }).waitFor()
    }
    await page.goto(address)
    await openDrawer()
    await button(drawer, '编辑').click()
    await drawer.getByRole('textbox', { name: '简报' }).fill('参加交付会前核对负责人。')
    const mismatched = drawer.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' })
    const misplacedBrief = drawer.getByText(otherBrief.body, { exact: true })
    const briefRead = (url) => url.pathname === path
    await page.route(briefRead, (route) => route.fulfill({ json: otherBrief }))
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await button(page, '项目上下文').click()
      await mismatched.or(misplacedBrief).waitFor()
      assert.equal(await misplacedBrief.count(), 0, 'another project’s brief must stay hidden')
      assert.equal(await drawer.getByRole('textbox', { name: '简报' }).count(), 0)
      assert.equal(await button(drawer, '保存').count(), 0)
    } finally {
      await page.unroute(briefRead)
    }
    await button(drawer, '刷新').press('Enter')
    await drawer.getByRole('heading', { name: '简报' }).waitFor()
    assert.equal(await mismatched.count(), 0)
    assert.equal(
      await drawer.getByRole('textbox', { name: '简报' }).inputValue(),
      '参加交付会前核对负责人。',
    )
    const otherTab = await context.newPage()
    await otherTab.goto(address)
    await button(otherTab, '项目上下文').click()
    const otherDrawer = otherTab.getByRole('dialog', { name: '项目上下文' })
    await button(otherDrawer, '编辑').click()
    await otherDrawer.getByRole('textbox', { name: '简报' }).fill('另一端已改为周五交接。')
    await button(otherDrawer, '保存').click()
    await otherDrawer.getByText('已保存 · v1', { exact: true }).waitFor()
    await otherTab.close()
    await drawer.getByText('另一端已改为周五交接。', { exact: true }).waitFor()
    assert.equal(await button(drawer, '保存').isDisabled(), true)
    for (const name of ['规则', '已保存记忆']) {
      await drawer
        .getByRole('region', { name, exact: true })
        .getByText('暂无内容', { exact: true })
        .waitFor()
    }
    const addMemory = button(
      drawer.getByRole('region', { name: '已保存记忆', exact: true }),
      '添加记忆',
    )
    assert.equal(await addMemory.isDisabled(), true)
    const evidence = resolve('.runtime/project-background-evidence')
    await mkdir(evidence, { recursive: true })
    await drawer.screenshot({ path: resolve(evidence, 'desktop.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 390, height: 844 })
    await drawer.screenshot({ path: resolve(evidence, 'narrow.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 1366, height: 860 })
    await button(drawer, '按当前版本继续草稿').click()
    let sent
    await page.route('**' + path, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      sent = route.request().postDataJSON().requestId
      assert.equal((await route.fetch()).status(), 200)
      await route.abort()
    })
    await button(drawer, '保存').click()
    await button(drawer, '核对上次结果').waitFor()
    await page.reload()
    await openDrawer()
    await button(drawer, '核对上次结果').click()
    await drawer.getByText('已保存 · v2', { exact: true }).waitFor()
    assert.equal(await addMemory.isEnabled(), true)
    assert.equal((await f.json('GET', path + '/requests/' + sent)).version, 2)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden' })
    await page.goto(f.base + '/#projects?project=' + other.id)
    await openDrawer()
    await drawer
      .getByRole('region', { name: '简报', exact: true })
      .getByText(otherBrief.body, { exact: true })
      .waitFor()
    assert.equal(await drawer.getByText('参加交付会前核对负责人。').count(), 0)
  },
)
