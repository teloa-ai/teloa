import { importTeamPackage } from './team-directory-actions.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

function edition(version) {
  const source = 'desk-fixtures',
    common = { version, source, description: '合成设备清点。', dependencies: [] }
  const resources = [
    {
      ...common,
      kind: 'employee-template',
      key: 'clerk',
      title: '盘点员',
      definition: {
        duties: '按版本 ' + version + ' 核对登记。',
        scope: '本团队的设备',
        needsModel: true,
      },
    },
    {
      ...common,
      kind: 'application',
      key: 'register',
      title: '设备登记册',
      definition: {
        transport: 'http',
        authentication: 'none',
        tools: [{ key: 'read', title: '读取登记', action: 'read' }],
      },
    },
  ]
  return {
    kind: 'file',
    document: JSON.stringify({
      format: 'teloa.team/v1',
      source,
      key: 'device-desk',
      version,
      title: '设备清点',
      description: '合成团队包',
      resources,
    }),
  }
}

test(
  'a lost team preparation receipt recovers the first team and a new edition creates one independent team with no changes to ongoing work',
  { timeout: 110000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    let browser, peer
    f.closePeers(async () => {
      await browser?.close()
      await peer?.stop()
    })
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const root = '/api/team-preparations',
      market = f.base + '/#market',
      requestPath = (id) => root + '/requests/' + id
    const writes = []
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === root && r.method() === 'POST') writes.push(r.postDataJSON())
    })
    const original = edition('1.0.0'),
      candidate = edition('2.0.0')
    const firstName = '设备清点一组',
      secondName = '设备清点二组'
    async function choose(file, name) {
      await page.goto(market)
      await importTeamPackage(page, {
        name: 'team.json',
        mimeType: 'application/json',
        buffer: Buffer.from(file.document),
      })
      await page.getByRole('tab', { name: '准备团队' }).click()
      await page.getByLabel('团队名称').fill(name)
    }
    const submit = page.getByRole('button', { name: '确认创建团队', exact: true })
    const retry = page.getByRole('button', { name: '核对并继续原请求', exact: true })
    const another = page.getByRole('checkbox', { name: '保留已有团队，另建团队' })
    const recovery = page.getByRole('region', { name: '待核对的团队准备' })
    const seen = await f.api('GET', requestPath(randomUUID()))
    assert.equal(seen.status, 404)
    assert.equal((await f.api('GET', requestPath('invalid'))).status, 400)
    await choose(original, firstName)
    let committed
    await page.route(
      '**/api/team-preparations',
      async (route) => {
        const response = await route.fetch()
        assert.ok(response.ok())
        committed = await response.json()
        await route.abort('failed')
      },
      { times: 1 },
    )
    await submit.click()
    await page.getByRole('alert').first().waitFor()
    assert.equal(writes.length, 1)
    const request = writes[0].requestId
    assert.equal((await f.api('GET', requestPath(request), undefined, '')).status, 401)
    assert.equal(
      (await f.api('GET', requestPath(request) + '?asEmployee=' + randomUUID())).status,
      403,
    )
    assert.equal((await f.json('GET', requestPath(request))).teamId, committed.teamId)
    await page.evaluate(() => {
      const key = Object.keys(sessionStorage).find(
        (key) => key.startsWith('teloa:pending:') && key.endsWith(':preparation'),
      )
      const [entry] = JSON.parse(sessionStorage.getItem(key))
      sessionStorage.setItem(
        key,
        JSON.stringify({
          id: entry.id,
          key: JSON.stringify([...JSON.parse(entry.key), entry.createAnother]),
        }),
      )
    })
    await page.reload()
    await recovery.getByRole('button', { name: '核对上次提交 · ' + firstName }).waitFor()
    await page.route(
      f.base + requestPath(request),
      (route) =>
        route.fulfill({
          json: { ...committed, digest: '0'.repeat(64) },
        }),
      { times: 1 },
    )
    await recovery.getByRole('button', { name: '核对上次提交 · ' + firstName }).click()
    await recovery.getByText('尚未确认团队准备结果，请先核对上次提交。').waitFor()
    assert.equal(await recovery.getByRole('link').count(), 0)
    assert.equal(writes.length, 1)
    await choose(original, firstName)
    assert.equal(await another.isChecked(), false)
    await retry.click()
    await page.getByRole('heading', { name: firstName, exact: true }).waitFor()
    assert.equal(writes.length, 1)
    const originalTeam = committed.team,
      oldRoot = '/api/teams/' + originalTeam.id
    peer = (await activateTeamEmployee(f.json, originalTeam, f.endpoint)).peer
    const person = originalTeam.employees[0],
      app = originalTeam.resources.find((r) => r.resource.kind === 'application')
    const account = (await f.json('GET', oldRoot + '/accounts')).accounts.find(
      (a) => a.kind === 'account',
    )
    const grants = oldRoot + '/employees/' + person.id + '/grants'
    const grant = await f.json('POST', grants, {
      applicationId: app.id,
      accountId: account.id,
      tool: 'read',
    })
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '设备移交', goal: '核对数量', employeeIds: [person.id] },
    })
    const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: person.id,
      title: '在办清点',
      goal: '读取原登记册',
      criteria: '有清点数量',
    })
    const before = await f.json('GET', oldRoot),
      taskPath = oldRoot + '/assignments/' + task.taskId
    const originalWork = await f.json('GET', taskPath)
    assert.equal(
      (
        await f.api('POST', root, {
          source: candidate,
          target: { mode: 'update-team', teamId: before.id },
          requestId: randomUUID(),
          digest: committed.digest,
        })
      ).status,
      400,
    )
    await page.getByRole('button', { name: '返回市场', exact: true }).click()
    await choose(candidate, secondName)
    const versions = page.getByRole('region', { name: '核对团队包版本' })
    await versions.getByRole('link', { name: firstName + ' · 1.0.0' }).waitFor()
    assert.equal(await versions.getByRole('link').getAttribute('target'), '_blank')
    await versions.getByText('设备清点 · 2.0.0', { exact: true }).waitFor()
    assert.equal(await submit.isDisabled(), true)
    assert.equal(
      await page.getByRole('button', { name: /确认员工模板变更|原地更新|自动更新/ }).count(),
      0,
    )
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [size, width, height] of [
        ['desktop', 1280, 880],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await versions.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-team-package-versions-' + size + '.png',
          ),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1280, height: 880 })
    }
    await another.check()
    await page.route('**/api/team-preparations', (r) => r.abort('failed'), { times: 1 })
    await submit.click()
    await page.getByRole('alert').first().waitFor()
    await page.reload()
    await recovery.getByRole('button', { name: '核对上次提交 · ' + secondName }).click()
    await recovery.getByText(/平台尚未查到这次提交/).waitFor()
    assert.equal(
      (await f.json('GET', '/api/teams')).teams.some((team) => team.name === secondName),
      false,
    )
    await choose(candidate, secondName)
    await retry.click()
    await page.getByRole('heading', { name: secondName, exact: true }).waitFor()
    assert.equal(writes.length, 3)
    assert.deepEqual(writes[2], writes[1])
    assert.equal(writes[2].createAnother, true)
    const added = await f.json('GET', requestPath(writes[2].requestId))
    assert.equal(added.version, '2.0.0')
    assert.notEqual(added.teamId, before.id)
    assert.notEqual(added.team.environmentId, before.environmentId)
    assert.notEqual(added.team.employees[0].id, person.id)
    assert.deepEqual(await f.json('GET', oldRoot), before)
    assert.deepEqual(await f.json('GET', taskPath), originalWork)
    assert.ok((await f.json('GET', grants)).grants.some((g) => g.id === grant.id && !g.revokedAt))
    const newRoot = '/api/teams/' + added.teamId
    assert.deepEqual((await f.json('GET', newRoot + '/accounts')).accounts, [])
    assert.deepEqual(
      (await f.json('GET', newRoot + '/employees/' + added.team.employees[0].id + '/grants'))
        .grants,
      [],
    )
    assert.equal((await f.api('GET', newRoot + '/assignments/' + task.taskId)).status, 404)
    assert.equal(
      (await f.json('GET', '/api/teams')).teams.filter((row) =>
        [firstName, secondName].includes(row.name),
      ).length,
      2,
    )
    const other = {
      ...original,
      document: JSON.stringify({ ...JSON.parse(original.document), key: 'spare-desk' }),
    }
    await page.getByRole('button', { name: '返回市场', exact: true }).click()
    await choose(other, '补充盘点')
    const concurrent = { source: other, target: { mode: 'new-team', name: '另一标签页的团队' } }
    const otherPreview = await f.json('POST', root + '/preview', concurrent)
    await f.json('POST', root, {
      ...concurrent,
      requestId: randomUUID(),
      digest: otherPreview.digest,
    })
    await submit.click()
    await page.getByRole('alert').filter({ hasText: '已有人用这个包建了团队' }).waitFor()
    assert.equal(await submit.isDisabled(), true)
    await another.check()
    const stored = Promise.withResolvers(),
      release = Promise.withResolvers()
    await page.route(
      '**/api/team-preparations',
      async (route) => {
        const response = await route.fetch()
        assert.ok(response.ok())
        stored.resolve()
        await release.promise
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    await submit.click()
    await stored.promise
    const replied = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === root &&
        response.request().method() === 'POST' &&
        response.ok(),
    )
    try {
      await page.goto(f.base + '/#employees?team=' + before.id)
      await page.locator('[data-roster-id="' + person.id + '"]').waitFor()
    } finally {
      release.resolve()
    }
    await (await replied).finished()
    await page.goto(market)
    const count = writes.length
    await recovery.getByRole('button', { name: '核对上次提交 · 补充盘点' }).click()
    const link = recovery.getByRole('link', { name: '补充盘点', exact: true })
    await link.waitFor()
    const recovered = await f.json('GET', requestPath(writes.at(-1).requestId))
    assert.equal(await link.getAttribute('href'), '#employees?team=' + recovered.teamId)
    assert.equal(writes.length, count)
  },
)

