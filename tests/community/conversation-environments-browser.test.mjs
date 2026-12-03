import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { userInfo } from 'node:os'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'

test(
  'Firefox selects business scope and real per-environment project folders; two tabs keep the same conversation and draft',
  { timeout: 100000 },
  async (t) => {
    const { ctx, base, json, root, conversation, personal, container, turns } =
      await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '合成团队')
    const browser = await launchLoopbackFirefox()
    try {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1280, height: 900 },
      })
      const errors = []
      context.on('page', (p) => p.on('pageerror', (err) => errors.push(err.message)))
      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      await page.goto(base)
      await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
      await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
      await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
      const second = await context.newPage()
      second.setDefaultTimeout(12000)
      await second.goto(base + '/#conversation=' + conversation.id)
      const selectors = (p) => p.locator('[data-conversation-place="' + conversation.id + '"]')
      await selectors(page)
        .locator('details[open]')
        .getByText(/Docker/)
        .waitFor()
      assert.ok(
        (await selectors(page).locator('summary').innerText()).includes(userInfo().username),
      )
      const env = selectors(page).getByRole('combobox', { name: '执行环境' }),
        otherEnv = selectors(second).getByRole('combobox', { name: '执行环境' })
      await otherEnv.waitFor()
      await second.locator('[data-composer-input]').fill('保留这个草稿')
      const selectAndWait = async (action, check) => {
        const accepted = page.waitForResponse(
          (r) => r.url().endsWith(root + '/context') && r.request().method() === 'POST',
        )
        await action()
        assert.equal((await accepted).status(), 200)
        await check()
      }
      const folder = (p, path) =>
        selectors(p)
          .getByRole('button', { name: '项目工作区', exact: true })
          .and(p.locator('[title=' + JSON.stringify(path) + ']'))
      const pick = async (target) => {
        await selectors(page).getByRole('button', { name: '项目工作区', exact: true }).click()
        const dialog = page.locator('[data-environment-directory="' + target.id + '"]')
        await dialog.getByRole('button', { name: 'project', exact: true }).click()
        await dialog.getByText(target.project, { exact: true }).waitFor()
        await selectAndWait(
          () => dialog.getByRole('button', { name: '使用这个目录', exact: true }).click(),
          () => folder(second, target.project).waitFor(),
        )
      }
      await pick(personal)
      const business = selectors(page).getByRole('combobox').first()
      await selectAndWait(
        () => business.selectOption(team.id),
        () =>
          second.waitForFunction(
            (id) =>
              globalThis.document.querySelector('[data-conversation-place] select').value === id,
            team.id,
          ),
      )
      await selectAndWait(
        () => env.selectOption(container.id),
        () => folder(second, container.directory).waitFor(),
      )
      assert.equal(await otherEnv.inputValue(), container.id)
      await pick(container)
      const input = page.locator('[data-composer-input]')
      await input.fill('读取当前项目标记')
      await input.press('Enter')
      await second.getByRole('log').getByText('container project', { exact: true }).waitFor()
      assert.ok(turns[0].text.includes('合成团队'))
      assert.equal(turns[0].directory, container.project)
      await selectAndWait(
        () => env.selectOption(personal.id),
        () => folder(second, personal.project).waitFor(),
      )
      assert.equal(await second.locator('[data-composer-input]').innerText(), '保留这个草稿')
      await page.reload()
      await folder(page, personal.project).waitFor()
      assert.equal(await env.inputValue(), personal.id)
      await page.getByRole('log').getByText('container project', { exact: true }).waitFor()
      // A real local path can be longer than the phone toolbar. Each choice must remain actionable.
      await page.setViewportSize({ width: 390, height: 844 })
      const place = selectors(page)
      const opened = place.locator('details[open] > summary')
      if (await opened.isVisible()) await opened.click()
      await place.scrollIntoViewIfNeeded()
      const layout = await place.evaluate((el) =>
        [...el.querySelectorAll('select, button[title], summary')].map((control) => {
          const box = control.getBoundingClientRect()
          const mid = globalThis.document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          )
          return {
            inView:
              box.left >= 0 &&
              box.right <= globalThis.innerWidth &&
              box.width >= 24 &&
              box.height >= 20,
            reachable: control === mid || control.contains(mid),
          }
        }),
      )
      assert.equal(layout.length, 4)
      assert.ok(
        layout.every((c) => c.inView && c.reachable),
        JSON.stringify(layout),
      )
      await folder(page, personal.project).click()
      await page
        .locator('[data-environment-directory]')
        .getByText(personal.project, { exact: true })
        .waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)

