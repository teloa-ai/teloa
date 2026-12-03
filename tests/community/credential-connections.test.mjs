import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

async function settingsBrowser(t, fixture) {
  fixture.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await fixture.ctx.lifecycle.flush()
  const browser = await launchLoopbackFirefox()
  t.after(() => browser.close())
  return browser
}

test(
  'the owner sees the actual connection references before and after revoking a credential',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '交付一组')
    const other = await recordTeam(f.json, '交付二组')
    const secretValue = 'synthetic-value-' + randomUUID()
    const credential = (teamId, name) =>
      f.json('POST', '/api/credentials', { teamId, name, value: secretValue })
    const shared = await credential(null, '交付连接密钥'),
      privateKey = await credential(other.id, '独立凭据'),
      unused = await credential(null, '备用凭据')
    const path = (id) => '/api/credentials/' + id + '/connections'
    const read = (id) => f.json('GET', path(id))
    const ref = (key) => ({ mode: 'platform', credentialId: key.id })
    const account = (teamId, kind, name, settings) =>
      f.json('POST', '/api/accounts', { teamId, kind, name, settings })
    const model = await account(null, 'model', '团队共享模型', {
      provider: 'dsh-default',
      model: 'default',
      secret: ref(shared),
    })
    const connection = await account(team.id, 'connection', '资料连接', {
      url: 'https://private-address.invalid/team',
      secret: ref(shared),
    })
    const reader = await account(other.id, 'collector', '独立采集账号', {
      readOnly: true,
      principal: 'private-principal',
      secret: ref(privateKey),
    })
    await account(team.id, 'account', '环境变量账号', {
      principal: 'shell-owner',
      secret: { mode: 'environment', variable: 'SYNTHETIC_TEST_KEY' },
    })
    const bindModel = (owner, reference) =>
      f.json(
        'PUT',
        '/api/teams/' + owner.id + '/resources/' + owner.employees[0].resourceId + '/bindings',
        { type: 'model', reference },
      )
    await bindModel(team, model.id)
    await bindModel(other, model.id)
    for (const [url, expected] of [
      [path(shared.id) + '?asEmployee=' + team.employees[0].id, 403],
      ['/api/credentials?asEmployee=' + team.employees[0].id, 403],
      [path(randomUUID()), 404],
      [path(shared.id) + '?limit=51', 400],
      [path(shared.id) + '?cursor=' + reader.id, 400],
    ]) {
      assert.equal((await f.api('GET', url)).status, expected)
    }
    assert.equal((await f.api('GET', path(shared.id), undefined, '')).status, 401)
    assert.equal(
      (await f.api('POST', '/api/credentials?asEmployee=' + team.employees[0].id, {})).status,
      403,
    )
    assert.equal(
      (
        await f.api(
          'POST',
          '/api/credentials/' + shared.id + '/change?asEmployee=' + team.employees[0].id,
          { action: 'revoke', version: 1 },
        )
      ).status,
      403,
    )
    const sorted = [
      { id: model.id, name: model.name, kind: 'model', team: null, resourceCount: 2 },
      {
        id: connection.id,
        name: connection.name,
        kind: 'connection',
        team: { id: team.id, name: team.name },
        resourceCount: 0,
      },
    ].sort((a, b) => a.id.localeCompare(b.id))
    assert.deepEqual(await read(shared.id), { items: sorted, total: 2, next: null })
    const first = await f.json('GET', path(shared.id) + '?limit=1')
    assert.deepEqual(first, { items: [sorted[0]], total: 2, next: sorted[0].id })
    assert.deepEqual(await f.json('GET', path(shared.id) + '?limit=1&cursor=' + first.next), {
      items: [sorted[1]],
      total: 2,
      next: null,
    })
    assert.deepEqual((await read(privateKey.id)).items, [
      {
        id: reader.id,
        name: reader.name,
        kind: 'collector',
        team: { id: other.id, name: other.name },
        resourceCount: 0,
      },
    ])
    assert.deepEqual(await read(unused.id), { items: [], total: 0, next: null })
    await bindModel(other, null)
    assert.equal((await read(shared.id)).items.find((x) => x.id === model.id).resourceCount, 1)
    await f.json('PUT', '/api/voice/recognition', {
      action: 'save-key',
      revision: 0,
      value: 'synthetic-private-speech-key',
    })
    const dedicated = (
      await f.ctx.database.pool.query(
        "SELECT id FROM platform_credentials WHERE purpose='speech-recognition'",
      )
    ).rows[0].id
    assert.equal((await f.api('GET', path(dedicated))).status, 404)
    assert.equal((await f.json('GET', '/api/credentials')).credentials.length, 3)

    const browser = await settingsBrowser(t, f)
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#settings?section=teloa-credential-store')
    const hub = page.getByRole('button', { name: '账号、连接与密钥', exact: true })
    const keysTab = page.getByRole('tab', { name: '密钥存储', exact: true })
    const accountsTab = page.getByRole('tab', { name: '账号与连接', exact: true })
    await page.getByRole('tabpanel', { name: '密钥存储' }).waitFor()
    assert.equal(await hub.getAttribute('aria-current'), 'page')
    await keysTab.press('ArrowLeft')
    await page.getByRole('tabpanel', { name: '账号与连接' }).waitFor()
    assert.equal(new URL(page.url()).hash, '#settings?section=accounts')
    assert.equal(await accountsTab.getAttribute('aria-selected'), 'true')
    assert.deepEqual(
      await page
        .getByLabel('类型', { exact: true })
        .locator('option')
        .evaluateAll((options) => options.map((option) => option.value)),
      ['account', 'connection', 'collector'],
    )
    await page.goBack()
    await page.getByRole('tabpanel', { name: '密钥存储' }).waitFor()
    assert.equal(await hub.getAttribute('aria-current'), 'page')
    const row = page.locator('[data-credential-id="' + shared.id + '"]'),
      usage = row.getByRole('button', { name: '使用位置', exact: true })
    const drawer = page.getByRole('dialog', { name: '使用位置', exact: true })
    await usage.click()
    await drawer.getByText('资料连接', { exact: true }).waitFor()
    await drawer.getByText('团队共享模型', { exact: true }).waitFor()
    await drawer.getByText('已绑定的团队资源 1 项', { exact: true }).waitFor()
    await drawer.getByText('已绑定的团队资源 0 项', { exact: true }).waitFor()
    assert.equal(await drawer.getByText('独立采集账号', { exact: true }).count(), 0)
    assert.equal(await drawer.getByText('环境变量账号', { exact: true }).count(), 0)
    const text = await drawer.innerText()
    for (const hidden of [
      secretValue,
      'private-address.invalid',
      'private-principal',
      'SYNTHETIC_TEST_KEY',
    ])
      assert.ok(!text.includes(hidden))
    for (const [label, width, height] of [
      ['desktop', 1366, 900],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      assert.ok(
        await drawer.getByText('团队共享模型', { exact: true }).evaluate((el) => {
          const identity = el.parentElement,
            scope = el.nextElementSibling,
            row = identity.parentElement
          const title = el.getBoundingClientRect(),
            description = scope.getBoundingClientRect()
          return row.scrollWidth <= row.clientWidth + 1 && description.top >= title.bottom - 1
        }),
      )
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await page.screenshot({
          path: join(
            process.env.TELOA_UI_EVIDENCE,
            'current-credential-connections-' + label + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    await page.keyboard.press('Escape')
    assert.ok(await usage.evaluate((el) => el === el.ownerDocument.activeElement))
    const revoke = row.getByRole('button', { name: '撤销', exact: true })
    page.once('dialog', (dlg) => void dlg.dismiss())
    await revoke.click()
    assert.equal(
      (await f.json('GET', '/api/credentials')).credentials.find((c) => c.id === shared.id)
        .revokedAt,
      null,
    )
    page.once('dialog', (dlg) => void dlg.accept())
    await revoke.click()
    await revoke.waitFor({ state: 'detached' })
    await page.reload()
    await usage.click()
    await drawer.getByText('凭据已撤销。仍使用它的连接需要重新绑定。', { exact: true }).waitFor()
    await drawer.getByText('资料连接', { exact: true }).waitFor()
    assert.equal((await read(shared.id)).total, 2)
    const owner = await f.json('GET', '/api/session')
    await assert.rejects(
      f.ctx.database.transaction((client) =>
        f.ctx.credentials.use(client, owner, team.id, shared.id, async () => true),
      ),
      /credential_unavailable/,
    )
    await drawer.getByRole('button', { name: '关闭', exact: true }).click()
    await page
      .locator('[data-credential-id="' + unused.id + '"]')
      .getByRole('button', { name: '使用位置' })
      .click()
    await drawer.getByText('尚无账号或连接引用这份凭据。', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  },
)

test(
  'credential settings open in each product language and page through every connection',
  { timeout: 180000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const key = await f.json('POST', '/api/credentials', {
      teamId: null,
      name: 'Fixture credential',
      value: 'synthetic-only',
    })
    for (let i = 1; i <= 51; i++)
      await f.json('POST', '/api/accounts', {
        teamId: null,
        name: 'Reader ' + i,
        kind: 'account',
        settings: { principal: 'fixture', secret: { mode: 'platform', credentialId: key.id } },
      })
    const browser = await settingsBrowser(t, f)
    const initial = await browser.newContext()
    assert.ok(
      (
        await initial.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const session = await initial.storageState()
    await initial.close()
    for (const [locale, usage, scope, reading] of [
      ['zh-CN', '使用位置', '所属范围', '正在读取…'],
      ['zh-TW', '使用位置', '所屬範圍', '正在讀取…'],
      ['en', 'Where used', 'Scope', 'Loading…'],
      ['ja', '使用先', '適用範囲', '読み込み中…'],
      ['ko', '사용 위치', '적용 범위', '불러오는 중…'],
      ['vi', 'Nơi sử dụng', 'Phạm vi', 'Đang tải…'],
      ['es', 'Dónde se usa', 'Ámbito', 'Cargando…'],
      ['fr', 'Utilisations', 'Portée', 'Chargement…'],
      ['de', 'Verwendungen', 'Geltungsbereich', 'Wird geladen…'],
      ['pt', 'Onde é usada', 'Escopo', 'A carregar…'],
    ]) {
      const context = await browser.newContext({ locale, storageState: session })
      try {
        const page = await context.newPage()
        await openWorkbenchPage(page, f.base + '/#settings?section=credentials', 'signed-in')
        await page.getByLabel(scope, { exact: true }).waitFor()
        const pane = page.getByRole('dialog', { name: usage, exact: true })
        const held = f.holdSuccessfulResponses('GET', '/api/credentials/' + key.id + '/connections')
        try {
          await page.getByRole('button', { name: usage, exact: true }).click()
          assert.equal(await held.received, 200)
          assert.equal(await pane.getByRole('status').innerText(), reading, locale)
        } finally {
          held.release()
        }
        await pane
          .getByText(/^Reader \d+$/)
          .first()
          .waitFor()
        if (locale === 'zh-CN') {
          const rows = pane.getByText(/^Reader \d+$/)
          const more = pane.getByRole('button', { name: '再显示 50 项', exact: true })
          assert.equal(await rows.count(), 50)
          const nextPage = (url) =>
            url.pathname === '/api/credentials/' + key.id + '/connections' &&
            url.searchParams.has('cursor')
          await page.route(
            nextPage,
            async (route) => {
              const url = new URL(route.request().url())
              url.searchParams.set('asEmployee', randomUUID())
              const response = await route.fetch({ url: url.href })
              await route.fulfill({ response })
            },
            { times: 1 },
          )
          const [denied] = await Promise.all([
            page.waitForResponse((reply) => nextPage(new URL(reply.url()))),
            more.press('Enter'),
          ])
          assert.equal(denied.status(), 403)
          await pane.getByRole('alert').waitFor()
          assert.equal(
            await rows.count(),
            0,
            'the previously read connections are no longer visible',
          )
          assert.equal(await more.count(), 0)
          await page.keyboard.press('Escape')
          await page.getByRole('button', { name: usage, exact: true }).press('Enter')
          await rows.first().waitFor()
          assert.equal(await rows.count(), 50)
        }
        if (locale === 'en') {
          assert.equal(await pane.getByText(/^Reader \d+$/).count(), 50)
          await pane.getByRole('button', { name: 'Show 50 more', exact: true }).click()
          await pane.getByText('Showing 51 of 51', { exact: true }).waitFor()
          assert.equal(new Set(await pane.getByText(/^Reader \d+$/).allTextContents()).size, 51)
        }
      } finally {
        await context.close()
      }
    }
  },
)
