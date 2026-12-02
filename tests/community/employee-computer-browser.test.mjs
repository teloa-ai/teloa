import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'

test(
  'the original employee desktop and mail entries open the selected employee without granting a device session',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await recordTeam(f.json, '合成目录甲组'),
      b = await recordTeam(f.json, '合成目录乙组')
    const ready = await activateTeamEmployee(f.json, a, f.endpoint)
    f.closePeers(() => ready.peer.stop())
    const me = a.employees[0],
      other = b.employees[0]
    assert.equal(me.name, other.name)
    const linkFor = (team, id) =>
      f.base + '/#employees?' + new URLSearchParams({ team, employee: id, profile: 'work' })
    const desktop = (id) => f.base + '/?employeeComputer=' + id
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const guest = await browser.newPage({ locale: 'zh-CN' })
    const privateReads = []
    guest.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/work/team-directory') privateReads.push(r.url())
    })
    await guest.goto(desktop(me.id))
    await guest.locator('[data-guest-workbench]').waitFor()
    assert.deepEqual(privateReads, [])
    assert.equal(await guest.getByRole('heading', { name: me.name, exact: true }).count(), 0)
    await guest.route('**/api/session', (route) => route.fulfill({ status: 503 }), { times: 1 })
    await guest.reload()
    await guest.locator('[data-guest-workbench]').waitFor()
    assert.deepEqual(privateReads, [])
    await guest.close()
    const context = await browser.newContext({
      locale: 'zh-CN',
      colorScheme: 'light',
      viewport: { width: 1366, height: 880 },
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const urls = [],
      errors = []
    context.on('request', (r) => urls.push([r.method(), new URL(r.url()).pathname]))
    context.on('page', (tab) => tab.on('pageerror', (e) => errors.push(e.message)))
    const p = await context.newPage()
    const screenshot = async (el, name) => {
      const dir = process.env.TELOA_UI_EVIDENCE
      if (!dir) return
      await mkdir(dir, { recursive: true })
      await el.screenshot({
        path: resolve(dir, 'current-' + name + '.png'),
        animations: 'disabled',
      })
    }
    await openWorkbenchPage(p, linkFor(a.id, me.id), 'signed-in')
    const profile = p.getByRole('dialog', { name: me.name, exact: true }),
      menu = profile.getByLabel('更多员工操作')
    assert.ok(await profile.getByRole('button', { name: '通话', exact: true }).isDisabled())
    await menu.click()
    const mailButton = profile.getByRole('button', { name: '工作邮箱 · 未接入' })
    await mailButton.click()
    const mail = p.getByRole('dialog', { name: '工作邮箱', exact: true })
    await mail.getByRole('heading', { name: '工作邮箱服务尚未接入' }).waitFor()
    assert.ok(await mail.getByText(me.name, { exact: true }).isVisible())
    assert.equal(await mail.locator('input,a[href^="mailto:"]').count(), 0)
    await screenshot(mail, 'employee-mail-desktop')
    await mail.getByRole('button', { name: '关闭' }).click()
    await mail.waitFor({ state: 'hidden' })
    await p.waitForFunction(
      () => globalThis.document.activeElement?.getAttribute('aria-label') === '更多员工操作',
    )
    const launcher = profile
      .getByRole('tabpanel', { name: '工作' })
      .getByRole('link', { name: me.name + '的云电脑 · 未接入' })
    assert.equal(await launcher.getAttribute('href'), desktop(me.id))
    async function openEmployeeWindow(trigger, expectedUrl) {
      const [opened, directory] = await Promise.all([
        context.waitForEvent('page'),
        context.waitForEvent('response', {
          predicate: (res) => {
            const url = new URL(res.url())
            return (
              url.pathname === '/api/work/team-directory' &&
              url.searchParams.get('employee') === me.id &&
              res.frame().url() === expectedUrl
            )
          },
          timeout: 30000,
        }),
        trigger.click(),
      ])
      assert.equal(directory.frame().page(), opened)
      assert.equal(directory.status(), 200)
      const { items } = await directory.json()
      assert.deepEqual(
        items.map((entry) => [entry.id, entry.teamId]),
        [[me.id, a.id]],
      )
      return opened
    }
    const screen = await openEmployeeWindow(launcher, desktop(me.id))
    await screen.getByRole('heading', { name: me.name, exact: true }).waitFor()
    await screen.getByText(a.name, { exact: true }).waitFor()
    assert.equal(await screen.getByText(b.name, { exact: true }).count(), 0)
    assert.ok(await screen.getByRole('button', { name: '申请接管' }).isDisabled())
    assert.equal(await screen.evaluate(() => globalThis.opener === null), true)
    await screenshot(screen, 'employee-computer-profile-desktop')
    await screen.getByRole('button', { name: '在页面中放大' }).click()
    await screen.getByRole('button', { name: '恢复页面布局' }).press('Escape')
    const pop = await openEmployeeWindow(
      screen.getByRole('button', { name: '弹出独立窗口' }),
      desktop(me.id) + '&computerWindow=1',
    )
    await pop.getByRole('button', { name: '恢复页面布局' }).waitFor()
    assert.equal(new URL(pop.url()).searchParams.get('employeeComputer'), me.id)
    assert.ok(await pop.getByRole('button', { name: '申请接管' }).isDisabled())
    await pop.close()
    await screen.getByRole('button', { name: '员工详情', exact: true }).click()
    await screen.getByRole('dialog', { name: me.name, exact: true }).waitFor()
    assert.equal(new URL(screen.url()).search, '')
    assert.ok(new URL(screen.url()).hash.includes(a.id))
    const loginCheck = Promise.withResolvers()
    const releaseLogin = Promise.withResolvers()
    await screen.route(
      '**/api/session',
      async (route) => {
        loginCheck.resolve()
        await releaseLogin.promise
        await route.continue()
      },
      { times: 1 },
    )
    try {
      await screen.goto(desktop(me.id), { waitUntil: 'domcontentloaded' })
      await loginCheck.promise
      await screen.getByRole('status').filter({ hasText: '正在读取员工…' }).waitFor()
      assert.equal(await screen.getByRole('button', { name: '对话', exact: true }).count(), 0)
      assert.equal(await screen.locator('[data-guest-workbench]').count(), 0)
    } finally {
      releaseLogin.resolve()
    }
    const chat = screen
      .getByRole('complementary')
      .filter({ has: screen.getByRole('heading', { name: me.name, exact: true }) })
      .getByRole('button', { name: '对话', exact: true })
    await chat.waitFor()
    const bounds = await chat.boundingBox()
    assert.ok(bounds)
    const press = await chat.elementHandle()
    const directoryRead = '**/api/work/team-directory?*'
    const refreshStarted = Promise.withResolvers()
    const releaseRefresh = Promise.withResolvers()
    await screen.route(directoryRead, async (route) => {
      refreshStarted.resolve()
      await releaseRefresh.promise
      await route.continue().catch(() => {})
    })
    // A tab can regain focus while the pointer is still down on the original employee.
    await screen.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await screen.mouse.down()
    try {
      await screen.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await refreshStarted.promise
      assert.equal(
        await press.evaluate((button) => button.isConnected),
        true,
        'employee refresh detached the pressed chat button',
      )
      const [dialogue, place] = await Promise.all([
        screen
          .waitForResponse(
            (res) =>
              res.url() === f.base + '/api/teams/' + a.id + '/employees/' + me.id + '/dialogues' &&
              res.request().method() === 'POST',
          )
          .then(async (receipt) => {
            releaseRefresh.resolve()
            assert.ok(receipt.ok())
            return receipt.json()
          }),
        screen.waitForResponse(
          (res) => /^\/conversations\/[\da-f-]+\/context$/.test(new URL(res.url()).pathname),
          { timeout: 30000 },
        ),
        screen.mouse.up(),
      ])
      const { id } = dialogue
      assert.equal(place.url(), f.base + '/conversations/' + id + '/context')
      assert.equal(place.status(), 200)
      const { employee } = await place.json()
      assert.equal(employee.id, me.id)
      assert.equal(employee.teamId, a.id)
      assert.equal(new URL(screen.url()).hash, '#conversation=' + id)
    } finally {
      releaseRefresh.resolve()
      await screen.unroute(directoryRead)
    }
    assert.equal(new URL(screen.url()).search, '')
    await screen.locator('header').getByRole('heading', { name: me.name, exact: true }).waitFor()
    await screen.locator('[data-composer-input]').waitFor()
    assert.deepEqual(
      urls.filter(([m, u]) => m === 'POST' && u.endsWith('/dialogues')).map(([, u]) => u),
      ['/api/teams/' + a.id + '/employees/' + me.id + '/dialogues'],
    )
    await screen.goto(desktop(other.id))
    await screen.getByText(b.name, { exact: true }).waitFor()
    await f.json('POST', '/api/teams/' + b.id + '/lifecycle', {
      requestId: randomUUID(),
      expectedRevision: 0,
      action: 'archive',
    })
    await screen.reload()
    await screen.getByText(b.name, { exact: true }).waitFor()
    assert.ok(await screen.getByRole('button', { name: '对话', exact: true }).isDisabled())
    await screen.goto(desktop(randomUUID()))
    await screen.getByText('该员工已不存在或无法访问。', { exact: true }).waitFor()
    assert.equal(await screen.getByRole('button', { name: '申请接管' }).count(), 0)
    await screen.goto(desktop(me.id))
    await screen.getByRole('heading', { name: me.name, exact: true }).waitFor()
    assert.equal((await context.request.post(f.base + '/api/session/logout')).status(), 200)
    await screen.reload()
    await screen.locator('[data-guest-workbench]').waitFor()
    assert.equal(await screen.getByRole('heading', { name: me.name, exact: true }).count(), 0)
    await context.close()
    const mobile = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await mobile.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const phone = await mobile.newPage()
    phone.on('pageerror', (e) => errors.push(e.message))
    phone.on('request', (r) => urls.push([r.method(), new URL(r.url()).pathname]))
    await openWorkbenchPage(phone, linkFor(a.id, me.id), 'signed-in')
    const mobileProfile = phone.getByRole('dialog', { name: me.name, exact: true })
    await mobileProfile.getByLabel('更多员工操作').click()
    await mobileProfile.getByRole('button', { name: '工作邮箱 · 未接入' }).click()
    const mobileMail = phone.getByRole('dialog', { name: '工作邮箱', exact: true })
    await mobileMail.getByRole('heading', { name: '工作邮箱服务尚未接入' }).waitFor()
    await screenshot(mobileMail, 'employee-mail-narrow')
    await mobile.close()
    assert.deepEqual(
      urls.filter(([, u]) =>
        /(?:\/api\/(?:desktop|mail|devices\/control|computers|voice-calls)|\/teloa-voice\/)/.test(
          u,
        ),
      ),
      [],
    )
    assert.deepEqual(errors, [])
  },
)
