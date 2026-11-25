import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

async function publishedReport(t) {
  const f = await protocolFixture(t, { pairAssistant: false })
  const a = await recordTeam(f.json, '报告来源'),
    b = await recordTeam(f.json, '接收团队')
  const peers = []
  f.closePeers(async () => {
    for (const peer of peers) await peer.stop()
  })
  for (const team of [a, b]) peers.push((await activateTeamEmployee(f.json, team, f.endpoint)).peer)
  const report = await sourceReport(f.ctx, f.json, a)
  const source = { kind: 'report', teamId: a.id, taskId: report.task.taskId, version: 1 },
    target = { kind: 'team', id: b.id }
  async function publish(source, attachments, fields = []) {
    const selection = { source, target, attachments, fields }
    const { digest } = await f.json('POST', '/api/publications/preview', selection)
    return f.json('POST', '/api/publications', { ...selection, digest, requestId: randomUUID() })
  }
  const copy = await publish(source, [report.main.id])
  const group = await f.json('POST', '/api/groups', {
    requestId: randomUUID(),
    name: '交接讨论',
    employeeIds: [a.employees[0].id],
  })
  const root = '/api/groups/' + group.id
  return { ...f, ...report, a, b, source, target, copy, publish, group, groupRoot: root }
}

test(
  'group result links intersect the original publication audience and live group history, including files and version browsing',
  { timeout: 120000 },
  async (t) => {
    const {
      api,
      json,
      a,
      b,
      copy,
      publish,
      source,
      groupRoot: root,
      main,
      privateFile,
      submitted,
      fact,
      actions,
      send,
    } = await publishedReport(t)
    const employee = b.employees[0].id
    const reader = '?asEmployee=' + employee,
      outsider = '?asEmployee=' + a.employees[0].id
    const messages = root + '/messages',
      results = root + '/published-artifacts'
    const command = (refs) => ({ requestId: randomUUID(), body: '', publishedArtifacts: refs })
    async function change(change) {
      return json('POST', root + '/changes', {
        requestId: randomUUID(),
        expectedRevision: (await json('GET', root)).revision,
        change,
      })
    }
    const groupLink = (message, id) => messages + '/' + message.id + '/published-artifacts/' + id
    const rawCopy = await json('GET', '/api/publications/' + copy.id)
    const bad = { id: copy.id, digest: '0'.repeat(64) }
    assert.equal((await api('POST', messages, command([bad]))).status, 404)
    assert.equal(
      (await api('POST', messages, command([copy, { id: randomUUID(), digest: copy.digest }])))
        .status,
      404,
    )
    assert.equal((await json('GET', messages)).messages.length, 0)
    assert.equal((await api('POST', messages, command([copy, copy]))).status, 422)
    const input = command([copy])
    assert.equal((await api('POST', messages, input, '')).status, 401)
    const [first, duplicate] = await Promise.all([
      json('POST', messages, input),
      json('POST', messages, input),
    ])
    assert.deepEqual(first, duplicate)
    assert.equal((await api('POST', messages, { ...input, publishedArtifacts: [bad] })).status, 409)
    assert.equal((await json('GET', messages)).messages.length, 1)
    assert.deepEqual((await json('GET', messages + outsider)).messages[0].publishedArtifacts, [])
    assert.equal((await json('GET', results + outsider)).total, 0)
    assert.equal((await api('GET', groupLink(first, copy.id) + outsider)).status, 404)
    const file = rawCopy.content.files[0],
      link = groupLink(first, copy.id),
      download = link + '/files/' + file.id
    assert.equal((await api('GET', results + reader)).status, 404)
    await change({ kind: 'member', employeeId: employee, active: true })
    assert.equal((await json('GET', results + reader)).total, 0)
    assert.equal((await api('GET', link + reader)).status, 404)
    await change({ kind: 'history', enabled: true })
    assert.equal((await json('GET', link + reader)).source, null)
    assert.equal(await (await api('GET', download + reader)).text(), '准许交接的材料')
    assert.equal((await api('GET', link + '/files/' + privateFile.id + reader)).status, 404)
    const wrongGroup = await json('POST', '/api/groups', {
      requestId: randomUUID(),
      name: '另一群',
      employeeIds: [employee],
    })
    assert.equal(
      (await api('GET', link.replace(root, '/api/groups/' + wrongGroup.id) + reader)).status,
      404,
    )
    const otherCopy = await publish(source, [])
    const next = await json('POST', messages, command([otherCopy, copy]))
    assert.equal((await api('GET', groupLink(first, otherCopy.id) + reader)).status, 404)
    const page = await json('GET', results + reader + '&limit=1')
    assert.equal(page.total, 2)
    assert.ok(page.next)
    const rest = await json(
      'GET',
      results + reader + '&limit=1&cursor=' + encodeURIComponent(page.next),
    )
    assert.deepEqual(
      new Set([page.items[0].id, rest.items[0].id]),
      new Set([copy.id, otherCopy.id]),
    )
    assert.equal(rest.next, null)
    assert.equal(page.items[0].messageId, next.id)
    assert.ok(!JSON.stringify(page).includes(source.taskId))
    const record = await publish(
      { kind: 'record', teamId: a.id, recordId: fact.recordId, factId: fact.id },
      [],
      ['severity'],
    )
    assert.equal((await api('POST', messages, command([record]))).status, 404)
    await send(actions, {
      action: 'review',
      decision: 'return',
      reportId: submitted.reportId,
      version: 1,
      reason: '补充结论',
    })
    await send(actions, {
      action: 'submit',
      expectedVersion: 1,
      report: {
        title: '第二版',
        body: '追加说明',
        basis: { factId: fact.id, recordVersionId: fact.recordVersionId },
        evidence: [main],
        gaps: [],
      },
    })
    const revised = await publish({ ...source, version: 2 }, [])
    await json('POST', messages, command([revised]))
    assert.deepEqual(
      (await json('GET', results + reader)).items.map((r) => r.id),
      [revised.id],
    )
    assert.equal((await json('GET', results + reader + '&history=earlier')).total, 2)
    assert.equal((await json('GET', link + reader)).content.body, '以这个版本作复核。')
    await json('POST', '/api/publications/' + revised.id + '/withdraw', {
      requestId: randomUUID(),
      digest: revised.digest,
    })
    assert.equal((await json('GET', results + reader)).total, 2)
    assert.equal((await api('POST', messages, command([revised]))).status, 404)
    await change({ kind: 'member', employeeId: employee, active: false })
    assert.equal((await api('GET', download + reader)).status, 404)
    assert.equal((await api('GET', '/api/publications/' + copy.id + reader)).status, 200)
    await change({ kind: 'history', enabled: false })
    await change({ kind: 'member', employeeId: employee, active: true })
    assert.equal((await json('GET', results + reader)).total, 0)
    assert.equal((await api('GET', download + reader)).status, 404)
    const again = await json('POST', messages, command([copy]))
    assert.equal((await json('GET', results + reader)).items[0].messageId, again.id)
    await json('POST', '/api/publications/' + copy.id + '/withdraw', {
      requestId: randomUUID(),
      digest: copy.digest,
    })
    assert.equal((await json('GET', results + reader)).total, 0)
    assert.equal(
      (await api('GET', groupLink(again, copy.id) + '/files/' + file.id + reader)).status,
      410,
    )
    assert.deepEqual(await json('POST', messages, input), first)
  },
)

