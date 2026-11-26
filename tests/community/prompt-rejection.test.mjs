import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'the composer anchors a rejected prompt to its own draft and reconciles a lost receipt separately',
  { timeout: 100000 },
  async (t) => {
    const f = await pairedEnvironments(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    await context.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    const endpoint = f.base + f.root + '/messages'
    await page.goto(f.base + '/#conversation=' + f.conversation.id, {
      waitUntil: 'domcontentloaded',
    })
    await page.locator('[data-conversation-place]').waitFor()
    const composer = page.locator('[data-composer-input]')
    const send = page.getByRole('button', { name: '发送消息', exact: true })
    const notice = page.getByRole('alert').filter({ hasText: '请核对当前团队和目录' })
    const history = async (draft) =>
      (await f.json('GET', f.root + '/messages')).messages.filter(
        (row) => row.role === 'user' && row.body === draft,
      )
    let attempted, mode, pausedRejection
    await page.route(endpoint, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const request = route.request().postDataJSON()
      if (mode === 'lose-receipt') {
        mode = undefined
        const response = await route.fetch()
        assert.ok(response.ok())
        attempted = request
        return route.abort('failed')
      }
      if (mode) {
        const target = mode
        mode = undefined
        await f.json('POST', f.root + '/context', {
          requestId: randomUUID(),
          expectedRevision: request.contextRevision,
          change: { kind: 'environment', environmentId: target },
        })
        attempted = request
        if (pausedRejection) {
          const response = await route.fetch()
          pausedRejection.seen.resolve(await response.json())
          await pausedRejection.release.promise
          return route.fulfill({ response })
        }
      }
      return route.continue()
    })
    for (const [width, target] of [
      [1366, f.container.id],
      [390, f.personal.id],
    ]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      const draft = '核对环境 ' + width
      mode = target
      await composer.fill(draft)
      const rejected = page.waitForResponse(
        (r) => r.url() === endpoint && r.request().method() === 'POST',
      )
      await send.click()
      const response = await rejected
      assert.equal(response.status(), 409)
      assert.equal((await response.json()).error, 'context_revision_changed')
      await notice.waitFor()
      assert.ok(await notice.locator('svg').count())
      const placement = await notice.evaluate((el) => {
        const card = globalThis.document
          .querySelector('[data-composer-card]')
          .getBoundingClientRect()
        return [
          Number.parseFloat(el.style.left),
          card.left + card.width / 2,
          globalThis.getComputedStyle(el).borderRadius,
        ]
      })
      assert.ok(Math.abs(placement[0] - placement[1]) < 2)
      assert.equal(placement[2], '16px')
      if (process.env.TELOA_UI_EVIDENCE) {
        const directory = process.env.TELOA_UI_EVIDENCE
        await mkdir(directory, { recursive: true })
        await notice.screenshot({ path: join(directory, 'current-rejection-' + width + '.png') })
        const bounds = await notice.boundingBox()
        const anchor = await page.locator('[data-composer-card]').boundingBox()
        const appearance = await notice.evaluate((el) => {
          const style = globalThis.getComputedStyle(el)
          return { font: style.font, radius: style.borderRadius, background: style.backgroundColor }
        })
        await writeFile(
          join(directory, 'prompt-rejection-' + width + '.json'),
          JSON.stringify({ width, text: await notice.innerText(), bounds, anchor, appearance }),
        )
      }
      assert.equal(await composer.innerText(), draft)
      assert.deepEqual(await history(draft), [])
      const missing = await f.api('GET', f.root + '/message-requests/' + attempted.requestId)
      assert.equal(missing.status, 404)
      await notice.waitFor({ state: 'hidden' })
      const renewed = page.waitForRequest((r) => r.url() === endpoint && r.method() === 'POST')
      await send.click()
      const reviewed = (await renewed).postDataJSON()
      assert.notEqual(reviewed.requestId, attempted.requestId)
      assert.ok(reviewed.contextRevision > attempted.contextRevision)
      await until(
        () => history(draft),
        (rows) => rows.length === 1,
        'reviewed draft explicitly sent once',
      )
      await page.waitForFunction(
        () => !globalThis.document.querySelector('[data-composer-input]').textContent.trim(),
      )
    }
    const unconfirmed = '只核对这一次发送'
    mode = 'lose-receipt'
    await composer.fill(unconfirmed)
    await send.click()
    await page.getByRole('status').filter({ hasText: '请刷新原对话核对回执' }).waitFor()
    assert.equal(await notice.count(), 0)
    assert.equal(await composer.innerText(), unconfirmed)
    assert.equal((await history(unconfirmed)).length, 1)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('log').getByText(unconfirmed, { exact: true }).waitFor()
    await page.waitForFunction(
      () => globalThis.document.querySelector('[data-composer-input]')?.textContent === '',
    )
    assert.equal((await history(unconfirmed)).length, 1)
    const other = await f.json('POST', '/conversations', {})
    pausedRejection = { seen: Promise.withResolvers(), release: Promise.withResolvers() }
    mode = f.container.id
    try {
      await composer.fill('留在原会话的草稿')
      await send.click()
      assert.equal((await pausedRejection.seen.promise).error, 'context_revision_changed')
      await page.evaluate((other) => {
        globalThis.location.hash = 'conversation=' + other
      }, other.id)
      await page.locator('[data-conversation-session="' + other.id + '"]').waitFor()
      const delivered = page.waitForResponse(
        (res) => res.url() === endpoint && res.status() === 409,
      )
      pausedRejection.release.resolve()
      await delivered
      await composer.fill('这是另一份草稿')
      assert.equal(await notice.count(), 0)
      assert.deepEqual(await history('留在原会话的草稿'), [])
    } finally {
      pausedRejection.release.resolve()
    }
  },
)