test('the retained employee comparison presents each choice locally and clears it when the preview changes', async (t) => {
  const assets = await buildBrowserFixture(
    'tests/community/team-editions/employee-fixture.tsx',
    'EmployeeReviewFixture',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
  const requests = []
  await page.route('**/*', (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  await page.setContent(
    '<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>',
  )
  await page.addStyleTag({ content: assets.css })
  await page.addScriptTag({ content: assets.code })
  const panel = page.getByRole('region', { name: '核对员工模板变更' })
  await panel.getByText('按本地清单点验', { exact: true }).waitFor()
  const select = panel.getByRole('combobox', { name: '处理 档案员 的冲突字段' })
  const confirm = panel.getByRole('button', { name: '确认员工模板变更' }),
    cancel = panel.getByRole('button', { name: '取消' })
  assert.equal(await confirm.isDisabled(), true)
  await select.selectOption('keep-local')
  await confirm.click()
  assert.deepEqual(await page.evaluate(() => globalThis.employeeReviewFixture.calls), [
    { keeper: 'keep-local' },
  ])
  await page.evaluate(() => globalThis.employeeReviewFixture.show('second'))
  await page.waitForFunction(() => globalThis.document.querySelector('select')?.value === '')
  await select.selectOption('use-template')
  await confirm.click()
  await cancel.click()
  assert.deepEqual(await page.evaluate(() => globalThis.employeeReviewFixture.calls), [
    { keeper: 'keep-local' },
    { keeper: 'use-template' },
    'cancel',
  ])
  await page.setViewportSize({ width: 390, height: 844 })
  const range = await panel
    .locator('li')
    .first()
    .evaluate((row) => {
      const comparison = row.querySelector('dl').getBoundingClientRect()
      return {
        width: row.clientWidth,
        content: row.scrollWidth,
        comparison: comparison.width,
        choice: row.querySelector('label').getBoundingClientRect().top,
        bottom: comparison.bottom,
      }
    })
  assert.ok(
    range.content <= range.width + 1 &&
      range.comparison >= range.width * 0.7 &&
      range.choice >= range.bottom - 1,
  )
  if (process.env.TELOA_UI_EVIDENCE) {
    await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
    for (const [size, width, height] of [
      ['desktop', 1280, 880],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await panel.screenshot({
        path: resolve(
          process.env.TELOA_UI_EVIDENCE,
          'current-employee-template-review-' + size + '.png',
        ),
        animations: 'disabled',
      })
    }
  }
  await page.evaluate(() => globalThis.employeeReviewFixture.show('second', true))
  await page.waitForFunction(() => globalThis.document.querySelector('select')?.disabled)
  assert.equal(await cancel.isDisabled(), true)
  assert.equal(await confirm.isDisabled(), true)
  assert.deepEqual(requests, [])
})
