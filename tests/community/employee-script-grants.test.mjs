import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { sampleProgramArchive, sampleProgramManifest } from './skill-program-sample.mjs'
import { adoptSkillProgram } from './skill-program-team.mjs'

test(
  'the employee grant form matches each script dependency to the same application, operation and calling account',
  { timeout: 120000 },
  async (t) => {
    const application = 'test-fixtures/stockroom-reader'
    const manifest = {
      ...sampleProgramManifest,
      scripts: [
        sampleProgramManifest.scripts[0],
        {
          ...sampleProgramManifest.scripts[1],
          applications: [
            { application, operation: 'read' },
            { application, operation: 'adjust' },
            { application, operation: 'archive' },
            { application: 'another/stockroom-reader', operation: 'read' },
          ],
        },
      ],
    }
    const archive = sampleProgramArchive({ manifest })
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const installation = await adoptSkillProgram(f, '盘点组', sha256(archive), [
      {
        key: 'stockroom-reader',
        title: '库存应用',
        definition: {
          transport: 'http',
          authentication: 'none',
          tools: [
            { key: 'read', title: '读库存', action: 'read' },
            { key: 'adjust', title: '调整库存', action: 'write' },
          ],
        },
      },
    ])
    const root = '/api/teams/' + installation.team
    const app = (await f.json('GET', root)).resources.find(
      (r) => r.resource.key === 'stockroom-reader',
    ).id
    const [first, second] = installation.employees
    const grantsPath = (employee) => root + '/employees/' + employee.id + '/grants'
    const account = await f.json('POST', '/api/accounts', {
      kind: 'account',
      teamId: installation.team,
      name: '盘点读数账号',
      settings: { principal: 'clerk', secret: { mode: 'none' } },
    })
    const saved = await f.json('POST', grantsPath(first), {
      applicationId: app,
      tool: 'read',
      accountId: account.id,
    })
    const browser = await launchLoopbackFirefox()
    f.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    const login = await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.equal(login.status(), 200)
    assert.equal(
      (
        await page.request.put(f.base + installation.artifact, {
          headers: { 'content-type': 'application/octet-stream' },
          data: archive,
        })
      ).status(),
      200,
    )
    const writes = []
    page.on('request', (r) => {
      if (['POST', 'PUT', 'DELETE'].includes(r.method()) && r.url().includes('/grants'))
        writes.push(r.url())
    })
    const open = async (employee) => {
      await page.goto(
        f.base +
          '/#employees?' +
          new URLSearchParams({
            team: installation.team,
            employee: employee.id,
            skillProgram: installation.resource,
          }),
        { waitUntil: 'domcontentloaded' },
      )
      await page
        .getByRole('heading', { name: employee.name + ' · 工具授权', exact: true })
        .waitFor()
      const toggle = page.getByText('查看脚本所需的应用授权', { exact: true })
      await toggle.waitFor()
      await toggle.press('Enter')
    }
    const required = page.getByRole('region', { name: application, exact: true })
    const read = required.getByText(application + ' · read', { exact: true }).locator('..')
    const adjust = required.getByText(application + ' · adjust', { exact: true }).locator('..')
    const recorded = '已为账号「盘点读数账号」登记授权'
    const missing = '这名员工尚无此操作的授权记录。'
    await open(first)
    await read.getByText(recorded, { exact: true }).waitFor()
    assert.match(await read.innerText(), /stock/)
    await read.getByText('应用声明为读取', { exact: true }).waitFor()
    const accountSelection = read.locator('details')
    const accountPath = installation.path + '/employees/' + first.id + '/application-accounts'
    const target = {
      versionId: installation.initial.versionId,
      digest: sha256(archive),
      script: 'stock',
      application,
      operation: 'read',
    }
    const viewPath = accountPath + '?' + new URLSearchParams(target)
    const getAccounts = () => f.json('GET', viewPath)
    assert.equal((await f.api('GET', viewPath, undefined, '')).status, 401)
    assert.equal((await f.api('GET', viewPath + '&asEmployee=' + first.id)).status, 403)
    assert.equal((await f.api('GET', viewPath.replace('script=stock', 'script=total'))).status, 404)
    assert.equal(
      (await f.json('GET', viewPath.replace('operation=read', 'operation=adjust'))).state,
      'unavailable',
    )
    assert.equal((await f.api('GET', viewPath.replace(target.versionId, randomUUID()))).status, 409)
    assert.deepEqual(await getAccounts(), {
      state: 'automatic',
      revision: 0,
      grantId: saved.id,
      options: [{ grantId: saved.id, accountId: account.id, name: '盘点读数账号' }],
    })
    await accountSelection.locator('summary').press('Enter')
    await accountSelection.getByRole('status').getByText('自动使用「盘点读数账号」。').waitFor()
    await accountSelection.locator('summary').press('Enter')
    const backupAccount = await f.json('POST', '/api/accounts', {
      kind: 'account',
      teamId: installation.team,
      name: '盘点备选账号',
      settings: { principal: 'backup', secret: { mode: 'none' } },
    })
    const backup = await f.json('POST', grantsPath(first), {
      applicationId: app,
      tool: 'read',
      accountId: backupAccount.id,
    })
    assert.equal((await getAccounts()).state, 'choose')
    assert.equal(
      (await f.api('PUT', accountPath, { ...target, previousRevision: 0, grantId: randomUUID() }))
        .status,
      403,
    )
    await accountSelection.locator('summary').press('Enter')
    await accountSelection.getByText('有多个可用账号，请指定一个。').waitFor()
    await accountSelection.getByRole('combobox').selectOption(saved.id)
    await accountSelection.getByRole('button', { name: '保存' }).press('Enter')
    await accountSelection.getByText('已指定「盘点读数账号」。').waitFor()
    assert.equal((await getAccounts()).revision, 1)
    assert.equal(
      (await f.api('PUT', accountPath, { ...target, previousRevision: 0, grantId: backup.id }))
        .status,
      409,
    )
    await adjust.getByText('应用声明为写入', { exact: true }).waitFor()
    const unlisted = required.getByText(application + ' · archive', { exact: true }).locator('..')
    await unlisted.getByText('这版应用定义未列出此操作', { exact: true }).waitFor()
    await unlisted.getByText(missing, { exact: true }).waitFor()
    await adjust.getByText(missing, { exact: true }).waitFor()
    const otherSource = page.getByRole('region', { name: 'another/stockroom-reader', exact: true })
    await otherSource.getByText('本团队尚未采用此应用', { exact: true }).waitFor()
    assert.equal(await otherSource.getByRole('button').count(), 0)
    await required.getByRole('button', { name: '在授权表单中选择「库存应用」' }).press('Enter')
    const selector = page.getByRole('combobox', { name: '应用', exact: true })
    assert.equal(await selector.inputValue(), app)
    assert.ok(await selector.evaluate((e) => e === e.ownerDocument.activeElement))
    assert.equal(await page.getByRole('combobox', { name: '工具', exact: true }).inputValue(), '')
    assert.ok(await page.getByRole('button', { name: '授予工具权限' }).isDisabled())
    const held = f.holdSuccessfulResponses('GET', grantsPath(second))
    try {
      await open(second)
      assert.equal(await held.received, 200)
      assert.equal(await required.getByText(recorded, { exact: true }).count(), 0)
      assert.equal(await required.getByText(missing, { exact: true }).count(), 0)
    } finally {
      held.release()
    }
    await read.getByText(missing, { exact: true }).waitFor()
    assert.equal((await f.json('GET', grantsPath(second))).grants.length, 0)
    assert.deepEqual(await f.json('GET', viewPath.replace(first.id, second.id)), {
      state: 'unavailable',
      revision: 0,
      grantId: null,
      options: [],
    })
    await f.json('DELETE', grantsPath(first) + '/' + saved.id)
    await open(first)
    await read.getByText('已为账号「盘点备选账号」登记授权', { exact: true }).waitFor()
    assert.equal(await required.getByText(recorded, { exact: true }).count(), 0)
    const stale = await getAccounts()
    assert.equal(stale.state, 'stale')
    assert.deepEqual(
      stale.options.map((option) => option.grantId),
      [backup.id],
    )
    await accountSelection.locator('summary').press('Enter')
    await accountSelection.getByText('指定的账号授权已失效，请重新选择。').waitFor()
    await accountSelection.getByRole('combobox').selectOption(backup.id)
    await accountSelection.getByRole('button', { name: '保存' }).press('Enter')
    await accountSelection.getByText('已指定「盘点备选账号」。').waitFor()
    assert.equal((await getAccounts()).grantId, backup.id)
    assert.equal((await getAccounts()).revision, 2)
    assert.deepEqual(writes, [])
    assert.equal((await f.json('GET', installation.path)).permission, null)
  },
)

