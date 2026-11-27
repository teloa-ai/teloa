import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { canonicalJson, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'

test(
  'the builder finds the original draft after a lost create reply and retries an unreceived request with its original ID',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const team = await recordTeam(f.json, '仓库值班团队')
    const browser = await firefox.launch()
    f.closePeers(() => browser.close())
    const session = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1360, height: 900 },
    })
    assert.equal(
      (
        await session.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await session.newPage()
    page.setDefaultTimeout(10000)
    const root = '/api/resource-drafts',
      home = f.base + '/#business?section=builder&build=new&origin=home',
      market = home.replace('origin=home', 'origin=market')
    await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 30000 })
    const name = page.getByLabel('草稿名称', { exact: true })
    const target = page.locator('form').filter({ has: name }).getByRole('combobox')
    await name.fill('季度盘点  ')
    await target.selectOption(team.id)
    await page.goto(market)
    assert.equal(await name.inputValue(), '')
    await page.goto(home)
    await page.reload()
    assert.equal(await name.inputValue(), '季度盘点  ')
    assert.equal(await target.inputValue(), team.id)

    const received = []
    let delivery = 'lost-reply'
    await page.route('**' + root, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      received.push(route.request().postDataJSON())
      if (delivery === 'normal') return route.continue()
      if (delivery === 'lost-reply') assert.equal((await route.fetch()).status(), 200)
      await route.abort()
    })
    const create = page.getByRole('button', { name: '新建资源草稿', exact: true })
    const find = page.getByRole('button', { name: '查找原草稿', exact: true })
    await create.click()
    await page.getByRole('status').filter({ hasText: '尚未确认是否保存成功' }).waitFor()
    const input = received[0]
    const receiptPath = root + '/requests/' + input.requestId
    const recorded = await f.json('GET', receiptPath)
    assert.equal(recorded.requestId, input.requestId)
    assert.equal(recorded.digest, sha256(canonicalJson({ create: input })))
    const draftId = recorded.receipt.id
    assert.equal((await f.json('GET', root + '/' + draftId)).targetTeamId, team.id)
    assert.equal((await f.api('GET', receiptPath, undefined, '')).status, 401)
    assert.equal((await f.api('GET', receiptPath + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', root + '/requests/not-an-id')).status, 400)
    await f.json('PUT', root + '/' + draftId, {
      requestId: randomUUID(),
      expectedRevision: 1,
      title: '盘点修订稿',
      source: { kind: 'manual', document: '' },
    })
    await page.reload()
    const card = page.getByRole('article', { name: '查找原草稿' })
    await card.getByText('季度盘点', { exact: true }).waitFor()
    for (const [size, width, height] of [
      ['desktop', 1360, 900],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      const dimensions = await card.evaluate((el) => ({
        card: el.getBoundingClientRect().width,
        directory: el.closest('section').getBoundingClientRect().width,
      }))
      if (size === 'desktop') {
        assert.ok(
          dimensions.card < dimensions.directory * 0.55,
          'desktop recovery uses one of two card columns',
        )
      } else {
        assert.ok(
          dimensions.card > dimensions.directory * 0.9,
          'narrow recovery uses the full column',
        )
      }
      if (process.env.TELOA_UI_EVIDENCE)
        await card.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-builder-recovery-' + size + '.png'),
          animations: 'disabled',
        })
    }
    await page.route(
      '**' + receiptPath,
      (route) => route.fulfill({ json: { ...recorded, digest: 'a'.repeat(64) } }),
      { times: 1 },
    )
    await find.click()
    await page.getByRole('button', { name: '丢弃这条恢复记录' }).waitFor()
    assert.equal(new URL(page.url()).hash.includes('draft='), false)
    await find.focus()
    await find.press('Enter')
    await page.waitForURL((url) => url.hash.includes('draft=' + draftId))
    assert.equal(new URLSearchParams(page.url().split('?')[1]).get('team'), team.id)
    await page.getByText(/v2 · 编辑草案/).waitFor()
    assert.equal(received.length, 1)

    delivery = 'not-received'
    await page.goto(market)
    await name.fill('备用清单')
    await create.click()
    await page.getByRole('status').filter({ hasText: '尚未确认是否保存成功' }).waitFor()
    await page.reload()
    await find.click()
    await page.getByRole('alert').filter({ hasText: '平台暂未找到这次创建记录' }).waitFor()
    assert.equal((await f.api('GET', root + '/requests/' + received[1].requestId)).status, 404)
    assert.equal(received.length, 2)
    delivery = 'normal'
    await card.getByRole('button', { name: '重试', exact: true }).click()
    await page.waitForURL((url) => url.hash.includes('draft='))
    assert.deepEqual(received[2], received[1])
    const recovered = await f.json('GET', root + '/requests/' + received[1].requestId)
    assert.equal(new URLSearchParams(page.url().split('?')[1]).get('draft'), recovered.receipt.id)
    assert.deepEqual(
      (await f.json('GET', root)).items.map((row) => row.id).sort(),
      [draftId, recovered.receipt.id].sort(),
    )
    assert.equal((await f.json('GET', root + '/' + recovered.receipt.id)).targetTeamId, null)
  },
)
