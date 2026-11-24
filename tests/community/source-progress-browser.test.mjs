import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { publishRecords, recordSource, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'a source bookmark follows its team and rule through archive, owner pause, restore and creation',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, json } = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    let reads = 0
    const remote = createServer((_req, res) => {
      reads++
      res.writeHead(503).end()
    }).listen(0, '127.0.0.1')
    await once(remote, 'listening')
    t.after(() => new Promise((done) => remote.close(done)))
    const endpoint = 'http://127.0.0.1:' + remote.address().port + '/history'
    const a = await recordTeam(json, '简报编辑组'),
      b = await recordTeam(json, '简报复核组')
    const source = await recordSource(json, a, '同名历史来源', endpoint)
    const other = await recordSource(json, b, '同名历史来源', endpoint)
    const rule = (team, instance) =>
      '/api/teams/' + team.id + '/sources/' + instance.id + '/rules/' + instance.ruleId
    const current = () => json('GET', rule(a, source) + '/progress')
    await publishRecords(ctx, json, a, source, [
      { externalId: 'entry', fields: { title: '样本一', severity: 'low', status: 'open' } },
    ])
    const schedule = await json('PUT', rule(a, source) + '/schedule', {
      enabled: true,
      everySeconds: 120,
      expectedRevision: 0,
    })
    const lifecycle = (action, revision) =>
      json('POST', '/api/teams/' + a.id + '/lifecycle', {
        action,
        expectedRevision: revision,
        requestId: randomUUID(),
      })
    const control = async (action) => {
      const path = '/api/background-control'
      const previous = await json('GET', path)
      return json('POST', path, {
        action,
        expectedVersion: previous.version,
        requestId: randomUUID(),
      })
    }
    await lifecycle('archive', 0)
    assert.equal(
      await ctx.sourceCollection.schedules.fire(
        source.ruleId,
        schedule.revision,
        'archived-source',
        randomUUID(),
      ),
      'skipped',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 850 } })
    page.setDefaultTimeout(10000)
    await page.request.post(base + '/api/session/login', { data: { password: 'synthetic owner' } })
    const url = (values) => base + '/#business?' + new URLSearchParams(values)
    const locationIds = () => {
      const p = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
      return ['team', 'source', 'rule'].map((key) => p.get(key))
    }
    const sources = page.getByRole('region', { name: '当前业务的数据来源概览', exact: true })
    const cadence = page
      .getByRole('region', { name: '此来源的周期同步', exact: true })
      .getByRole('status')
    const button = () => sources.getByRole('button', { name: /同名历史来源/ })
    const run = page.getByRole('button', { name: '立即同步', exact: true })
    const archived = /规则已启用，团队归档期间暂停采集/
    async function capture(file) {
      const dir = process.env.TELOA_SOURCE_STATUS_SCREEN
      if (!dir) return
      await mkdir(dir, { recursive: true })
      await page
        .getByRole('region', { name: '同名历史来源', exact: true })
        .screenshot({ path: resolve(dir, file), animations: 'disabled' })
    }
    await page.goto(url({ team: a.id, section: 'sources', archived: 'yes' }))
    await button().click()
    await cadence.getByText(archived).waitFor()
    assert.equal(await run.isDisabled(), true)
    assert.equal(await button().getAttribute('aria-pressed'), 'true')
    assert.deepEqual(locationIds(), [a.id, source.id, source.ruleId])
    assert.equal((await current()).workspacePaused, false)
    await capture('current-archived-source.png')
    const bookmark = page.url()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await cadence.getByText(archived).waitFor()
    const foreignReads = []
    const track = (req) => {
      if (req.url().includes('/api/teams/' + b.id + '/sources/') && req.url().endsWith('/progress'))
        foreignReads.push(req.url())
    }
    page.on('request', track)
    await page.goto(url({ team: b.id, section: 'sources', source: source.id, rule: source.ruleId }))
    await page.getByText('此团队中没有可打开的这条来源规则。', { exact: true }).waitFor()
    assert.equal(await cadence.count(), 0)
    assert.deepEqual(foreignReads, [])
    page.off('request', track)
    await button().click()
    await cadence.getByText(/周期已暂停/).waitFor()
    assert.deepEqual(locationIds(), [b.id, other.id, other.ruleId])
    await page.goBack()
    await page.getByText('此团队中没有可打开的这条来源规则。', { exact: true }).waitFor()
    await page.goBack()
    await cadence.getByText(archived).waitFor()
    assert.equal(page.url(), bookmark)

    await lifecycle('restore', 1)
    await control('pause')
    await page.goto(url({ team: a.id, section: 'sources', source: source.id, rule: source.ruleId }))
    await cadence.getByText(/规则已启用，业务持续运行已暂停/).waitFor()
    assert.equal(await run.isEnabled(), true)
    const paused = await current()
    assert.equal(paused.workspacePaused, true)
    assert.equal(paused.schedule.revision, schedule.revision)
    assert.equal(paused.rule.cursor, 'end')
    await capture('current-paused-source.png')
    await control('resume')
    await until(
      () => cadence.textContent(),
      (label) => label && !label.includes('已暂停') && !label.includes('归档期间'),
      'source schedule resumes',
    )
    assert.equal((await current()).lastTick.reason, 'team_archived')
    await page.getByText('去连接这个来源', { exact: true }).click()
    const form = page.locator('form').filter({ has: page.locator('input[name="name"]') })
    await form.locator('input[name="name"]').fill('单独核对的来源')
    await form.locator('select[name="connection"]').selectOption(source.connectionId)
    await form.locator('select[name="collector"]').selectOption(source.collectorId)
    const createdResponse = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === '/api/teams/' + a.id + '/sources',
    )
    await form.getByRole('button', { name: '添加来源', exact: true }).click()
    const receipt = await createdResponse
    assert.ok(receipt.ok())
    const created = await receipt.json()
    await page.getByRole('region', { name: '单独核对的来源', exact: true }).waitFor()
    assert.deepEqual(locationIds(), [a.id, created.id, created.ruleId])
    await cadence.getByText(/周期已暂停/).waitFor()
    assert.equal((await json('GET', rule(a, created) + '/progress')).schedule, null)
    assert.equal((await current()).schedule.revision, schedule.revision)
    assert.equal(reads, 0)
  },
)
