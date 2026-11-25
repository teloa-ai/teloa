import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { defaultPresentation } from '../../packages/teloa/protocol/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { inventoryPackage, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

const history = (team) => '/api/teams/' + team.id + '/configuration-history'
const boardOf = (team) => team.resources.find((r) => r.resource.kind === 'dashboard')
const edition = (board, revision) => 'presentation.' + board.id + '.' + revision
const cards = (title) => ({ kind: 'dashboard', cards: [{ title, view: 'warm', display: 'table' }] })
async function saveDisplay(f, team, expectedRevision, settings) {
  const path = '/api/teams/' + team.id + '/resources/' + boardOf(team).id + '/presentation'
  const body = { expectedRevision, settings }
  const { previewDigest } = await f.json('POST', path + '/preview', body)
  return f.json('PUT', path, { ...body, previewDigest, requestId: randomUUID() })
}

test(
  'team history pins package selections, records actual reuse and compares the saved display against the latest revision',
  { timeout: 110000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const source = inventoryPackage()
    const a = await recordTeam(f.json, '设备清单', source),
      b = await recordTeam(f.json, '另一团队', source)
    const path = history(a),
      board = boardOf(a)
    const general = (await f.json('GET', '/api/teams')).teams.find((i) => i.isGeneral)
    assert.deepEqual(await f.json('GET', history(general)), { items: [], next: null, total: 0 })
    const { package: examplePackage } = (await f.json('GET', '/api/team-examples')).examples[0]
    const example = await f.json('POST', '/api/team-examples', {
      requestId: randomUUID(),
      package: examplePackage,
    })
    assert.equal((await f.api('GET', history({ id: example.teamId }))).status, 409)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', history({ id: randomUUID() }))).status, 404)
    const [initial] = (await f.json('GET', path)).items
    const fixed = await f.json('GET', path + '/' + initial.id)
    assert.equal(fixed.complete, true)
    assert.ok(fixed.resources.every((r) => r.added))
    assert.equal(fixed.resources.length, 5)
    assert.deepEqual(
      fixed.resources.find((r) => r.key === board.resource.key).dependencies,
      board.resource.dependencies,
    )
    const target = {
      mode: 'add-resources',
      teamId: a.id,
      selected: [
        {
          source: board.resource.source,
          kind: board.resource.kind,
          key: board.resource.key,
          version: board.resource.version,
        },
      ],
    }
    const { digest } = await f.json('POST', '/api/team-preparations/preview', { source, target })
    const body = { source, target, digest, requestId: randomUUID() }
    const [first, again] = await Promise.all([
      f.json('POST', '/api/team-preparations', body),
      f.json('POST', '/api/team-preparations', body),
    ])
    assert.equal(first.id, again.id)
    const reuseId = 'adoption.' + first.id,
      reuse = await f.json('GET', path + '/' + reuseId)
    assert.equal(reuse.complete, true)
    assert.deepEqual(reuse.resources.map((r) => r.kind).sort(), [
      'business-view',
      'dashboard',
      'record-type',
    ])
    assert.ok(reuse.resources.every((r) => !r.added))
    assert.equal((await f.json('GET', path)).total, 2)
    await f.ctx.database.pool.query(
      'UPDATE team_preparations SET resource_receipt=NULL WHERE id=$1',
      [first.id],
    )
    const older = await f.json('GET', path + '/' + reuseId)
    assert.equal(older.complete, false)
    assert.deepEqual(older.resources, [])
    for (let i = 1; i <= 22; i++) await saveDisplay(f, a, i - 1, cards('显示 ' + i))
    const firstEdition = edition(board, 1)
    const review = await f.json('GET', path + '/' + firstEdition)
    assert.deepEqual(review.selected, { revision: 1, settings: cards('显示 1') })
    assert.deepEqual(review.current, { revision: 22, settings: cards('显示 22') })
    assert.equal(review.matches, false)
    await saveDisplay(f, a, 22, cards('显示 1'))
    assert.equal((await f.json('GET', path + '/' + firstEdition)).matches, true)
    await saveDisplay(f, a, 23, null)
    assert.deepEqual((await f.json('GET', path + '/' + firstEdition)).current, {
      revision: 24,
      settings: defaultPresentation(board.resource),
    })
    const firstSaved = await f.api('GET', path + '/' + firstEdition)
    assert.equal(firstSaved.headers.get('cache-control'), 'no-store')
    for (const key of [reuseId, firstEdition]) {
      assert.equal((await f.api('GET', history(b) + '/' + key)).status, 404)
      assert.equal((await f.api('GET', history(b) + '?before=' + key)).status, 404)
      assert.equal(
        (await f.api('GET', path + '/' + key + '?asEmployee=' + randomUUID())).status,
        403,
      )
    }
    for (const key of ['bad', edition(board, 0), edition(board, '01'), edition(board, 2147483648)])
      assert.equal((await f.api('GET', path + '?before=' + key)).status, 400)
    // PostgreSQL retains finer timestamps than Date. Include true ties and two rows in the same millisecond.
    await f.ctx.database.pool.query(
      `UPDATE team_resource_presentations SET created_at=CASE WHEN revision%2=0
    THEN '2026-01-01T00:00:00.123456Z'::timestamptz ELSE '2026-01-01T00:00:00.123457Z'::timestamptz END WHERE resource_id=$1`,
      [board.id],
    )
    const one = await f.json('GET', path)
    assert.equal(one.items.length, 20)
    assert.equal(one.total, 26)
    assert.equal(one.next, one.items.at(-1).id)
    await saveDisplay(f, a, 24, cards('新增一版'))
    const two = await f.json('GET', path + '?before=' + one.next)
    assert.equal(two.next, null)
    assert.equal(two.total, 27)
    assert.equal(two.items.length, 6)
    const keys = new Set([...one.items, ...two.items].map((i) => i.id))
    assert.equal(keys.size, 26)
    for (let i = 1; i <= 24; i++) assert.ok(keys.has(edition(board, i)))
    assert.ok(!keys.has(edition(board, 25)))
    assert.deepEqual(await f.json('GET', path + '/' + initial.id), fixed)
  },
)

