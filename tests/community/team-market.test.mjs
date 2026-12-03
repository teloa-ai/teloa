import { importTeamPackage, openTeamPage } from './team-directory-actions.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { inventoryPackage, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'

test('only the last local file selected in the market can open a package preview', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await launchLoopbackFirefox()
  f.closePeers(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  assert.ok(
    (
      await page.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  await page.goto(f.base + '/#market', { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => {
    const read = File.prototype.text
    File.prototype.text = async function () {
      const contents = await read.call(this)
      if (this.name === 'earlier.json') {
        await new Promise((resolve) => {
          globalThis.releaseEarlierRead = resolve
        })
      }
      return contents
    }
    const send = globalThis.fetch
    globalThis.previewedPackageTitles = []
    globalThis.fetch = (input, init) => {
      if (input === '/api/team-preparations/preview') {
        const { source } = JSON.parse(init.body)
        globalThis.previewedPackageTitles.push(JSON.parse(source.document).title)
      }
      return send(input, init)
    }
  })
  const manifest = JSON.parse(inventoryPackage().document)
  const file = (name, title) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...manifest, title })),
  })
  await importTeamPackage(page, file('earlier.json', '先选的团队包'))
  await page.waitForFunction(() => typeof globalThis.releaseEarlierRead === 'function')
  await importTeamPackage(page, file('latest.json', '最后选择的团队包'))
  const selected = page.getByRole('heading', { name: '最后选择的团队包', exact: true })
  await selected.waitFor()
  await page.evaluate(async () => {
    globalThis.releaseEarlierRead()
    await new Promise((done) => globalThis.requestAnimationFrame(done))
  })
  assert.deepEqual(await page.evaluate(() => globalThis.previewedPackageTitles), [
    '最后选择的团队包',
  ])
  assert.ok(await selected.isVisible())
  const { teams } = await f.json('GET', '/api/teams')
  assert.ok(teams.every((team) => !['先选的团队包', '最后选择的团队包'].includes(team.name)))
})

