import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateDuringFocusRefresh, pressMouseOn } from './pointer-fixture.mjs'

test(
  'Firefox shares an explicitly selected old project memory and adopts only the edition compared in the receiving project',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const project = (title) =>
      f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title, goal: '核对交付安排', employeeIds: [] },
      })
    const origin = await project('来源项目'),
      target = await project('接收项目'),
      alternative = await project('另一个项目')
    const root = '/api/memories/project/' + origin.id,
      title = '交付日期'
    const added = await f.json('POST', root, {
      requestId: randomUUID(),
      title,
      body: '第一版约定周五交付。',
      evidence: [[{ kind: 'owner' }]],
    })
    const revise = (expectedVersion, body) =>
      f.json('POST', root + '/' + added.id + '/changes', {
        requestId: randomUUID(),
        action: 'correct',
        title,
        expectedVersion,
        body,
      })
    await revise(1, '第二版约定周四交付。')
    const otherRoot = '/api/memories/project/' + alternative.id
    const other = await f.json('POST', otherRoot, {
      requestId: randomUUID(),
      title: '独立项目的排班',
      body: '独立项目第一版。',
      evidence: [[{ kind: 'owner' }]],
    })
    await f.json('POST', otherRoot + '/' + other.id + '/changes', {
      requestId: randomUUID(),
      action: 'correct',
      expectedVersion: 1,
      title: '独立项目的排班',
      body: '独立项目第二版。',
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 860 } })
    page.setDefaultTimeout(15000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const button = (section, name) => section.getByRole('button', { name, exact: true })
    async function replaceEdition(requested, returned, gate) {
      const path = root + '/' + added.id + '/versions/' + requested
      const edition = await f.json('GET', returned)
      const matches = (url) => url.pathname === path
      const replace = async (route) => {
        if (gate) {
          gate.requested.resolve()
          await gate.release.promise
        }
        await route.fulfill({ json: edition })
      }
      await page.route(matches, replace)
      return () => page.unroute(matches, replace)
    }
    const open = async (p) => {
      const drawer = page.getByRole('dialog', { name: '项目上下文', exact: true })
      if (await drawer.isVisible()) {
        await page.keyboard.press('Escape')
        await drawer.waitFor({ state: 'hidden' })
      }
      await page.goto(f.base + '/#projects?project=' + p.id)
      await button(page, '项目上下文').click()
    }
    await open(origin)
    const local = page
      .getByRole('region', { name: '已保存记忆' })
      .locator('details')
      .filter({ hasText: title })
    await local.locator('summary').press('Enter')
    await button(local, '查看记忆依据').click()
    const basis = page.getByRole('dialog', { name: '查看记忆依据' })
    await button(basis, '查看上一正文版本').click()
    await basis.getByText('第一版约定周五交付。', { exact: true }).waitFor()
    const restoreFirst = await replaceEdition(1, otherRoot + '/' + other.id + '/versions/1')
    await button(basis, '分享').click()
    const form = page.getByRole('form', { name: '分享' })
    await form.getByLabel('目标项目').selectOption(target.id)
    await form.getByRole('alert').waitFor()
    assert.equal(await form.getByText('独立项目的排班', { exact: false }).count(), 0)
    assert.equal(await button(form, '分享').isDisabled(), true)
    assert.deepEqual(
      (await f.json('GET', '/api/projects/' + target.id + '/memory-shares')).items,
      [],
    )
    await restoreFirst()
    await button(form, '重试').click()
    await form.getByRole('heading', { name: '分享 · 交付日期 · v1' }).waitFor()
    assert.equal(await form.getByLabel('目标项目').inputValue(), target.id)
    await form.getByLabel('目标项目').selectOption('')
    assert.equal(await button(form, '分享').isDisabled(), true)
    await form.getByLabel('目标项目').selectOption(target.id)
    const sharePath = root + '/' + added.id + '/shares'
    const requests = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === sharePath)
        requests.push(request.postDataJSON())
    })
    await pressMouseOn(page, button(form, '分享'))
    await form.getByLabel('目标项目').selectOption(alternative.id)
    await page.mouse.up()
    assert.deepEqual(
      (await f.json('GET', '/api/projects/' + alternative.id + '/memory-shares')).items,
      [],
    )
    assert.equal(requests.length, 0)
    await form.getByLabel('目标项目').selectOption(target.id)
    let lost
    await page.route(
      (url) => url.pathname === sharePath,
      async (route) => {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        lost = await response.json()
        await route.abort('failed')
      },
      { times: 1 },
    )
    await button(form, '分享').press('Enter')
    await form.getByRole('alert').waitFor()
    const pinnedPath = root + '/' + added.id + '/versions/1'
    const readStarted = Promise.withResolvers(),
      releaseRead = Promise.withResolvers()
    const pauseVersion = async (route) => {
      readStarted.resolve()
      await releaseRead.promise
      await route.continue().catch(() => {})
    }
    const versionRoute = (url) => url.pathname === pinnedPath
    await pressMouseOn(page, button(form, '分享'))
    await page.route(versionRoute, pauseVersion)
    try {
      // Another client changes this project's memory while the owner holds the retry button.
      await f.json('POST', root, {
        requestId: randomUUID(),
        title: '另一项安排',
        body: '检查清单。',
        evidence: [[{ kind: 'owner' }]],
      })
      await readStarted.promise
      await form.getByRole('heading').waitFor({ state: 'hidden' })
      assert.equal(requests.length, 1)
      const answer = page.waitForResponse(
        (r) => new URL(r.url()).pathname === sharePath && r.request().method() === 'POST',
      )
      const [retry] = await Promise.all([answer, page.mouse.up()])
      assert.equal(retry.status(), 200)
      assert.deepEqual(await retry.json(), lost)
    } finally {
      releaseRead.resolve()
      await page.unroute(versionRoute, pauseVersion)
    }
    await form.waitFor({ state: 'hidden', timeout: 10000 })
    assert.equal(requests.length, 2)
    assert.deepEqual(requests[1], requests[0])
    assert.equal(requests[1].targetProjectId, target.id)
    assert.equal(requests[1].version, 1)
    const received = '/api/projects/' + target.id + '/memory-shares'
    const saved = (await f.json('GET', received)).items
    assert.deepEqual(
      saved.map((s) => [s.id, s.version]),
      [[lost.id, 1]],
    )
    await open(target)
    const shares = page.getByRole('region', { name: '共享记忆' }),
      details = shares.locator('details').filter({ hasText: title })
    const summary = details.locator('summary')
    await activateDuringFocusRefresh(page, summary, 'Space', received)
    await details.getByText('第一版约定周五交付。', { exact: true }).waitFor()
    await summary.press('Enter')
    await details.getByText('第一版约定周五交付。', { exact: true }).waitFor({ state: 'hidden' })
    await summary.click()
    assert.equal(await details.getByText('第二版约定周四交付。').count(), 0)
    const restoreSecond = await replaceEdition(2, otherRoot + '/' + other.id + '/versions/2')
    await button(details, '核对差异').click()
    const compare = shares.getByRole('region', { name: '核对差异' })
    await compare.getByRole('alert').waitFor()
    assert.equal(await compare.getByText('独立项目第二版。', { exact: true }).count(), 0)
    assert.equal(await button(compare, '采用此版本').count(), 0)
    const wrongVersion = { requested: Promise.withResolvers(), release: Promise.withResolvers() }
    const restoreVersion = await replaceEdition(
      2,
      root + '/' + added.id + '/versions/1',
      wrongVersion,
    )
    await restoreSecond()
    try {
      await button(compare, '重试').click()
      await wrongVersion.requested.promise
      const alert = compare.getByRole('alert')
      await alert.waitFor({ state: 'hidden' })
      wrongVersion.release.resolve()
      await alert.waitFor()
      assert.equal(await button(compare, '采用此版本').count(), 0)
      assert.equal((await f.json('GET', received)).items[0].version, 1)
    } finally {
      wrongVersion.release.resolve()
      await restoreVersion()
    }
    await button(compare, '重试').click()
    await compare.getByText('第二版约定周四交付。', { exact: true }).waitFor()
    assert.equal(await page.getByRole('region', { name: '已保存记忆' }).count(), 0)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [name, width, height] of [
        ['desktop', 1366, 860],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await compare.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-project-memory-share-' + name + '.png',
          ),
          animations: 'disabled',
        })
        assert.ok(await compare.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      }
    }
    await revise(2, '第三版约定周三交付。')
    await button(compare, '采用此版本').waitFor({ state: 'hidden' })
    await until(
      () => compare.textContent(),
      (s) => !s.includes('第二版约定周四交付。') && !s.includes('第三版约定周三交付。'),
      'the superseded comparison is hidden',
    )
    await button(compare, '返回').click()
    await until(
      () => button(details, '核对差异').evaluate((b) => b === b.ownerDocument.activeElement),
      Boolean,
      'keyboard focus returns to the selected share',
    )
    await button(details, '核对差异').click()
    await compare.getByText('第三版约定周三交付。', { exact: true }).waitFor()
    await button(compare, '采用此版本').click()
    await details.getByText('第三版约定周三交付。', { exact: true }).waitFor()
    assert.equal((await f.json('GET', received)).items[0].version, 3)
    const changePath = received + '/' + lost.id + '/changes'
    const withdrawals = []
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === changePath && r.method() === 'POST')
        withdrawals.push(r.postDataJSON())
    })
    const revoke = button(details, '撤销分享')
    const firstPress = await pressMouseOn(page, revoke)
    await page.mouse.move(firstPress.x + firstPress.width + 24, firstPress.y)
    await page.mouse.up()
    assert.equal(withdrawals.length, 0)
    await pressMouseOn(page, revoke)
    const reread = f.holdSuccessfulResponses('GET', received)
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await reread.received
      await details.getByText('第三版约定周三交付。', { exact: true }).waitFor({ state: 'hidden' })
      assert.equal(withdrawals.length, 0)
      const response = page.waitForResponse(
        (r) => new URL(r.url()).pathname === changePath && r.request().method() === 'POST',
        { timeout: 8000 },
      )
      const [answer] = await Promise.all([response, page.mouse.up()])
      assert.equal(answer.status(), 200)
      assert.deepEqual(await answer.json(), { id: lost.id, version: 3, withdrawn: true })
    } finally {
      reread.release()
    }
    await shares.getByText('已撤销分享', { exact: true }).waitFor()
    assert.equal(withdrawals.length, 1)
    assert.equal(withdrawals[0].expectedVersion, 3)
    assert.equal(withdrawals[0].action, 'withdraw')
    const after = (await f.json('GET', received)).items.find((item) => item.id === lost.id)
    assert.equal(after.status, 'withdrawn')
    assert.equal(after.entry, null)
    assert.equal((await shares.textContent()).includes('第三版约定周三交付。'), false)
  },
)
