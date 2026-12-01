import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve, join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { TeloaClient } from '../../packages/teloa/sdk/index.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { clickAcrossTaskLayouts, pressMouseOn } from './pointer-fixture.mjs'

test(
  'Firefox issues a caller key, reviews its fixed report and recovers a lost follow-up receipt from the original task',
  { timeout: 110000 },
  async (t) => {
    const {
      ctx,
      base: server,
      json,
      endpoint,
      closePeers,
    } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '页面交付团队'),
      { employee, peer } = await activateTeamEmployee(json, team, endpoint)
    const base = server.replace('127.0.0.1', 'teloa-workbench.test')
    const browser = await firefox.launch({
        firefoxUserPrefs: {
          'network.dns.localDomains': 'teloa-workbench.test',
          'network.proxy.type': 0,
        },
      }),
      page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    closePeers(async () => {
      await browser.close()
      await peer.stop()
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(12000)
    await page.goto(base + '/api/session')
    assert.equal(await page.evaluate(() => globalThis.isSecureContext), false)
    assert.equal(
      await page.evaluate(
        async () =>
          (
            await fetch('/api/session/login', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ password: 'synthetic owner' }),
            })
          ).status,
      ),
      200,
    )
    const identityRequested = Promise.withResolvers()
    const releaseIdentity = Promise.withResolvers()
    await page.route(
      '**/api/session',
      async (route) => {
        identityRequested.resolve()
        await releaseIdentity.promise
        await route.continue()
      },
      { times: 1 },
    )
    try {
      await page.goto(base + '/#settings?section=teloa-employee-integrations')
      await identityRequested.promise
      await page.getByRole('status').waitFor()
      assert.equal(await page.getByRole('button', { name: '设置', exact: true }).count(), 0)
    } finally {
      releaseIdentity.resolve()
    }
    const open = async () => {
      await page.getByRole('button', { name: '设置', exact: true }).click()
      await page.getByRole('button', { name: '员工对外调用', exact: true }).click()
    }
    const settings = page.getByRole('region', { name: '员工对外调用' })
    await settings.waitFor()
    await settings.getByLabel('名称（可选）').fill('合成系统')
    await settings.getByLabel('允许发起和继续员工工作', { exact: false }).check()
    await settings.getByLabel('成果交付', { exact: true }).selectOption('owner')
    await settings.getByRole('button', { name: '创建凭据', exact: true }).click()
    const drawer = page.getByRole('dialog', { name: '保存集成密钥' })
    assert.equal(await page.evaluate(() => typeof navigator.clipboard), 'undefined')
    await drawer.evaluate((element) => {
      const doc = element.ownerDocument
      doc.execCommand = (command) => {
        // Check the selected text inside the browser without writing a key to the host clipboard.
        const selected = doc.querySelector('textarea[readonly]')
        const activeInDialog =
          selected !== null && doc.activeElement === selected && element.contains(selected)
        element.dataset.copyTargetActive = String(activeInDialog)
        const matches =
          command === 'copy' &&
          activeInDialog &&
          selected.value === element.querySelector('input[type=password]').value &&
          selected.selectionStart === 0 &&
          selected.selectionEnd === selected.value.length
        element.dataset.copyCalls = String(Number(element.dataset.copyCalls || '0') + 1)
        return matches && element.dataset.refuseCopy !== 'true'
      }
    })
    const copyKey = drawer.getByRole('button', { name: '复制 API Key', exact: true })
    const copyHasFocus = () => copyKey.evaluate((el) => el.ownerDocument.activeElement === el)
    await copyKey.press('Enter')
    assert.equal(
      await drawer.getAttribute('data-copy-target-active'),
      'true',
      'the selected value must be inside the active modal',
    )
    await drawer.getByRole('status').filter({ hasText: '已复制' }).waitFor()
    assert.equal(await copyHasFocus(), true, 'keep keyboard focus after an HTTP clipboard write')
    await drawer.evaluate((el) => {
      el.dataset.refuseCopy = 'true'
    })
    await page.keyboard.press('Space')
    await drawer.getByRole('alert').filter({ hasText: '复制失败，请手动选择并保存。' }).waitFor()
    assert.equal(await copyHasFocus(), true)
    assert.equal(await drawer.getByText('已复制', { exact: true }).count(), 0)
    assert.equal(await drawer.getAttribute('data-copy-calls'), '2')
    assert.equal(await page.locator('textarea[readonly]').count(), 0)
    const keyField = drawer.getByLabel('API Key', { exact: true })
    assert.equal(await keyField.getAttribute('type'), 'password')
    await drawer.getByRole('button', { name: '显示 API Key' }).click()
    assert.equal(await keyField.getAttribute('type'), 'text')
    await keyField.focus()
    assert.equal(
      await keyField.evaluate(
        (el) =>
          el.value.length > 0 && el.selectionStart === 0 && el.selectionEnd === el.value.length,
      ),
      true,
    )
    await drawer.getByRole('button', { name: '隐藏 API Key' }).click()
    assert.equal(await keyField.getAttribute('type'), 'password')
    const token = await keyField.inputValue()
    const sdk = new TeloaClient({ baseUrl: server, apiKey: token })
    await drawer.getByRole('button', { name: '关闭', exact: true }).click()
    await settings.getByRole('heading', { name: '合成系统' }).waitFor()
    if (process.env.TELOA_TEST_CAPTURE_DIR) {
      await mkdir(process.env.TELOA_TEST_CAPTURE_DIR, { recursive: true })
      await settings.screenshot({
        path: join(process.env.TELOA_TEST_CAPTURE_DIR, 'employee-integrations.png'),
      })
    }
    assert.equal(
      await page.evaluate(
        (secret) =>
          Object.values(sessionStorage)
            .concat(Object.values(localStorage))
            .some((v) => String(v).includes(secret)),
        token,
      ),
      false,
    )
    const work = await sdk.startWork(
      { employeeId: employee.id, input: '核对网页交付', title: '合成核对工作' },
      { requestId: randomUUID() },
    )
    const list = await json('GET', '/api/work/tasks?team=' + team.id)
    const task = list.items.find((i) => i.title === '合成核对工作')
    assert.equal(task.briefKind, 'external')
    const path = '/api/teams/' + team.id + '/assignments/' + task.id
    const apply = (input) =>
      json('POST', path + '/delivery/commands', { requestId: randomUUID(), ...input })
    await apply({ action: 'take-over' })
    const report = {
      title: '合成交付稿',
      body: '网页验收后开放这一版。',
      basis: { briefId: task.briefId },
      gaps: [],
      evidence: [],
    }
    await apply({ action: 'submit', expectedVersion: 0, report })
    const externalPath = '/api/work/tasks/' + task.id + '/external'
    const waitingForReview = await json('GET', externalPath)
    assert.equal(waitingForReview.state, 'awaiting-review')
    await page.goto(base + '/#tasks?item=' + task.id)
    const panel = page.getByRole('region', { name: '原 API 工作' })
    await panel.getByText(work.id, { exact: true }).waitFor()
    await panel.getByText(/待你验收/).waitFor()
    await assert.rejects(sdk.getResult(work.id), (e) => e.code === 'result_not_available')
    const completion = page.locator('[data-work-delivery="' + task.id + '"]')
    await completion.getByRole('textbox', { name: '结项说明' }).fill('已经核对这份报告')
    const accept = completion.getByRole('button', { name: '验收通过', exact: true })
    const reviews = []
    const commands = base + path + '/delivery/commands'
    page.on('request', (r) => {
      if (r.url() === commands && r.method() === 'POST') reviews.push(r.postDataJSON())
    })
    const pressed = await pressMouseOn(page, accept)
    await page.mouse.move(pressed.x - 12, pressed.y - 8)
    await page.mouse.up()
    assert.equal((await sdk.getWork(work.id)).resultVersion, null)
    assert.equal(reviews.length, 0)
    const review = page.waitForResponse(
      (r) => r.url() === commands && r.request().method() === 'POST',
      { timeout: 10000 },
    )
    await Promise.all([
      clickAcrossTaskLayouts(page, accept),
      review.then((r) => assert.equal(r.status(), 200)),
    ])
    assert.deepEqual(
      reviews.map(({ decision, version, reason }) => [decision, version, reason]),
      [['accept', 1, '已经核对这份报告']],
    )
    await until(
      () => sdk.getWork(work.id),
      (row) => row.resultVersion === 1,
      'browser releases a version',
    )
    assert.equal((await sdk.getResult(work.id, { version: 1 })).text, report.body)
    await panel.getByRole('link', { name: '已交付版本 1' }).waitFor()
    const externalDetail = (url) => url.pathname === externalPath
    await page.route(externalDetail, (route) => route.fulfill({ json: waitingForReview }), {
      times: 1,
    })
    const olderRead = page.waitForEvent('requestfinished', (r) => externalDetail(new URL(r.url())))
    await panel.getByRole('button', { name: '刷新原工作', exact: true }).click()
    const stale = await (await (await olderRead).response()).json()
    assert.equal(stale.state, 'awaiting-review')
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)),
        ),
    )
    assert.equal(
      await panel.getByRole('link', { name: '已交付版本 1' }).count(),
      1,
      'an older work detail must not remove an already confirmed delivery',
    )
    if (process.env.TELOA_TEST_CAPTURE_DIR)
      await panel.screenshot({
        path: join(process.env.TELOA_TEST_CAPTURE_DIR, 'external-work-detail.png'),
      })
    const phoneContext = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
      storageState: await page.context().storageState(),
    })
    const phone = await phoneContext.newPage()
    phone.on('pageerror', (e) => errors.push(e.message))
    await phone.goto(base + '/#tasks?item=' + task.id, { waitUntil: 'domcontentloaded' })
    const phonePanel = phone.getByRole('region', { name: '原 API 工作' })
    await phonePanel.getByText(work.id, { exact: true }).waitFor()
    await phonePanel.getByText('合成系统 · 第1轮 · 已交付', { exact: true }).waitFor()
    const version = phonePanel.getByRole('link', { name: '已交付版本 1' })
    await version.waitFor()
    assert.equal(
      await phonePanel.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.ownerDocument.documentElement.scrollWidth <= el.ownerDocument.defaultView.innerWidth,
      ),
      true,
    )
    if (process.env.TELOA_TEST_CAPTURE_DIR)
      await phonePanel.screenshot({
        path: join(process.env.TELOA_TEST_CAPTURE_DIR, 'external-work-detail-narrow.png'),
      })
    await version.click()
    await phone.getByText(report.body, { exact: true }).first().waitFor()
    await phone.goBack()
    const processLink = '#tasks?item=' + task.id + '&section=executions'
    await phonePanel.getByRole('link', { name: '查看本轮执行过程' }).click()
    await phone.waitForURL((url) => url.hash === processLink)
    await phone.reload()
    await phone.getByRole('region', { name: '执行过程' }).getByText('还没有执行记录。').waitFor()
    assert.equal(await phone.locator('[data-composer-input]').count(), 0)
    await phone.getByRole('link', { name: '返回任务' }).click()
    await phonePanel.getByText(work.id, { exact: true }).waitFor()
    await phoneContext.close()
    await panel.getByRole('link', { name: '已交付版本 1' }).click()
    await page.waitForURL((url) => url.hash.includes('report=1'))
    await page.getByText(report.body, { exact: true }).first().waitFor()
    await page.goBack()
    await panel.getByText(work.id, { exact: true }).waitFor()
    assert.equal(await panel.count(), 1)
    await panel.getByRole('link', { name: '查看本轮执行过程' }).click()
    await page.waitForURL((url) => url.hash === processLink)
    await page.getByRole('region', { name: '执行过程' }).getByText('还没有执行记录。').waitFor()
    assert.equal(await page.locator('[data-composer-input]').count(), 0)
    await page.goBack()
    const attempts = []
    await page.route('**/external/inputs', async (route) => {
      attempts.push(route.request().postDataJSON())
      if (attempts.length <= 2) {
        // The browser resolves the named HTTP origin. Playwright replays this one request from Node.
        const request = route.request()
        const accepted = await route.fetch({
          url: request.url().replace(base, server),
          headers: await request.allHeaders(),
        })
        assert.ok(
          accepted.ok(),
          'The platform must accept the original follow-up before losing its receipt',
        )
        if (attempts.length === 1) return route.abort('failed')
        const latest = (await accepted.json()).currentTaskId
        const otherRound = await json('GET', '/api/work/tasks/' + latest + '/external')
        return route.fulfill({ json: otherRound })
      }
      await route.continue()
    })
    const isFollowUp = (request) =>
      request.method() === 'POST' && request.url().endsWith('/' + task.id + '/external/inputs')
    const wrongTask = panel
      .getByRole('alert')
      .filter({ hasText: '收到的记录与当前选择不一致，请重试。' })
    await panel.getByLabel('继续原工作', { exact: true }).fill('再次核对第二项')
    await Promise.all([
      page.waitForEvent('requestfailed', isFollowUp),
      panel.getByRole('button', { name: '提交后续轮次' }).click(),
    ])
    const originalRead = Promise.withResolvers()
    const releaseRead = Promise.withResolvers()
    await page.route(externalDetail, async (route) => {
      originalRead.resolve()
      await releaseRead.promise
      await route.continue().catch(() => {})
    })
    const recovery = panel.getByRole('button', { name: '核对上次续办' })
    try {
      await page.reload()
      await originalRead.promise
      const pointerTrace = await recovery.evaluateHandle((button) => {
        const events = []
        const document = button.ownerDocument
        for (const type of [
          'pointerdown',
          'gotpointercapture',
          'pointermove',
          'pointerup',
          'lostpointercapture',
          'pointercancel',
          'click',
        ]) {
          document.addEventListener(
            type,
            (event) => {
              const hit = document.elementFromPoint(event.clientX, event.clientY)
              events.push({
                type,
                target: event.target?.tagName,
                hit: hit?.tagName,
                onButton: button.contains(event.target),
                buttonUnderPointer: button.contains(hit),
                captured: button.hasPointerCapture(event.pointerId),
                connected: button.isConnected,
                disabled: button.disabled,
                x: event.clientX,
                y: event.clientY,
              })
              if (events.length > 30) events.shift()
            },
            true,
          )
        }
        return events
      })
      const failedRequests = []
      const captureFailedRequest = (request) => {
        if (isFollowUp(request)) failedRequests.push(request.failure()?.errorText)
      }
      page.on('requestfailed', captureFailedRequest)
      let stage = 'press',
        movedByDetail = null
      try {
        const pressed = await pressMouseOn(page, recovery)
        let response
        try {
          stage = 'detail'
          releaseRead.resolve()
          await panel.getByText('当前查看第1轮的任务和成果。', { exact: true }).waitFor()
          stage = 'layout'
          movedByDetail = await recovery.evaluate((button, { clientX, clientY }) => {
            if (!button.contains(button.ownerDocument.elementFromPoint(clientX, clientY)))
              return true
            // Scroll anchoring can keep the button under the pointer despite the new rows.
            button.style.translate = 'calc(100% + 16px)'
            return false
          }, pressed)
          assert.equal(
            await recovery.evaluate(
              (button, { clientX, clientY }) =>
                button.contains(button.ownerDocument.elementFromPoint(clientX, clientY)),
              pressed,
            ),
            false,
          )
          stage = 'response'
          response = page.waitForResponse((value) => isFollowUp(value.request()))
          void response.catch(() => {})
        } finally {
          await page.mouse.up()
        }
        assert.ok((await response).ok())
      } catch (cause) {
        const pointer = await pointerTrace.jsonValue().catch(() => null)
        throw new Error(
          'Original follow-up recovery failed: ' +
            JSON.stringify({
              stage,
              movedByDetail,
              attempts: attempts.length,
              failedRequests,
              pointer,
            }),
          { cause },
        )
      } finally {
        page.off('requestfailed', captureFailedRequest)
        await pointerTrace.dispose()
      }
    } finally {
      releaseRead.resolve()
      await page.unroute(externalDetail)
    }
    await wrongTask.waitFor()
    assert.equal(await panel.getByLabel('上次续办输入').inputValue(), '再次核对第二项')
    const verified = page.waitForResponse((value) => isFollowUp(value.request()))
    await recovery.press('Enter')
    assert.equal((await (await verified).json()).taskId, task.id)
    await recovery.waitFor({ state: 'detached' })
    await panel.getByText('当前查看第1轮的任务和成果。', { exact: true }).waitFor()
    await panel.getByRole('link', { name: '打开最新轮次任务' }).click()
    await page.waitForURL((url) => url.hash.includes('item=') && !url.hash.includes(task.id))
    await panel.getByText(work.id, { exact: true }).waitFor()
    assert.equal(await panel.getByRole('link', { name: '已交付版本 1' }).count(), 0)

    const priorRound = await json('GET', externalPath)
    const secondTaskId = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('item')
    assert.equal(priorRound.currentTaskId, secondTaskId)
    const secondDetail = (url) => url.pathname === '/api/work/tasks/' + secondTaskId + '/external'
    const priorReport = panel.getByRole('link', { name: '已交付版本 1' })
    await page.route(secondDetail, (route) => route.fulfill({ json: priorRound }))
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await wrongTask.or(priorReport).waitFor()
      assert.equal(await priorReport.count(), 0, 'another round cannot supply this task’s report')
      assert.equal(await panel.getByText(work.id, { exact: true }).count(), 0)
      await wrongTask.waitFor()
    } finally {
      await page.unroute(secondDetail)
    }
    await panel.getByRole('button', { name: '重新读取' }).press('Enter')
    await panel.getByText(work.id, { exact: true }).waitFor()
    assert.equal(await priorReport.count(), 0)

    assert.deepEqual(attempts, Array(3).fill(attempts[0]))
    assert.equal((await sdk.getWork(work.id)).round, 2)
    assert.equal(
      (await json('GET', '/api/work/tasks?team=' + team.id)).items.filter(
        (v) => v.briefKind === 'external',
      ).length,
      2,
    )
    await open()
    await settings.getByRole('button', { name: '撤销', exact: true }).click()
    await settings.getByRole('button', { name: '确认撤销', exact: true }).click()
    await settings.getByText('已失效', { exact: true }).waitFor()
    await assert.rejects(sdk.getWork(work.id), (e) => e.status === 401)
    assert.deepEqual(errors, [])
  },
)