test(
  'Firefox sends a fixed result from the group composer and returns from its shelf to the original message',
  { timeout: 120000 },
  async (t) => {
    const { ctx, json, base, group, copy, a, b, groupRoot: root } = await publishedReport(t)
    const second = await json('POST', '/api/groups', {
      requestId: randomUUID(),
      name: '另一讨论',
      employeeIds: [a.employees[0].id],
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    await context.request.post(base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(base + '/#groups?group=' + group.id)
    const composer = page.locator('form:has(textarea)')
    await composer.getByRole('button', { name: '添加资料版本' }).click()
    const picker = page.getByRole('dialog', { name: '添加资料版本' })
    await picker.locator('summary').filter({ hasText: '成果' }).click()
    await picker.getByRole('button', { name: '原报告 · v1 · 接收团队' }).click()
    await composer.getByText('原报告 · v1 · 接收团队').waitFor()
    await page.evaluate((id) => {
      globalThis.location.hash = '#groups?group=' + id
    }, second.id)
    await page.getByRole('heading', { name: '另一讨论' }).waitFor()
    assert.equal(await composer.getByText('原报告 · v1 · 接收团队').count(), 0)
    await page.goBack()
    await composer.getByText('原报告 · v1 · 接收团队').waitFor()
    await composer.getByRole('button', { name: '发送群消息' }).click()
    const card = page
      .locator('[data-group-message]')
      .getByRole('button', { name: '原报告 · v1 · 接收团队' })
    await card.click()
    const detail = page.getByRole('dialog', { name: '原报告', exact: true })
    await detail.getByText('以这个版本作复核。').waitFor()
    await detail.getByRole('button', { name: '准许交接的材料.txt' }).click()
    await detail.getByText('准许交接的材料', { exact: true }).waitFor()
    const href = await detail.locator('a[download]').getAttribute('href')
    assert.ok(href.startsWith(root + '/messages/'))
    const file = await context.request.get(base + href)
    assert.equal(await file.text(), '准许交接的材料')
    await detail.getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('button', { name: '成果', exact: true }).click()
    const shelf = page.getByRole('dialog', { name: '成果', exact: true })
    await shelf.getByText('原报告', { exact: true }).waitFor()
    const output = resolve('.runtime/group-published-artifacts')
    await mkdir(output, { recursive: true })
    for (const [label, width, height] of [
      ['desktop', 1366, 900],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await shelf
        .locator('section')
        .first()
        .screenshot({
          path: join(output, 'current-group-results-' + label + '.png'),
          animations: 'disabled',
        })
    }
    await shelf.getByRole('button', { name: /预览.*原报告/ }).click()
    await detail.getByText('以这个版本作复核。').waitFor()
    await detail.getByRole('button', { name: '关闭', exact: true }).click()
    await shelf.getByRole('button', { name: '来源消息' }).click()
    await page.waitForFunction(
      () => !!globalThis.document.activeElement?.matches('[data-group-message]'),
    )
    const reader = page
      .locator('select')
      .filter({ has: page.locator('option[value="' + a.employees[0].id + '"]') })
    await reader.selectOption(a.employees[0].id)
    await page.getByRole('button', { name: '成果', exact: true }).click()
    await shelf.getByText('讨论中分享的成果会保留在这里。', { exact: true }).waitFor()
    await shelf.getByRole('button', { name: '关闭', exact: true }).click()
    await json('POST', root + '/changes', {
      expectedRevision: (await json('GET', root)).revision,
      requestId: randomUUID(),
      change: { kind: 'member', employeeId: b.employees[0].id, active: true },
    })
    await json('POST', root + '/changes', {
      expectedRevision: (await json('GET', root)).revision,
      requestId: randomUUID(),
      change: { kind: 'history', enabled: true },
    })
    await reader.selectOption(b.employees[0].id)
    await page.setViewportSize({ width: 393, height: 852 })
    await card.click()
    await detail.getByText('以这个版本作复核。').waitFor()
    await json('POST', '/api/publications/' + copy.id + '/withdraw', {
      requestId: randomUUID(),
      digest: copy.digest,
    })
    await page.getByRole('alert').filter({ hasText: '该成果不可用' }).waitFor()
    assert.equal(await page.getByText('以这个版本作复核。').count(), 0)
    assert.deepEqual(errors, [])
  },
)