test(
  'the original team history drawer reloads a fixed comparison, closes by keyboard and discards old-team responses',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const source = inventoryPackage(),
      a = await recordTeam(f.json, '设备清单', source),
      b = await recordTeam(f.json, '另一团队', source)
    await saveDisplay(f, a, 0, cards('显示一'))
    await saveDisplay(f, a, 1, cards('显示二'))
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const writes = [],
      reads = []
    page.on('request', (r) => {
      if (r.url().includes('/configuration-history')) reads.push(r.url())
      if (r.url().includes('/api/teams/') && r.method() !== 'GET') writes.push(r.url())
    })
    const root = (team) => f.base + '/#business?team=' + team.id
    await page.goto(root(a))
    await page.getByRole('button', { name: '团队配置历史', exact: true }).waitFor()
    assert.deepEqual(reads, [])
    await page.getByRole('button', { name: '团队配置历史', exact: true }).click()
    const drawer = page.getByRole('dialog', { name: '团队配置历史', exact: true })
    await drawer.getByRole('button', { name: /设备看板 · v1/ }).click()
    const comparison = drawer.locator('[data-configuration-entry]')
    await comparison.getByText('查看配置差异', { exact: true }).click()
    await comparison.getByRole('heading', { name: '所选历史配置 · v1' }).waitFor()
    assert.match(await comparison.locator('pre').nth(0).textContent(), /显示二/)
    assert.match(await comparison.locator('pre').nth(1).textContent(), /显示一/)
    if (process.env.TELOA_TEAM_HISTORY_SCREEN) {
      await mkdir(process.env.TELOA_TEAM_HISTORY_SCREEN, { recursive: true })
      for (const [device, width, height] of [
        ['desktop', 1280, 880],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await drawer.screenshot({
          path: resolve(
            process.env.TELOA_TEAM_HISTORY_SCREEN,
            'current-team-configuration-' + device + '.png',
          ),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1280, height: 880 })
    }
    await page.reload()
    await comparison.getByText('查看配置差异', { exact: true }).waitFor()
    await saveDisplay(f, a, 2, cards('显示三'))
    await comparison.getByRole('button').click()
    await comparison.getByText('查看配置差异', { exact: true }).click()
    await comparison.getByRole('heading', { name: '当前配置 · v3' }).waitFor()
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'detached' })
    const path = history(a) + '/' + edition(boardOf(a), 1)
    const gate = f.holdNextResponse('GET', path)
    try {
      await page.goto(
        root(a) + '&history=configuration&configurationEntry=' + edition(boardOf(a), 1),
      )
      assert.equal(await gate.received, 200)
      await page.goto(root(b) + '&history=configuration')
      await drawer.getByRole('button', { name: /采用业务包/ }).click()
      await drawer.getByText('业务包组成 · 5', { exact: true }).waitFor()
      assert.equal(await drawer.locator('pre').count(), 0)
      await until(gate.wasCancelled, Boolean, 'old team history aborted')
    } finally {
      gate.release()
    }
    assert.deepEqual(writes, [])
  },
)