test(
  'local team package import uses the workbench language through confirmation',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    f.closePeers(() => browser.close())
    const owner = await browser.newContext()
    assert.ok(
      (
        await owner.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const storageState = await owner.storageState()
    await owner.close()
    const file = resolve('team-packages/teams/teloa/security-operations/1.1.0/team.json')
    for (const [locale, load, prepare, create] of [
      ['zh-TW', '從本機檔案匯入', '準備團隊', '確認建立團隊'],
      ['zh-CN', '从本地文件导入', '准备团队', '确认创建团队'],
      ['en', 'Import local file', 'Prepare team', 'Create team'],
      ['ja', 'ローカルファイルから読み込む', 'チームの準備', 'チームを作成'],
      ['ko', '로컬 파일에서 가져오기', '팀 준비', '팀 만들기'],
      ['vi', 'Nhập từ tệp cục bộ', 'Chuẩn bị nhóm', 'Tạo nhóm'],
      ['es', 'Importar archivo local', 'Preparar equipo', 'Crear equipo'],
      ['fr', 'Importer un fichier local', 'Préparer l’équipe', 'Créer l’équipe'],
      ['de', 'Lokale Datei importieren', 'Team vorbereiten', 'Team erstellen'],
      ['pt', 'Importar arquivo local', 'Preparar equipe', 'Criar equipe'],
    ]) {
      const context = await browser.newContext({
        storageState,
        locale,
        viewport: { width: 390, height: 844 },
      })
      try {
        const page = await context.newPage()
        await page.goto(f.base + '/#market', { waitUntil: 'domcontentloaded' })
        await page.getByRole('button', { name: load, exact: true }).waitFor({ timeout: 10000 })
        if (locale === 'fr') {
          await page.evaluate(() => {
            const read = File.prototype.text
            File.prototype.text = function () {
              if (this.name === 'unreadable.json')
                return Promise.reject(new Error('file unavailable'))
              return read.call(this)
            }
          })
          await importTeamPackage(
            page,
            { name: 'unreadable.json', mimeType: 'application/json', buffer: Buffer.from('{}') },
            load,
          )
          await page
            .getByRole('alert')
            .filter({ hasText: 'Impossible de lire le fichier.' })
            .waitFor()
          for (const [contents, message] of [
            ['{', 'Le fichier contient du JSON non valide.'],
            ['{}', 'Sélectionnez un fichier au format de paquet d’équipe Teloa.'],
          ]) {
            await importTeamPackage(
              page,
              { name: 'team.json', mimeType: 'application/json', buffer: Buffer.from(contents) },
              load,
            )
            await page.getByRole('alert').filter({ hasText: message }).waitFor()
            assert.equal(await page.getByRole('button', { name: create, exact: true }).count(), 0)
            await page.locator('[data-market-detail-back]').click()
          }
        }
        await importTeamPackage(page, file, load)
        await page.getByRole('tab', { name: prepare, exact: true }).click()
        const confirm = page.getByRole('button', { name: create, exact: true })
        await confirm.waitFor()
        assert.ok(await confirm.isEnabled(), locale)
        if (locale === 'pt') {
          const name = 'Equipe de teste de importação'
          await page.getByRole('textbox', { name: 'Nome da equipe', exact: true }).fill(name)
          await confirm.click()
          const receipt = page
            .getByRole('status')
            .filter({ has: page.getByRole('heading', { name }) })
          await receipt.getByText(/^Equipe preparada · Recursos: [1-9]/).waitFor()
          const { teams } = await f.json('GET', '/api/teams')
          assert.equal(teams.filter((team) => team.name === name).length, 1)
        }
      } finally {
        await context.close()
      }
    }
  },
)

test(
  'the original market cards and directory preview local and official team packages in Firefox',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, json, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await firefox.launch()
    closePeers(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1340, height: 900 },
    })
    const page = await context.newPage()
    const browserErrors = []
    page.on('pageerror', (err) => browserErrors.push(err.message))
    t.after(() => assert.deepEqual(browserErrors, []))
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.getByRole('navigation').getByRole('button', { name: '市场', exact: true }).click()
    await page.locator('[data-catalog-row="security-operations"]').click()
    await page.getByRole('tab', { name: '包含资源' }).waitFor()
    await page.getByRole('tab', { name: '包含资源' }).press('ArrowRight')
    await page.getByLabel('团队名称').fill('工作台团队甲')
    await page.getByRole('button', { name: '确认创建团队' }).click()
    await page.getByRole('heading', { name: '工作台团队甲' }).waitFor()
    await page.getByRole('button', { name: '返回市场' }).click()
    const data = await readFile('team-packages/teams/teloa/security-operations/1.1.0/team.json')
    await importTeamPackage(page, {
      name: 'community-team.json',
      mimeType: 'application/json',
      buffer: data,
    })
    await page.getByRole('tab', { name: '准备团队' }).click()
    await page.getByLabel('团队名称').fill('工作台团队乙')
    assert.equal(await page.getByRole('button', { name: '确认创建团队' }).isDisabled(), true)
    await page.getByRole('checkbox', { name: '保留已有团队，另建团队' }).check()
    await page.getByRole('button', { name: '确认创建团队' }).click()
    await page.getByRole('heading', { name: '工作台团队乙' }).waitFor()
    const { teams } = await json('GET', '/api/teams')
    const a = teams.find((row) => row.name === '工作台团队甲'),
      b = teams.find((row) => row.name === '工作台团队乙')
    assert.ok(a && b)
    assert.notEqual(a.environmentId, b.environmentId)
    await page.getByRole('button', { name: '返回市场' }).click()
    await page.getByRole('button', { name: '技能', exact: true }).click()
    await page.getByRole('button', { name: /告警初判/ }).click()
    await page.getByRole('tab', { name: '准备团队' }).click()
    assert.equal(
      await page.getByRole('checkbox', { name: '告警初判', exact: true }).isChecked(),
      true,
    )
    await page.locator('aside').getByRole('button', { name: '设置', exact: true }).click()
    const settings = page.locator('[data-teloa-settings-layout]')
    await settings.getByRole('button', { name: '账号、连接与密钥', exact: true }).click()
    await settings.getByRole('heading', { name: '账号、连接与密钥', exact: true }).waitFor()
    assert.equal(await settings.getByRole('option', { name: '模型', exact: true }).count(), 0)
    await settings.getByRole('tab', { name: '密钥存储', exact: true }).click()
    await settings.getByLabel('所属范围').selectOption(a.id)
    await settings.getByLabel('名称', { exact: true }).fill('团队甲读取凭据')
    const synthetic = 'synthetic browser credential'
    await settings.getByLabel('凭据值').fill(synthetic)
    await settings.getByRole('button', { name: '保存', exact: true }).click()
    await settings.getByText('团队甲读取凭据 · 已配置').waitFor()
    assert.equal(await settings.getByLabel('凭据值').inputValue(), '')
    assert.equal((await settings.innerText()).includes(synthetic), false)
    await settings.getByRole('tab', { name: '账号与连接', exact: true }).click()
    await settings.getByLabel('名称', { exact: true }).fill('团队甲分析账号')
    await settings.getByLabel('主体标识').fill('reviewer-a')
    await settings.getByLabel('凭据来源').selectOption('platform')
    await settings.getByLabel('选择凭据').selectOption({ label: '团队甲读取凭据' })
    await settings.getByRole('button', { name: '保存', exact: true }).click()
    await settings.getByText('已保存', { exact: true }).waitFor()
    const account = (await json('GET', '/api/teams/' + a.id + '/accounts')).accounts.find(
      (r) => r.name === '团队甲分析账号',
    )
    assert.ok(account)
    await openTeamPage(page, a.id, 'staff')
    const chooseTeam = page.getByLabel('业务团队', { exact: true })
    await page
      .locator('[data-roster-id]')
      .getByRole('button', { name: /^告警分析员(?:\s|$)/ })
      .click()
    const bind = page.getByLabel('员工账号', { exact: true })
    await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().endsWith('/bindings') && resp.request().method() === 'PUT' && resp.ok(),
      ),
      bind.selectOption(account.id),
    ])
    await page.getByLabel('应用', { exact: true }).selectOption({ label: '调查单连接' })
    await page.getByLabel('工具', { exact: true }).selectOption({ label: '按关联编号查单' })
    await page.getByLabel('调用账号', { exact: true }).selectOption(account.id)
    await page.getByRole('button', { name: '授予工具权限' }).click()
    await page.getByRole('button', { name: '撤销授权' }).waitFor()
    const [person] = (await json('GET', '/api/teams/' + a.id)).employees
    const granted = '/api/teams/' + a.id + '/employees/' + person.id + '/grants'
    assert.equal((await json('GET', granted)).grants.filter((row) => !row.revokedAt).length, 1)
    await page.getByRole('button', { name: '撤销授权' }).click()
    await page.getByRole('button', { name: '撤销授权' }).waitFor({ state: 'detached' })
    await chooseTeam.selectOption(b.id)
    await page
      .locator('[data-roster-id]')
      .getByRole('button', { name: /^告警分析员(?:\s|$)/ })
      .click()
    assert.equal(
      await page
        .getByLabel('员工账号', { exact: true })
        .getByRole('option', { name: '团队甲分析账号' })
        .count(),
      0,
    )
    assert.equal((await json('GET', granted)).grants.filter((row) => !row.revokedAt).length, 0)
  },
)

test('committed team and application adoptions notify the workbench once for each directory change', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const changes = async () =>
    (
      await f.ctx.database.pool.query(
        "SELECT count(*)::int AS n FROM workbench_changes WHERE change->>'kind'='workChanged'",
      )
    ).rows[0].n
  const before = await changes()
  const source = inventoryPackage()
  await recordTeam(f.json, '已添加的团队', source)
  assert.equal(await changes(), before + 1)
  const general = (await f.json('GET', '/api/teams')).teams.find((team) => team.isGeneral)
  const app = JSON.parse(source.document).resources.find((r) => r.kind === 'application')
  const selected = [{ kind: app.kind, key: app.key, version: app.version, source: app.source }]
  const target = { mode: 'add-resources', teamId: general.id, selected }
  const { digest } = await f.json('POST', '/api/team-preparations/preview', { source, target })
  assert.equal(await changes(), before + 1)
  const command = { source, target, digest, requestId: randomUUID() }
  const path = '/api/team-preparations'
  const receipt = await f.json('POST', path, command)
  assert.equal(await changes(), before + 2)
  assert.deepEqual(await f.json('POST', path, command), receipt)
  await f.json('POST', path, { ...command, requestId: randomUUID() })
  assert.equal(await changes(), before + 2)
})
