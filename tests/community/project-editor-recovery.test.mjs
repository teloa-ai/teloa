import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { canonicalJson, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'

async function projectsPage(t) {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await firefox.launch()
  f.closePeers(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(12000)
  assert.equal(
    (
      await page.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).status(),
    200,
  )
  const writes = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().startsWith(f.base + '/api/projects'))
      writes.push(request.postDataJSON())
  })
  const modal = page.getByRole('dialog')
  const create = () => page.getByRole('button', { name: '新建项目', exact: true }).first().click()
  const recovery = page.getByRole('button', { name: '找回原项目', exact: true })
  const check = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/projects/requests/') && r.request().method() === 'GET',
      ),
      recovery.click(),
    ])
    return response
  }
  return { f, page, modal, create, check, writes }
}

test(
  'project creation keeps separate tab drafts for the directory and each team, and recovers lost or absent writes using only the original receipt',
  { timeout: 100000 },
  async (t) => {
    const { f, page, modal, create, check, writes } = await projectsPage(t)
    const a = await recordTeam(f.json, '项目草稿甲'),
      b = await recordTeam(f.json, '项目草稿乙')
    const directory = f.base + '/#projects',
      aUrl = directory + '?team=' + a.id
    const goal = modal.getByLabel('项目描述', { exact: true })
    const name = modal.getByLabel('项目名称', { exact: true })
    const cancel = () => modal.getByRole('button', { name: '取消', exact: true }).click()
    await page.goto(aUrl)
    await create()
    await goal.fill('甲组第一行。附录。')
    assert.equal(await name.inputValue(), '甲组第一行。')
    await name.fill('甲组选定的项目名')
    await goal.fill('保留原稿的空格。  ')
    await modal.locator('input[type=date]').fill('2027-02-14')
    await modal
      .getByRole('checkbox', { name: /项目草稿甲/ })
      .first()
      .check()
    await cancel()
    await page.goto(directory + '?team=' + b.id)
    await create()
    assert.equal(await name.inputValue(), '')
    await goal.fill('乙组尚未提交')
    await cancel()
    await page.goto(directory)
    await create()
    assert.equal(await goal.inputValue(), '')
    await goal.fill('总目录草稿')
    await cancel()
    await page.goto(aUrl)
    await page.reload()
    await create()
    assert.equal(await name.inputValue(), '甲组选定的项目名')
    assert.equal(await goal.inputValue(), '保留原稿的空格。  ')
    assert.equal(await modal.locator('input[type=date]').inputValue(), '2027-02-14')
    assert.equal(
      await modal
        .getByRole('checkbox', { name: /项目草稿甲/ })
        .first()
        .isChecked(),
      true,
    )
    await goal.fill('甲组确认建立。  ')
    assert.equal(await name.inputValue(), '甲组选定的项目名')
    const lost = f.dropNextResponse('POST', '/api/projects')
    await modal.getByRole('button', { name: '新建项目', exact: true }).click()
    assert.equal(await lost, 200)
    await page.getByRole('button', { name: '找回原项目', exact: true }).waitFor()
    await page.reload()
    const response = await check()
    assert.equal(response.status(), 200)
    const receipt = await response.json()
    assert.equal(receipt.requestId, writes[0].requestId)
    assert.equal(
      receipt.digest,
      sha256(canonicalJson({ kind: 'create', fields: writes[0].fields })),
    )
    await page.getByRole('heading', { name: '甲组选定的项目名', exact: true }).waitFor()
    assert.equal((await f.json('GET', '/api/projects')).total, 1)
    const path = '/api/projects/requests/' + receipt.requestId
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + a.employees[0].id)).status, 403)
    assert.equal((await f.api('GET', '/api/projects/requests/not-a-uuid')).status, 404)
    assert.equal(writes.length, 1)
    await page.goto(aUrl)
    await create()
    assert.equal(await name.inputValue(), '')
    await cancel()
    await page.goto(directory + '?team=' + b.id)
    await create()
    assert.equal(await goal.inputValue(), '乙组尚未提交')
    const intercept = (route) =>
      route.request().method() === 'POST' ? route.abort() : route.continue()
    await page.route('**/api/projects', intercept)
    await modal.getByRole('button', { name: '新建项目', exact: true }).click()
    await page.getByRole('button', { name: '找回原项目', exact: true }).waitFor()
    await page.unroute('**/api/projects', intercept)
    await page.reload()
    assert.equal((await check()).status(), 404)
    await page.getByRole('button', { name: '已核对，清除恢复记录', exact: true }).click()
    await create()
    assert.equal(await goal.inputValue(), '乙组尚未提交')
    assert.equal(writes.length, 2)
    assert.equal((await f.json('GET', '/api/projects')).total, 1)
    await cancel()
    await page.goto(directory)
    await create()
    assert.equal(await goal.inputValue(), '总目录草稿')
  },
)