test(
  'employee script grants bind the adopted edition, exact script and person; a lost receipt and later withdrawal can be read without granting again',
  { timeout: 100000 },
  async (t) => {
    const archive = sampleProgramArchive({
        manifest: {
          ...sampleProgramManifest,
          scripts: [
            ...sampleProgramManifest.scripts,
            { id: 'unassigned', entry: 'scripts/total.mjs', applications: [] },
          ],
        },
      }),
      digest = sha256(archive)
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await adoptSkillProgram(f, '盘点甲组', digest),
      b = await adoptSkillProgram(f, '盘点乙组', digest)
    const browser = await launchLoopbackFirefox()
    f.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } })
    page.setDefaultTimeout(12000)
    const login = await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.equal(login.status(), 200)
    const upload = await page.request.put(f.base + a.artifact, {
      headers: { 'content-type': 'application/octet-stream' },
      data: archive,
    })
    assert.equal(upload.status(), 200)
    const person = a.employees[0].id,
      other = a.employees[1].id
    const path = a.path + '/employees/' + person + '/grants'
    const fields = { versionId: a.initial.versionId, digest, previousRevision: 0, granted: true }
    const grant = { ...fields, requestId: randomUUID(), script: 'total', installationRevision: 0 }
    assert.equal((await f.api('POST', path, grant)).status, 409)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + person)).status, 403)
    assert.equal((await f.api('GET', path.replace(person, b.employees[0].id))).status, 404)
    await f.json('POST', a.path + '/permissions', { ...fields, requestId: randomUUID() })
    assert.equal(
      (await f.api('POST', path, { ...grant, script: 'missing', installationRevision: 1 })).status,
      409,
    )
    assert.equal((await f.api('POST', path, grant)).status, 409)
    await openWorkbenchPage(
      page,
      f.base + '/#employees?' + new URLSearchParams({ team: a.team, employee: person }),
      'signed-in',
    )
    const area = page.getByRole('region', { name: '员工可运行的脚本' })
    await area.getByLabel('选择技能程序').selectOption(a.resource)
    const box = area.getByRole('checkbox', { name: 'total', exact: true })
    await box.waitFor()
    assert.equal(await box.isChecked(), false)
    const lost = f.dropNextResponse('POST', path)
    await box.click()
    assert.equal(await lost, 200)
    await area.getByRole('button', { name: '核对原程序许可请求' }).waitFor()
    const loadingScripts = f.holdSuccessfulResponses('GET', a.artifact + '/manifest')
    t.after(loadingScripts.release)
    await page.reload({ waitUntil: 'domcontentloaded' })
    const calls = []
    page.on('request', (r) => {
      if (r.url().startsWith(f.base + path)) calls.push(r.method())
    })
    const recover = area.getByRole('button', { name: '核对原程序许可请求' })
    assert.equal(await loadingScripts.received, 200)
    await pressMouseOn(page, recover)
    loadingScripts.release()
    await area.getByRole('checkbox', { name: 'unassigned', exact: true }).waitFor()
    const [checked] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().startsWith(f.base + path + '/') && r.request().method() === 'GET',
      ),
      page.mouse.up(),
    ])
    assert.equal(checked.status(), 200)
    await recover.waitFor({ state: 'hidden' })
    await area.getByRole('checkbox', { name: 'total', exact: true, checked: true }).waitFor()
    assert.equal(calls.includes('POST'), false)
    const saved = (await f.json('GET', path)).grants[0]
    assert.equal(checked.url(), f.base + path + '/' + saved.requestId)
    assert.deepEqual(
      [saved.script, saved.revision, saved.granted, saved.installationRevision],
      ['total', 1, true, 1],
    )
    assert.deepEqual((await f.json('GET', path.replace(person, other))).grants, [])
    for (const colleague of b.employees) {
      assert.deepEqual(
        (await f.json('GET', b.path + '/employees/' + colleague.id + '/grants')).grants,
        [],
      )
    }
    assert.equal(
      await area.getByRole('checkbox', { name: 'stock', exact: true }).isChecked(),
      false,
    )
    const conflict = await f.api('POST', path, {
      ...grant,
      requestId: saved.requestId,
      script: 'stock',
      installationRevision: 1,
    })
    assert.equal(conflict.status, 409)
    const requests = await Promise.all(
      [0, 1].map(() =>
        f.api('POST', path, {
          ...grant,
          requestId: randomUUID(),
          installationRevision: 1,
          script: 'stock',
        }),
      ),
    )
    assert.deepEqual(requests.map((r) => r.status).sort(), [200, 409])
    const colleaguePath = path.replace(person, other)
    const firstGrant = await f.json('POST', colleaguePath, {
      ...grant,
      requestId: randomUUID(),
      installationRevision: 1,
    })
    await f.json('POST', a.path + '/permissions', {
      ...fields,
      granted: false,
      previousRevision: 1,
      requestId: randomUUID(),
    })
    const revokedManifest = f.holdSuccessfulResponses('GET', a.artifact + '/manifest')
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      assert.equal(await revokedManifest.received, 200)
      await area.getByText('已撤销此版本的程序运行许可。').waitFor()
      const position = await pressMouseOn(page, box)
      const original = await box.elementHandle()
      const offsetInSection = (input) =>
        input.getBoundingClientRect().top - input.closest('section').getBoundingClientRect().top
      const originalOffset = await original.evaluate(offsetInSection)
      const point = { x: position.x + position.width / 2, y: position.y + position.height / 2 }
      revokedManifest.release()
      await area.getByRole('checkbox', { name: 'unassigned', exact: true }).waitFor()
      assert.ok(await original.evaluate((input) => input.isConnected))
      assert.ok(
        Math.abs((await original.evaluate(offsetInSection)) - originalOffset) < 1,
        'loading the manifest keeps the pressed grant in its position in the list',
      )
      // A separate part of the page can change the scroll position without moving the mouse.
      await area.evaluate((section) => {
        for (let parent = section; parent; parent = parent.parentElement) {
          if (parent.scrollTop >= 64) {
            parent.scrollTop -= 64
            return
          }
        }
        throw Error('expected a scrolled employee profile')
      })
      assert.equal(
        await original.evaluate(
          (input, at) =>
            input.closest('label').contains(input.ownerDocument.elementFromPoint(at.x, at.y)),
          point,
        ),
        false,
      )
      const [revoked] = await Promise.all([
        page.waitForResponse((r) => r.url() === f.base + path && r.request().method() === 'POST'),
        page.mouse.up(),
      ])
      assert.equal(revoked.status(), 200)
      const command = revoked.request().postDataJSON()
      assert.deepEqual([command.script, command.granted], ['total', false])
    } finally {
      revokedManifest.release()
    }
    await area
      .getByRole('checkbox', { name: 'total', exact: true, checked: false })
      .and(page.locator(':disabled'))
      .waitFor()
    const stock = area.getByRole('checkbox', { name: 'stock', exact: true })
    await pressMouseOn(page, stock)
    await area.getByRole('heading', { name: '员工可运行的脚本' }).hover()
    await page.mouse.up()
    assert.ok(await stock.isChecked())
    assert.ok((await f.json('GET', path)).grants.find((g) => g.script === 'stock').granted)
    const [keyboard] = await Promise.all([
      page.waitForResponse((r) => r.url() === f.base + path && r.request().method() === 'POST'),
      stock.press('Space'),
    ])
    assert.equal(keyboard.status(), 200)
    const keyboardChange = keyboard.request().postDataJSON()
    assert.deepEqual([keyboardChange.script, keyboardChange.granted], ['stock', false])
    const review = await f.json('GET', path + '/' + saved.requestId)
    assert.deepEqual(review.receipt, saved)
    assert.equal(review.current.revision, 2)
    assert.equal(review.current.granted, false)
    assert.equal(
      (await f.api('GET', path.replace(person, other) + '/' + saved.requestId)).status,
      404,
    )
    assert.equal(
      (await f.api('POST', path, { ...grant, requestId: saved.requestId, installationRevision: 1 }))
        .status,
      200,
    )
    assert.equal((await f.json('GET', path)).grants.find((g) => g.script === 'total').revision, 2)
    await f.json('POST', a.path + '/permissions', {
      ...fields,
      previousRevision: 2,
      requestId: randomUUID(),
    })
    await page.goto(
      f.base + '/#employees?' + new URLSearchParams({ team: a.team, employee: other }),
    )
    await area.getByLabel('选择技能程序').selectOption(a.resource)
    const renew = area.getByRole('checkbox', { name: 'total', exact: true, checked: false })
    await renew.waitFor({ timeout: 6000 })
    assert.deepEqual((await f.json('GET', colleaguePath)).grants, [firstGrant.receipt])
    const [renewed] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === f.base + colleaguePath && r.request().method() === 'POST',
      ),
      renew.press('Space'),
    ])
    assert.equal(renewed.status(), 200)
    const latest = (await renewed.json()).receipt
    assert.deepEqual([latest.granted, latest.revision, latest.installationRevision], [true, 2, 3])
    const renewal = renewed.request().postDataJSON()
    assert.deepEqual((await f.json('POST', colleaguePath, renewal)).receipt, latest)
    assert.equal(
      (await f.api('POST', colleaguePath, { ...renewal, requestId: randomUUID() })).status,
      409,
    )
    await area.getByRole('checkbox', { name: 'total', exact: true, checked: true }).waitFor()
    assert.deepEqual(await f.json('GET', colleaguePath + '/' + firstGrant.receipt.requestId), {
      ...firstGrant,
      current: latest,
    })
    const stored = (
      await f.ctx.database.pool.query(
        'SELECT id FROM team_resource_artifacts WHERE resource_id=$1',
        [a.resource],
      )
    ).rows[0]
    await rm(join(f.dir, 'sealed', stored.id, 'content'))
    assert.equal((await f.json('GET', a.path)).file.state, 'damaged')
    assert.deepEqual(await f.json('GET', path + '/' + saved.requestId), review)
  },
)
