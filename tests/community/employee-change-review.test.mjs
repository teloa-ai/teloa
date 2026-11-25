import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pressMouseOn } from './pointer-fixture.mjs'
import { firefox } from 'playwright'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { answer } from './model-response.mjs'
import { changeFixture } from './background/record-change-fixture.mjs'

test(
  'a signed team Node prepares two local corrections; report acceptance and adoption are independent through the original review drawer',
  { timeout: 130000 },
  async (t) => {
    const x = await changeFixture(t),
      { f, a, b } = x,
      errors = []
    const proposal = x.draft('check', '两条巡检更正', [
      [a, '第一条已核实'],
      [b, '第二条已核实'],
    ])
    let basis,
      first,
      pending,
      count = 0
    function tool({ kind, ...args }) {
      return { tool: 'teloa_record_change_' + kind, args }
    }
    const server = createServer(async (req, res) => {
      try {
        const parts = []
        for await (const part of req) parts.push(part)
        const body = JSON.parse(Buffer.concat(parts).toString('utf8')),
          names = body.tools.map((t) => t.function.name)
        assert.ok(
          names.includes('teloa_record_change_prepare') &&
            names.includes('teloa_record_change_submit') &&
            !names.includes('teloa_record_enter'),
        )
        const message = body.messages.filter((m) => m.role === 'tool').at(-1)?.content
        let next
        switch (count++) {
          case 0:
            assert.ok(
              JSON.stringify(body.messages).includes(a.factId) &&
                JSON.stringify(body.messages).includes(b.factId),
            )
            next = tool(proposal)
            break
          case 1:
            first = JSON.parse(message)
            assert.equal(first.state, 'draft')
            assert.equal((await f.json('GET', x.changes + '/' + first.changeId)).edits.length, 2)
            assert.equal(
              (await f.json('GET', '/workbench/attention')).items.some(
                (i) => i.sourceId === first.changeId,
              ),
              false,
            )
            next = tool(proposal)
            break
          case 2:
            assert.deepEqual(JSON.parse(message), first)
            next = tool(x.submit(first))
            break
          case 3:
            pending = JSON.parse(message)
            assert.equal(pending.state, 'submitted')
            next = x.report(basis)
            break
          default:
            throw Error('Unexpected model turn')
        }
        answer(res, body.model, next)
      } catch (e) {
        errors.push(e)
        res.writeHead(400).end()
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const home = await mkdtemp(join(tmpdir(), 'teloa-local-changes-'))
    let browser
    x.dispose(async () => {
      await browser?.close()
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      await rm(home, { recursive: true, force: true })
    })
    const { task, path } = await x.start(
      (b) => {
        basis = b
        return createDshDriver({
          home,
          workspace: home,
          modelKey: () => {
            throw Error('Unexpected private model')
          },
        })
      },
      {
        provider: 'openai-compatible',
        model: 'fixture',
        url: 'http://127.0.0.1:' + server.address().port + '/v1',
        secret: { mode: 'none' },
      },
    )
    const reports = await x.waitReport(path, errors)
    assert.equal(count, 4)
    const report = reports.versions[0]
    await f.json('POST', path + '/delivery/commands', {
      requestId: randomUUID(),
      action: 'review',
      decision: 'accept',
      reportId: report.id,
      version: report.version,
      reason: '已核对报告。',
    })
    const url = x.changes + '/' + pending.changeId
    assert.equal((await f.json('GET', url)).state, 'submitted')
    assert.equal((await x.read(a.recordId)).current.version, 1)
    assert.equal((await x.read(b.recordId)).current.version, 1)
    assert.equal(
      (await f.api('GET', '/api/teams/' + x.other.id + '/record-changes/' + pending.changeId))
        .status,
      404,
    )
    assert.equal(
      (
        await f.api(
          'POST',
          url + '/decisions?asEmployee=' + x.employee.id,
          x.decision(pending, 'adopt'),
        )
      ).status,
      403,
    )
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1180, height: 850 } })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    await page.goto(f.base + '/#attention')
    const jump = page.getByRole('link', { name: /两条巡检更正/ }).first()
    await jump.click()
    const drawer = page.locator('[data-record-change="' + pending.changeId + '"]')
    await drawer.getByRole('heading', { name: '两条巡检更正' }).waitFor()
    assert.equal(await drawer.locator('[data-change-record]').count(), 2)
    assert.equal(
      await drawer
        .locator('[data-change-record="' + a.recordId + '"]')
        .getByText('第一条已核实', { exact: true })
        .count(),
      1,
    )
    await page.goto(f.base + '/#attention')
    await page.locator('[data-attention-id="' + pending.changeId + '"] button').click()
    await drawer.getByRole('heading', { name: '两条巡检更正' }).waitFor()
    assert.ok(new URL(page.url()).hash.startsWith('#attention?'))
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await writeFile(
        join(process.env.TELOA_UI_EVIDENCE, 'synthetic-preview.json'),
        JSON.stringify(await f.json('GET', url)),
      )
      for (const [name, width] of [
        ['desktop', 1280],
        ['narrow', 390],
      ]) {
        await page.setViewportSize({ width, height: 850 })
        await page.getByRole('dialog', { name: '审阅修改' }).screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-record-changes-' + name + '.png'),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1180, height: 850 })
    }
    const posted = []
    await page.route('**' + url + '/decisions', async (route) => {
      posted.push(route.request().postDataJSON())
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      if (posted.length === 1)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'receipt_unavailable' }),
        })
      return route.fulfill({ response })
    })
    await drawer.getByRole('button', { name: '采用这份修改', exact: true }).click()
    await drawer.getByText('receipt_unavailable', { exact: true }).waitFor()
    await page.reload()
    const retry = drawer.getByRole('button', { name: '重试原操作', exact: true })
    const [replayed] = await Promise.all([
      page.waitForResponse(
        (r) => new URL(r.url()).pathname === url + '/decisions' && r.request().method() === 'POST',
      ),
      retry.click(),
    ])
    assert.equal(replayed.status(), 200)
    await retry.waitFor({ state: 'hidden' })
    await drawer.getByRole('status').filter({ hasText: '已采用' }).waitFor()
    assert.equal(posted.length, 2)
    assert.deepEqual(posted[1], posted[0])
    await page.goto(f.base + '/#business?team=' + x.team.id + '&section=data')
    const list = page.locator('[data-record-change-list="' + x.team.id + '"]')
    await list.first().waitFor()
    // Both teams have the same page sections. A previous team's controls must be removed.
    await page.goto(f.base + '/#business?team=' + x.other.id + '&section=data')
    const foreignList = page.locator('[data-record-change-list="' + x.other.id + '"]')
    await foreignList.first().waitFor()
    assert.equal(await list.count(), 0)
    await page.goto(f.base + '/#business?team=' + x.team.id + '&section=data')
    await list.first().waitFor()
    assert.equal(await foreignList.count(), 0)
    assert.equal(await list.count(), 1)
    const history = list.getByRole('button', { name: '已处理历史' })
    await page.setViewportSize({ width: 900, height: 850 })
    const beforePress = await pressMouseOn(page, history)
    try {
      await page.setViewportSize({ width: 1180, height: 850 })
      await page.waitForFunction(
        ({ team, previous }) => {
          const button = globalThis.document.querySelector(
            '[data-record-change-list="' + team + '"] header button',
          )
          if (!button) return false
          const now = button.getBoundingClientRect()
          return Math.abs(now.left - previous.x) > 55 || Math.abs(now.top - previous.y) > 55
        },
        { team: x.team.id, previous: beforePress },
        { timeout: 5000 },
      )
    } finally {
      await page.mouse.up()
    }
    await list.getByRole('button', { name: '待处理修改' }).waitFor({ timeout: 6000 })
    await list.getByRole('button', { name: /两条巡检更正/ }).click()
    await drawer.getByRole('status').filter({ hasText: '已采用' }).waitFor()
    assert.deepEqual(
      (await f.json('GET', x.changes + '?history=yes&fact=' + a.factId)).items.map((i) => i.id),
      [pending.changeId],
    )
    assert.equal(
      (await f.json('GET', x.changes + '?history=yes&fact=' + x.foreign.factId)).total,
      0,
    )
    const final = await f.json('GET', url)
    assert.equal(final.employeeId, x.employee.id)
    assert.equal(final.taskId, task)
    assert.equal(final.state, 'adopted')
    assert.equal(final.results.length, 2)
    for (const [original, title] of [
      [a, '第一条已核实'],
      [b, '第二条已核实'],
    ]) {
      const value = await x.read(original.recordId)
      assert.equal(value.current.fields.title, title)
      assert.equal(value.current.version, 2)
      assert.equal(value.current.author.adoptedChangeId, first.changeId)
      assert.equal(value.current.author.id, final.decidedBy)
      assert.equal(value.history.find((v) => v.version === 1).id, original.factId)
    }
    assert.equal(
      (await f.json('GET', '/workbench/attention')).items.some(
        (i) => i.sourceId === first.changeId,
      ),
      false,
    )
    assert.equal(
      (await f.api('POST', url + '/decisions', { ...posted[0], action: 'reject' })).status,
      409,
    )
  },
)