test(
  'a refreshed project edit retains its original base, requires a choice for each overlapping field and never replays a successful edit after a lost receipt',
  { timeout: 100000 },
  async (t) => {
    const { f, page, modal, check, writes } = await projectsPage(t)
    const fields = {
      title: '草稿审阅',
      goal: '共同初稿',
      scope: '',
      acceptance: '',
      dueDate: null,
      leaderId: null,
      employeeIds: [],
    }
    const project = await f.json('POST', '/api/projects', { requestId: randomUUID(), fields })
    const path = '/api/projects/' + project.id
    const edit = () => page.getByRole('button', { name: '编辑项目', exact: true }).click()
    const save = () => modal.getByRole('button', { name: '保存项目', exact: true }).click()
    const reason = modal.getByLabel('项目目标', { exact: true })
    const name = modal.getByLabel('项目名称', { exact: true })
    const exclusions = modal.getByRole('textbox', { name: '不做什么', exact: true })
    async function showExclusions() {
      if (!(await exclusions.isVisible()))
        await modal.locator('summary').filter({ hasText: '不做什么' }).click()
    }
    await page.goto(f.base + '/#projects?project=' + project.id)
    await edit()
    await reason.fill('我留下的目标')
    await name.fill('本人起的名字')
    await showExclusions()
    await exclusions.fill('不改历史成果')
    await modal.getByRole('button', { name: '取消', exact: true }).click()
    await f.json('POST', path + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: {
        kind: 'settings',
        fields: {
          ...fields,
          title: '另一个标题',
          goal: '对方的目标',
          scope: '增加一段范围',
          outOfScope: '不调整历史截止日期',
        },
      },
    })
    const unrelated = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { ...fields, title: '无关项目' },
    })
    const unrelatedPath = '/api/projects/' + unrelated.id
    await f.json('POST', unrelatedPath + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'settings', fields: { ...fields, title: '无关项目的最新名字' } },
    })
    const wrong = await f.json('GET', unrelatedPath)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '另一个标题', exact: true }).waitFor()
    await edit()
    await reason.waitFor()
    await page.route(f.base + path, (route) => route.fulfill({ json: wrong }))
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    const rebase = modal.getByRole('button', { name: '以最新版本继续编辑' })
    const mismatch = modal.getByRole('alert').filter({ hasText: '收到的记录与当前选择不一致' })
    const wrongTitle = modal.getByText(/无关项目的最新名字/)
    await mismatch.or(wrongTitle).first().waitFor()
    assert.equal(await wrongTitle.count(), 0)
    assert.equal(await rebase.count(), 0)
    assert.equal(
      await modal.getByRole('button', { name: '保存项目', exact: true }).isDisabled(),
      true,
    )
    assert.equal(await reason.inputValue(), '我留下的目标')
    assert.equal(await name.inputValue(), '本人起的名字')
    assert.deepEqual(writes, [])
    await page.unroute(f.base + path)
    await modal.getByRole('button', { name: '重试', exact: true }).press('Enter')
    await rebase.waitFor()
    assert.equal(await rebase.isDisabled(), true)
    assert.equal(await reason.inputValue(), '我留下的目标')
    const goalConflict = modal.getByRole('group', { name: '项目目标', exact: true })
    const nameConflict = modal.getByRole('group', { name: '项目名称', exact: true })
    await nameConflict.getByRole('radio', { name: /采用最新内容.*另一个标题/ }).check()
    assert.equal(await rebase.isDisabled(), true)
    await goalConflict.getByRole('radio', { name: /保留我的草稿.*我留下的目标/ }).check()
    assert.equal(await rebase.isDisabled(), true)
    await modal
      .getByRole('group', { name: '不做什么', exact: true })
      .getByRole('radio', { name: /保留我的草稿.*不改历史成果/ })
      .check()
    await rebase.click()
    assert.equal(await name.inputValue(), '另一个标题')
    await page.reload()
    await edit()
    assert.equal(await reason.inputValue(), '我留下的目标')
    assert.equal(await name.inputValue(), '另一个标题')
    await showExclusions()
    assert.equal(await exclusions.inputValue(), '不改历史成果')
    const lost = f.dropNextResponse('POST', path + '/changes')
    await save()
    assert.equal(await lost, 200)
    await page.getByRole('button', { name: '找回原项目', exact: true }).waitFor()
    const latest = await f.json('GET', path)
    assert.deepEqual(
      [latest.revision, latest.scope, latest.outOfScope, latest.goal],
      [2, '增加一段范围', '不改历史成果', '我留下的目标'],
    )
    await f.json('POST', path + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 2,
      change: {
        kind: 'settings',
        fields: { ...fields, title: '随后确认的新标题', goal: latest.goal, scope: latest.scope },
      },
    })
    await page.reload()
    const response = await check()
    assert.deepEqual([response.status(), (await response.json()).revision], [200, 2])
    await page.getByRole('button', { name: '找回原项目', exact: true }).waitFor({ state: 'hidden' })
    await page.getByRole('heading', { name: '随后确认的新标题', exact: true }).waitFor()
    await page.getByText('不改历史成果', { exact: true }).waitFor()
    const saved = await f.json('GET', path)
    assert.equal(saved.revision, 3)
    assert.equal(saved.outOfScope, '不改历史成果')
    assert.equal(writes.length, 1)
    await f.json('POST', path + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 3,
      change: {
        kind: 'settings',
        fields: {
          ...fields,
          title: saved.title,
          goal: saved.goal,
          scope: saved.scope,
          outOfScope: '',
        },
      },
    })
    assert.equal((await f.json('GET', path)).outOfScope, '')
  },
)
