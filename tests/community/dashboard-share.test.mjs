import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { canonicalJson, dashboardShareSnapshot } from '../../packages/teloa/protocol/lib/index.js'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { inventoryPackage, publishRecords, recordSource, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

function equipment(cards = 1) {
  const pkg = JSON.parse(inventoryPackage().document)
  const board = pkg.resources.find((resource) => resource.kind === 'dashboard')
  board.key = 'equipment-board-' + cards
  board.definition.cards = Array.from({ length: cards }, (_, index) => ({
    title: '设备清单 ' + (index + 1),
    display: 'count',
    view: 'warm',
  }))
  pkg.resources.push({
    kind: 'employee-template',
    source: pkg.source,
    version: pkg.version,
    key: 'observer',
    title: '设备观察员',
    description: '查看获准读数',
    dependencies: [],
    definition: { duties: '查看设备', scope: '设备', needsModel: false },
  })
  return { kind: 'file', document: JSON.stringify(pkg) }
}
function boardRoot(team) {
  return (
    '/api/teams/' +
    team.id +
    '/dashboards/' +
    team.resources.find((r) => r.resource.kind === 'dashboard').id
  )
}
function share(root, board, extra = {}) {
  const params = {
    boardDigest: sha256(canonicalJson(board)),
    through: board.through,
    rangeAt: '2026-11-25T00:00:00.000Z',
    ...extra,
  }
  return root + '/share?' + new URLSearchParams(params)
}

test('dashboard shares freeze every authorized row, bind the board digest and omit partial raw exports', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const a = await recordTeam(f.json, '设备甲', equipment(2)),
    b = await recordTeam(f.json, '设备乙', equipment(13))
  const feed = await recordSource(f.json, a, '设备来源')
  const facts = await publishRecords(
    f.ctx,
    f.json,
    a,
    feed,
    Array.from({ length: 39 }, (_, i) => ({
      externalId: 'item-' + i,
      fields: { code: '物件 ' + i, temperature: i === 38 ? 100 : 25 },
    })),
  )
  const root = boardRoot(a),
    board = await f.json('GET', root),
    url = share(root, board)
  const capture = dashboardShareSnapshot.parse(await f.json('GET', url))
  assert.equal(capture.teamId, a.id)
  const { digest, ...content } = capture
  assert.equal(digest, sha256(canonicalJson(content)))
  assert.equal(capture.raw.state, 'ready')
  assert.deepEqual(
    capture.raw.sections.map((section) => section.rows.length),
    [38, 38],
  )
  for (const section of capture.raw.sections) {
    assert.deepEqual(
      section.rows.map((row) => row.factId).sort(),
      facts
        .slice(0, 38)
        .map((row) => row.id)
        .sort(),
    )
    assert.deepEqual(section.columns, ['code', 'temperature'])
    assert.equal(
      section.rows.every((row) => Object.keys(row.fields).length === 2),
      true,
    )
  }
  assert.deepEqual(await f.json('GET', url), capture)
  assert.equal((await f.api('GET', url, undefined, '')).status, 401)
  assert.equal(
    (await f.api('GET', share(root, board, { boardDigest: '0'.repeat(64) }))).status,
    409,
  )
  assert.equal((await f.api('GET', share(root, board, { through: '0' }))).status, 409)
  assert.equal((await f.api('GET', share(root, board, { rangeAt: 'yesterday' }))).status, 400)
  assert.equal((await f.api('GET', url.replace('/teams/' + a.id, '/teams/' + b.id))).status, 404)
  assert.equal((await f.api('GET', url + '&asEmployee=' + b.employees[0].id)).status, 404)
  const employee = a.employees[0].id
  const limited = await f.json('GET', root + '?asEmployee=' + employee)
  assert.equal((await f.api('GET', url + '&asEmployee=' + employee)).status, 409)
  const personal = await f.json('GET', share(root, limited, { asEmployee: employee }))
  assert.equal(personal.employee, employee)
  assert.deepEqual(
    personal.raw.sections.map((s) => s.rows),
    [[], []],
  )
  assert.deepEqual(
    (await f.json('GET', share(boardRoot(b), await f.json('GET', boardRoot(b))))).raw,
    { state: 'limit' },
  )
})