test(
  'Firefox checks the original environment receipt before sending and resubmits only the original missing selection',
  { timeout: 90000 },
  async (t) => {
    const { ctx, api, base, json, root, conversation, personal, container, turns } =
      await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 900 } })
    page.setDefaultTimeout(10000)
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const url = base + '/#conversation=' + conversation.id
    const path = root + '/context'
    const picker = page.locator('[data-conversation-place]')
    const environment = picker.getByRole('combobox', { name: '执行环境' })
    const inspect = picker.getByRole('button', { name: '核对未完成请求' })
    const composer = page.locator('[data-composer-input]')
    const attempts = []
    let failure = 'after'
    await page.route(
      (u) => u.pathname === path,
      async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        attempts.push(route.request().postDataJSON())
        if (failure === 'none') return route.continue()
        if (failure === 'after') assert.equal((await route.fetch()).status(), 200)
        return route.fulfill({ status: 503, json: { error: 'Selection confirmation unavailable' } })
      },
    )
    await page.goto(url)
    await composer.fill('保留的环境选择草稿')
    async function loseSelection() {
      const lost = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === path &&
          r.request().method() === 'POST' &&
          r.status() === 503,
      )
      await environment.selectOption(container.id)
      await lost
      await inspect.waitFor()
    }
    await loseSelection()
    // Another signed-in client deliberately changes the selection after the first request committed.
    const accepted = await json('GET', path)
    assert.equal(accepted.environmentId, container.id)
    await json('POST', path, {
      requestId: randomUUID(),
      expectedRevision: accepted.revision,
      change: { kind: 'environment', environmentId: personal.id },
    })
    await page.reload()
    await inspect.waitFor()
    assert.equal(await composer.innerText(), '保留的环境选择草稿')
    assert.equal(await environment.isDisabled(), true)
    await composer.press('Enter')
    assert.equal(await composer.innerText(), '保留的环境选择草稿')
    assert.deepEqual(turns, [])
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '显示 Teloa 助手悬浮入口', exact: true }).click()
    await page
      .locator('[data-assistant-companion]')
      .getByRole('button', { name: '继续对话', exact: true })
      .click()
    const mini = page.locator('[data-assistant-mini-chat]')
    await mini.getByText('上次选择的结果待核对。核对后可继续发送消息。').waitFor()
    await mini.getByRole('button', { name: '关闭小窗', exact: true }).click()
    await page.goto(url)
    await inspect.waitFor()
    const checked = page.waitForResponse(
      (r) =>
        r.url().endsWith('/requests/' + attempts[0].requestId) && r.request().method() === 'GET',
    )
    await inspect.click()
    const saved = (await (await checked).json()).receipt
    assert.equal(saved.revision, accepted.revision)
    await inspect.waitFor({ state: 'hidden' })
    await page.waitForFunction(
      (id) =>
        globalThis.document.querySelector('[data-conversation-place] select[aria-label="执行环境"]')
          ?.value === id,
      personal.id,
    )
    assert.equal(attempts.length, 1)
    failure = 'before'
    await loseSelection()
    const missing = page.waitForResponse(
      (r) =>
        r.url().endsWith('/requests/' + attempts[1].requestId) && r.request().method() === 'GET',
    )
    await inspect.click()
    assert.deepEqual(await (await missing).json(), { receipt: null })
    const retry = picker.getByRole('button', { name: '重新提交原选择' })
    await retry.waitFor()
    assert.equal(attempts.length, 2)
    assert.equal((await json('GET', path)).environmentId, personal.id)
    for (const [width, height, size] of [
      [1360, 900, 'desktop'],
      [390, 844, 'narrow'],
    ]) {
      await page.setViewportSize({ width, height })
      const notice = picker.getByRole('status').filter({ hasText: '平台暂未查到' })
      const box = await notice.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1)
      if (process.env.TELOA_TEST_CAPTURE_DIR) {
        await mkdir(process.env.TELOA_TEST_CAPTURE_DIR, { recursive: true })
        await notice.screenshot({
          path: resolve(process.env.TELOA_TEST_CAPTURE_DIR, 'place-recovery-' + size + '.png'),
        })
      }
    }
    failure = 'none'
    await retry.click()
    await retry.waitFor({ state: 'hidden' })
    await page.waitForFunction(
      (id) =>
        globalThis.document.querySelector('[data-conversation-place] select[aria-label="执行环境"]')
          ?.value === id,
      container.id,
    )
    assert.equal(attempts.length, 3)
    assert.deepEqual(attempts[2], attempts[1])
    assert.equal((await json('GET', path)).revision, accepted.revision + 2)
    assert.equal(
      (await api('GET', path + '/requests/' + attempts[0].requestId, undefined, '')).status,
      401,
    )
    assert.equal((await api('GET', path + '/requests/wrong')).status, 400)
    assert.equal(
      (
        await api(
          'GET',
          '/conversations/' + randomUUID() + '/context/requests/' + attempts[0].requestId,
        )
      ).status,
      404,
    )
    assert.deepEqual(turns, [])
    assert.equal(await composer.innerText(), '保留的环境选择草稿')
  },
)
