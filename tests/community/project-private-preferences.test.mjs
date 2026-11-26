import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'the project preferences drawer opens only on request and edits the same private entry from two projects',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '示例运营团队')
    const member = await activateTeamEmployee(f.json, team, f.endpoint)
    f.closePeers(() => member.peer.stop())
    const employee = member.employee.id
    async function project(title) {
      return f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title, goal: '核对样本', employeeIds: [employee] },
      })
    }
    const first = await project('春季盘点'),
      second = await project('秋季盘点')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const privateRoot = '/api/memories/private/self'
    const privateReads = [],
      writes = []
    page.on('request', (req) => {
      const path = new URL(req.url()).pathname
      if (req.method() === 'GET' && path === privateRoot) privateReads.push(path)
      if (req.method() === 'POST' && path.startsWith('/api/memories/')) writes.push(path)
    })
    const button = (parent, name) => parent.getByRole('button', { name, exact: true })
    const dialog = (name) => page.getByRole('dialog', { name, exact: true })
    async function commitFrom(form, label, path) {
      const response = page.waitForResponse(
        (r) => r.url() === f.base + path && r.request().method() === 'POST',
      )
      await button(form, label).click()
      assert.equal((await response).status(), 200)
      await form.waitFor({ state: 'hidden' })
    }
    const context = dialog('项目上下文'),
      preferences = dialog('关于你')
    const manage = button(context, '管理个人偏好')
    async function openContext(id) {
      await page.goto(f.base + '/#projects?project=' + id, { waitUntil: 'domcontentloaded' })
      await button(page, '项目上下文').press('Enter')
      await manage.waitFor()
    }
    await openContext(first.id)
    assert.deepEqual(privateReads, [])
    await manage.press('Enter')
    await preferences.getByText('只有你的私人助手能使用这里的记忆。').waitFor()
    await button(preferences, '添加记忆').click()
    const add = dialog('添加记忆')
    await add.getByLabel('记忆标题', { exact: true }).fill('阅读简报的习惯')
    await add.getByLabel('记忆正文', { exact: true }).fill('默认先列下一步。')
    await commitFrom(add, '保存修改', privateRoot)
    await preferences.getByRole('article').getByText('默认先列下一步。').waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [size, width, height] of [
        ['desktop', 1366, 860],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await preferences.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-project-preferences-' + size + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    const saved = (await f.json('GET', privateRoot)).items[0]
    assert.deepEqual(saved.scope, { kind: 'private' })
    assert.equal(saved.version, 1)
    assert.deepEqual(saved.evidence, [[{ kind: 'owner' }]])
    await page.keyboard.press('Escape')
    await preferences.waitFor({ state: 'hidden' })
    assert.equal(await manage.evaluate((el) => el === el.ownerDocument.activeElement), true)
    assert.equal(await context.getByText(saved.body).count(), 0)
    const readsBefore = privateReads.length
    await openContext(second.id)
    assert.equal(privateReads.length, readsBefore)
    await manage.press('Enter')
    await preferences.getByText(saved.body).waitFor()
    await button(preferences, '纠正记忆').click()
    const edit = dialog('纠正记忆')
    await edit.getByLabel('记忆正文', { exact: true }).fill('先列日期与下一步。')
    const changePath = privateRoot + '/' + saved.id + '/changes'
    await commitFrom(edit, '保存修改', changePath)
    await preferences.getByRole('article').getByText('先列日期与下一步。').waitFor()
    const [corrected] = (await f.json('GET', privateRoot)).items
    assert.deepEqual(
      [corrected.id, corrected.version, corrected.body],
      [saved.id, 2, '先列日期与下一步。'],
    )
    for (const { id } of [first, second]) {
      assert.deepEqual(
        (await f.json('GET', '/api/memories/project/' + id + '?asEmployee=' + employee)).items,
        [],
      )
    }
    assert.equal((await f.api('GET', privateRoot + '?asEmployee=' + employee)).status, 404)
    assert.equal(
      (await f.api('GET', privateRoot + '/' + saved.id + '/versions/2?asEmployee=' + employee))
        .status,
      404,
    )
    await button(preferences, '撤回记忆').click()
    const withdraw = dialog('撤回记忆')
    await button(withdraw, '取消').click()
    await preferences.getByText(corrected.body).waitFor()
    await button(preferences, '撤回记忆').click()
    await commitFrom(withdraw, '撤回记忆', changePath)
    await preferences.getByText(corrected.body).waitFor({ state: 'hidden' })
    assert.deepEqual((await f.json('GET', privateRoot)).items, [])
    assert.deepEqual(writes, [
      privateRoot,
      privateRoot + '/' + saved.id + '/changes',
      privateRoot + '/' + saved.id + '/changes',
    ])
  },
)