test(
  'workbench exports the displayed PNG and safe CSV and recovers the exact group message after losing its receipt',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const a = await recordTeam(f.json, '值班组', equipment()),
      b = await recordTeam(f.json, '维护组', equipment())
    const feed = await recordSource(f.json, a, '温度')
    await publishRecords(f.ctx, f.json, a, feed, [
      { externalId: 'test-01', fields: { code: '=1+"2"', temperature: 25 } },
      { externalId: 'test-02', fields: { code: '仅此时的设备编号', temperature: 30 } },
    ])
    const newGroup = (name, employeeIds) =>
      f.json('POST', '/api/groups', { requestId: randomUUID(), name, employeeIds })
    const group = await newGroup('交班讨论', [a.employees[0].id, b.employees[0].id]),
      other = await newGroup('异组内部', [b.employees[0].id])
    const root = '/api/groups/' + group.id
    assert.deepEqual(
      (await f.json('GET', '/api/groups?team=' + a.id)).groups.map((g) => g.id),
      [group.id],
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    assert.equal(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await context.newPage()
    page.setDefaultTimeout(13000)
    const boardId = boardRoot(a).split('/').at(-1)
    const url = f.base + '/#business?team=' + a.id + '&section=dashboards&board=' + boardId
    await page.goto(url)
    const open = page.getByRole('button', { name: '分享看板', exact: true })
    const drawer = page.getByRole('dialog', { name: '分享看板' })
    await open.click()
    await drawer.getByRole('combobox', { name: '发到业务协作群' }).waitFor()
    await drawer.getByText(/值班组 · v1.0.0/).waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      const dir = process.env.TELOA_UI_EVIDENCE
      await mkdir(dir, { recursive: true })
      await drawer.screenshot({ path: resolve(dir, 'current-share-desktop.png') })
      await page.setViewportSize({ width: 390, height: 844 })
      await drawer.screenshot({ path: resolve(dir, 'current-share-narrow.png') })
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    const download = async (label) => {
      const [artifact] = await Promise.all([
        page.waitForEvent('download'),
        drawer.getByRole('button', { name: label }).click(),
      ]).catch(async (reason) => {
        throw new Error(label + ' ' + (await drawer.innerText()), { cause: reason })
      })
      assert.ok(artifact.suggestedFilename().includes(boardId))
      return readFile(await artifact.path())
    }
    const csv = await download('导出原始数据 CSV'),
      text = csv.toString('utf8')
    assert.equal(csv.subarray(0, 3).toString('hex'), 'efbbbf')
    assert.ok(
      text.includes('"\'=1+""2"""') &&
        text.includes('仅此时的设备编号') &&
        text.includes('record.fact'),
    )
    assert.equal(text.split('\r\n').length, 4)
    const png = await download('导出图片 PNG')
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.ok(png.readUInt32BE(16) >= 800 && png.readUInt32BE(20) > 120)
    const groupSelect = drawer.getByRole('combobox', { name: '发到业务协作群' })
    assert.equal(await groupSelect.getByRole('option', { name: '异组内部' }).count(), 0)
    await groupSelect.selectOption(group.id)
    await drawer.getByRole('combobox', { name: '发送内容' }).selectOption('both')
    await drawer.getByRole('button', { name: '关闭', exact: true }).click()
    assert.equal((await f.json('GET', root + '/messages')).messages.length, 0)
    await open.click()
    assert.equal(await groupSelect.inputValue(), group.id)
    assert.equal(await drawer.getByRole('combobox', { name: '发送内容' }).inputValue(), 'both')
    const tickets = []
    await page.route('**' + root + '/file-uploads', async (route) => {
      const input = route.request().postDataJSON()
      tickets.push(input)
      if (tickets.length === 1) {
        const accepted = await route.fetch()
        assert.equal(accepted.status(), 200)
        return route.abort('failed')
      }
      return route.continue()
    })
    await drawer.getByRole('button', { name: '确认发送' }).click()
    await drawer
      .getByRole('alert')
      .filter({ hasText: /操作未完成/ })
      .waitFor()
    assert.equal((await f.json('GET', root + '/messages')).messages.length, 0)
    const posts = []
    let releaseReceipt = false
    await page.route('**' + root + '/message-requests/*', (route) =>
      releaseReceipt ? route.continue() : route.abort('failed'),
    )
    await page.route('**' + root + '/messages', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      posts.push(route.request().postDataJSON())
      const result = await route.fetch()
      assert.equal(result.status(), 200)
      await route.abort('failed')
    })
    const writeLost = page.waitForEvent('requestfailed', {
      predicate: (request) =>
        request.method() === 'POST' && new URL(request.url()).pathname === root + '/messages',
    })
    await Promise.all([writeLost, drawer.getByRole('button', { name: '确认发送' }).click()]).catch(
      async (reason) => {
        throw new Error(
          'Dashboard send: ' +
            posts.length +
            ' message requests, ' +
            tickets.length +
            ' file reservations. ' +
            (await drawer.textContent({ timeout: 1000 }).catch(() => '(drawer closed)')),
          { cause: reason },
        )
      },
    )
    releaseReceipt = true
    await page.reload()
    await open.click()
    await drawer.getByText('已发送到所选协作群。', { exact: true }).waitFor()
    assert.equal(posts.length, 1)
    assert.equal(tickets.length, 3)
    assert.deepEqual(tickets[0], tickets[1])
    const sent = (await f.json('GET', root + '/messages')).messages
    assert.equal(sent.length, 1)
    assert.equal(sent[0].files.length, 2)
    const data = sent[0].files.find((file) => file.mediaType === 'text/csv')
    assert.equal(data.digest, sha256(csv))
    assert.deepEqual(
      Buffer.from(
        await (await f.api('GET', root + '/files/' + data.id + '/content')).arrayBuffer(),
      ),
      csv,
    )
    const member = b.employees[0].id,
      file = root + '/files/' + data.id
    assert.equal((await f.api('GET', file + '/content?asEmployee=' + member)).status, 404)
    await f.json('PUT', file + '/grants/' + member, { expectedRevision: 0, active: true })
    assert.deepEqual(
      Buffer.from(await (await f.api('GET', file + '/content?asEmployee=' + member)).arrayBuffer()),
      csv,
    )
    assert.equal((await f.api('GET', boardRoot(a) + '?asEmployee=' + member)).status, 404)
    assert.equal(
      (await f.api('GET', '/api/groups/' + other.id + '/message-requests/' + posts[0].requestId))
        .status,
      404,
    )
    await drawer.getByRole('button', { name: '关闭', exact: true }).click()
    await open.click()
    await groupSelect.selectOption(group.id)
    await drawer.getByRole('combobox', { name: '发送内容' }).selectOption('csv')
    await page.unroute('**' + root + '/messages')
    const missing = []
    await page.route('**' + root + '/messages', (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      missing.push(route.request().postDataJSON())
      return missing.length === 1 ? route.abort('failed') : route.continue()
    })
    await Promise.all([
      page.waitForEvent('requestfailed', {
        predicate: (r) => r.method() === 'POST' && new URL(r.url()).pathname === root + '/messages',
      }),
      drawer.getByRole('button', { name: '确认发送' }).click(),
    ])
    await page.reload()
    const checked = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === root + '/message-requests/' + missing[0].requestId &&
        r.status() === 404,
    )
    await open.click()
    await checked
    assert.equal(missing.length, 1)
    assert.equal((await f.json('GET', root + '/messages')).messages.length, 1)
    const accepted = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === root + '/messages' &&
        r.request().method() === 'POST' &&
        r.ok(),
    )
    await drawer.getByRole('button', { name: '核对并继续原发送' }).click()
    await accepted
    assert.deepEqual(missing[0], missing[1])
    const before = await f.json('GET', root)
    await f.json('POST', root + '/changes', {
      requestId: randomUUID(),
      expectedRevision: before.revision,
      change: { kind: 'member', employeeId: a.employees[0].id, active: false },
    })
    const command = { ...posts[0], requestId: randomUUID() }
    assert.equal((await f.api('POST', root + '/messages', command)).status, 409)
    assert.deepEqual((await f.json('GET', '/api/groups?team=' + a.id)).groups, [])
    assert.equal((await f.json('GET', root + '/messages')).messages.length, 2)
    assert.equal((await f.json('POST', root + '/messages', posts[0])).id, sent[0].id)
    await page.goto(url + '&employee=' + a.employees[0].id)
    await open.click()
    await drawer.getByRole('button', { name: '导出原始数据 CSV' }).waitFor()
    assert.equal(await drawer.getByRole('combobox', { name: '发到业务协作群' }).count(), 0)
  },
)
