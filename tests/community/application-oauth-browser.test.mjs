import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { oauthTeam, syntheticIssuer } from './application-oauth-fixture.mjs'

test(
  'Firefox discovers the issuer, registers the exact callback, saves a calling identity and revokes it',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      auth = await syntheticIssuer(t)
    const app = await oauthTeam(f, '页面仪表', 'https://instrument.example.invalid/mcp')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    f.closePeers(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await page.goto(
      f.base + '/#employees?' + new URLSearchParams({ team: app.team.id, resource: app.app }),
    )
    await page.getByRole('link', { name: 'OAuth 2.0', exact: true }).click()
    const panel = page.getByRole('region', { name: 'OAuth 2.0' })
    await panel.getByLabel('调用身份', { exact: true }).selectOption(app.employee)
    const grant = panel.getByLabel('OAuth 授权方式', { exact: true })
    assert.equal(await grant.inputValue(), 'client_credentials')
    await grant.selectOption('authorization_code')
    await panel.getByLabel('授权服务发行者').fill(auth.issuer)
    await panel.getByLabel('令牌服务网络范围', { exact: true }).selectOption('private')
    await panel.getByRole('button', { name: '发现授权服务器' }).click()
    await page.waitForFunction(
      (url) => [...globalThis.document.querySelectorAll('input')].some((el) => el.value === url),
      auth.issuer + '/who',
    )
    await panel.getByRole('button', { name: '显示 OAuth 回调地址' }).click()
    const callback = await panel.getByLabel('在授权服务中登记此回调地址').inputValue()
    assert.equal(new URL(callback).origin, f.base)
    await panel.getByLabel('OAuth Client ID').fill('demo')
    await panel.getByLabel('客户端认证方式').selectOption('client_secret_basic')
    await panel.getByLabel('客户端密钥').fill(auth.state.secret)
    await panel.getByText('应用要求的 scope：records.read', { exact: true }).waitFor()
    assert.equal(await panel.getByLabel('OAuth 登录地址').inputValue(), auth.issuer + '/authorize')
    assert.equal(await panel.getByLabel('OAuth 账号查询地址').inputValue(), auth.issuer + '/who')
    const statusReads = []
    let interruptStatus = true
    let expireAfterSave = false
    let loginStarts = 0
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/oauth/logins'))
        loginStarts++
    })
    await page.route('**/api/application-oauth/logins/*', async (route) => {
      statusReads.push(new URL(route.request().url()).pathname)
      if (interruptStatus)
        return route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
      if (expireAfterSave) {
        const response = await route.fetch()
        if ((await response.json()).state === 'saved') {
          expireAfterSave = false
          return route.fulfill({ status: 404, json: { error: 'oauth_login_expired' } })
        }
        return route.fulfill({ response })
      }
      return route.continue()
    })
    auth.state.lifetime = 7200
    const [longLived] = await Promise.all([
      page.waitForEvent('popup'),
      panel.getByRole('button', { name: '登录并保存调用身份' }).click(),
    ])
    await longLived.waitForURL((url) => url.href.startsWith(callback + '?'))
    const checkOriginal = panel.getByRole('button', { name: '重新核对本次登录' })
    await checkOriginal.waitFor()
    assert.ok(await panel.getByRole('button', { name: '登录并保存调用身份' }).isDisabled())
    assert.equal(await panel.getByLabel('客户端密钥').inputValue(), '')
    interruptStatus = false
    await checkOriginal.press('Enter')
    const lifetimeHint = panel.getByText(
      '请调整授权服务器，签发有效期不超过一小时的访问令牌，并在响应中声明有效期。',
    )
    await lifetimeHint.waitFor()
    assert.ok(statusReads.length >= 2)
    assert.equal(new Set(statusReads).size, 1)
    assert.equal(loginStarts, 1)
    assert.equal(auth.state.exchanges, 1)
    await longLived.close()
    expireAfterSave = true
    auth.state.lifetime = 3600
    await panel.getByLabel('客户端密钥').fill(auth.state.secret)
    const [consent] = await Promise.all([
      page.waitForEvent('popup'),
      panel.getByRole('button', { name: '登录并保存调用身份' }).click(),
    ])
    await consent.waitForURL((url) => url.href.startsWith(callback + '?'))
    await consent.getByText('应用账号已连接。', { exact: false }).waitFor()
    await panel.getByText('已连接 · person-72', { exact: true }).waitFor()
    await panel
      .getByText('本次登录的查询期限已过。请先核对当前身份的连接状态。', { exact: true })
      .waitFor()
    assert.equal(loginStarts, 2)
    assert.equal(auth.state.exchanges, 2)
    assert.equal(await panel.getByLabel('客户端密钥').inputValue(), '')
    const browserStorage = await page.evaluate(() =>
      JSON.stringify([Object.values(localStorage), Object.values(sessionStorage)]),
    )
    for (const value of [auth.state.secret, ...auth.issued.keys(), ...auth.refreshTokens.keys()])
      assert.ok(!browserStorage.includes(value))
    assert.ok(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    )
    await consent.close()
    if (process.env.TELOA_TEST_CAPTURE_DIR) {
      await mkdir(process.env.TELOA_TEST_CAPTURE_DIR, { recursive: true })
      await panel.getByRole('heading', { name: 'OAuth 2.0' }).scrollIntoViewIfNeeded()
      await page.screenshot({
        path: join(process.env.TELOA_TEST_CAPTURE_DIR, 'application-oauth-identity.png'),
        timeout: 12000,
      })
      const desktopContext = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1366, height: 900 },
        storageState: await context.storageState(),
      })
      const desktop = await desktopContext.newPage()
      try {
        await desktop.goto(page.url())
        const settings = desktop.getByRole('region', { name: 'OAuth 2.0' })
        await settings.getByLabel('调用身份', { exact: true }).selectOption(app.employee)
        await settings.getByText('已连接 · person-72', { exact: true }).waitFor()
        await settings.getByRole('heading', { name: 'OAuth 2.0' }).scrollIntoViewIfNeeded()
        await desktop.screenshot({
          path: join(process.env.TELOA_TEST_CAPTURE_DIR, 'application-oauth-desktop.png'),
          timeout: 12000,
        })
      } finally {
        await desktopContext.close()
      }
    }
    await page.reload()
    await panel.getByLabel('调用身份', { exact: true }).selectOption(app.employee)
    await panel.getByText('已连接 · person-72', { exact: true }).waitFor()
    const owner = await f.json('GET', '/api/session')
    const checkout = () =>
      f.ctx.applicationOAuth.access(
        owner,
        { team: app.team.id, app: app.app, identity: app.employee, connection: app.connection },
        'https://instrument.example.invalid/mcp',
      )
    await f.ctx.database.pool.query(
      'UPDATE team_application_oauth SET expires_at=clock_timestamp() WHERE team_id=$1 AND identity_id=$2',
      [app.team.id, app.employee],
    )
    auth.state.lifetime = undefined
    await assert.rejects(checkout(), /oauth_short_token_required/)
    const attempts = auth.state.refreshes
    await page.reload()
    await panel.getByLabel('调用身份', { exact: true }).selectOption(app.employee)
    await panel.getByText('需要重新登录 · person-72', { exact: true }).waitFor()
    await lifetimeHint.waitFor()
    await panel.getByLabel('调用身份', { exact: true }).selectOption(app.connection)
    await panel.getByText('待登录', { exact: true }).waitFor()
    assert.equal(await lifetimeHint.count(), 0)
    await panel.getByLabel('调用身份', { exact: true }).selectOption(app.employee)
    await lifetimeHint.waitFor()
    await assert.rejects(checkout(), /oauth_short_token_required/)
    assert.equal(auth.state.refreshes, attempts)
    auth.state.lifetime = 3600
    await panel.getByRole('button', { name: '撤销此身份' }).click()
    await panel.getByRole('button', { name: '确认撤销' }).click()
    await panel.getByText('已撤销 · person-72', { exact: true }).waitFor()
    assert.equal(await lifetimeHint.count(), 0)
    await panel.getByLabel('OAuth 授权方式', { exact: true }).selectOption('client_credentials')
    await panel.getByLabel('客户端认证方式').selectOption('client_secret_post')
    await panel.getByLabel('客户端密钥').fill(auth.state.secret)
    await panel.getByLabel('OAuth 令牌地址').fill(auth.issuer + '/token')
    await panel.getByRole('button', { name: '验证并保存服务账号' }).click()
    await panel.getByText('已连接 · demo', { exact: true }).waitFor()
    assert.equal(page.context().pages().length, 1)
    assert.equal(auth.state.service, 1)
    await f.ctx.database.pool.query(
      'UPDATE team_application_oauth SET expires_at=clock_timestamp() WHERE identity_id=$1',
      [app.employee],
    )
    const renewed = await f.ctx.applicationOAuth.access(
      await f.json('GET', '/api/session'),
      { team: app.team.id, app: app.app, connection: app.connection, identity: app.employee },
      'https://instrument.example.invalid/mcp',
    )
    assert.ok(auth.issued.has(renewed))
    assert.equal(auth.state.service, 2)
    assert.equal(auth.state.refreshes, attempts)
    assert.equal(auth.state.exchanges, 2)
    assert.deepEqual(errors, [])
  },
)
