import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

test(
  'employee pauses and resumptions keep their own receipts across preparation, competing tabs and a lost response',
  { timeout: 110000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const a = await f.staff('第一轮值组'),
      b = await f.staff('第二轮值组')
    const root = '/api/teams/' + a.team.id
    const path = root + '/employees/' + a.employee.id + '/lifecycle'
    const state = () => f.json('GET', path)
    const original = await state()
    assert.equal(original.status, 'active')
    assert.equal(original.revision, 1)
    assert.equal(original.lastChange, null)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + a.employee.id)).status, 403)
    assert.equal((await f.api('GET', path.replace(a.team.id, b.team.id))).status, 404)
    const command = (action, expectedRevision, reason = '调整本周轮值') => ({
      action,
      expectedRevision,
      reason,
      requestId: randomUUID(),
    })
    assert.equal((await f.api('POST', path, command('pause', original.revision, '  '))).status, 422)
    const conversation = await f.open(a)
    const note = await f.send(conversation.id, '核对轮值前的记录')
    const runCount = f.seen.length
    const pause = command('pause', original.revision)
    const [p1, p2] = await Promise.all([f.json('POST', path, pause), f.json('POST', path, pause)])
    assert.deepEqual(p1, p2)
    assert.equal(p1.revision, 2)
    assert.equal(p1.status, 'paused')
    assert.equal(p1.reason, pause.reason)
    assert.deepEqual((await state()).lastChange, p1)
    assert.equal((await f.api('POST', path, { ...pause, reason: '改写原说明' })).status, 409)
    assert.equal(
      (
        await f.api('POST', '/conversations/' + conversation.id + '/messages', {
          requestId: randomUUID(),
          text: '新的轮值',
        })
      ).status,
      409,
    )
    assert.equal(f.seen.length, runCount)
    const old = await f.json('GET', '/conversations/' + conversation.id + '/messages')
    assert.ok(old.messages.some((m) => m.id === note.reply.id))
    const other = await f.json(
      'GET',
      path.replace(a.team.id, b.team.id).replace(a.employee.id, b.employee.id),
    )
    assert.equal(other.status, 'active')
    const resource = root + '/resources/' + a.employee.resourceId + '/enabled'
    await f.json('PUT', resource, { enabled: true })
    assert.equal((await state()).revision, 3)
    assert.equal((await state()).lastChange, null)
    assert.deepEqual(await f.json('POST', path, pause), p1)
    assert.equal((await f.api('POST', path, command('resume', 2))).status, 409)
    const race = await Promise.all(
      [command('pause', 3), command('pause', 3)].map((input) => f.api('POST', path, input)),
    )
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409])

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await openWorkbenchPage(
      page,
      f.base + '/#employees?' + new URLSearchParams({ team: a.team.id, employee: a.employee.id }),
      'signed-in',
    )
    const panel = page.getByRole('region', { name: '员工状态管理' })
    await panel.getByRole('button', { name: '恢复', exact: true }).click()
    await panel.getByRole('textbox', { name: '变更说明' }).fill('完成交接，恢复值班')
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [device, width] of [
        ['desktop', 1366],
        ['narrow', 390],
      ]) {
        await page.setViewportSize({ width, height: 900 })
        await panel.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-employee-lifecycle-' + device + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    const sent = []
    let originalReceipt
    await page.route('**' + path, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const attempt = sent.push(route.request().postDataJSON())
      const reply = await route.fetch()
      assert.ok(reply.ok())
      if (attempt === 1) {
        originalReceipt = await reply.json()
        return route.fulfill({ status: 503, json: { error: 'receipt_unavailable' } })
      }
      return route.fulfill({ response: reply })
    })
    await panel.getByRole('button', { name: '确认恢复' }).click()
    await panel.getByRole('alert').filter({ hasText: 'receipt_unavailable' }).waitFor()
    const [saved] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === f.base + path && r.request().method() === 'GET' && r.ok(),
      ),
      page.reload({ waitUntil: 'domcontentloaded' }),
    ])
    assert.equal(originalReceipt.employeeId, a.employee.id)
    assert.deepEqual((await saved.json()).lastChange, originalReceipt)
    await panel.getByRole('button', { name: '核对变更' }).click()
    await panel.getByRole('button', { name: '暂停', exact: true }).waitFor()
    assert.equal(sent.length, 2)
    assert.deepEqual(sent[0], sent[1])
    const resumed = await state()
    assert.equal(resumed.revision, 5)
    assert.equal(resumed.lastChange.reason, '完成交接，恢复值班')
    assert.deepEqual(await f.json('POST', path, pause), p1)
    assert.equal(
      (await f.json('GET', root)).employees.find((e) => e.id === a.employee.id).status,
      'active',
    )
    assert.deepEqual(errors, [])
    const off = await f.json('POST', path, command('pause', resumed.revision))
    const modelId = (await f.json('GET', root + '/readiness')).resources.find(
      (r) => r.id === a.employee.resourceId,
    ).bindings.model
    const bind = (reference) =>
      f.json('PUT', root + '/resources/' + a.employee.resourceId + '/bindings', {
        type: 'model',
        reference,
      })
    await bind(null)
    const restore = command('resume', off.revision)
    assert.equal((await f.api('POST', path, restore)).status, 409)
    assert.deepEqual((await state()).lastChange, off)
    await bind(modelId)
    assert.equal((await f.json('POST', path, restore)).revision, off.revision + 1)
    assert.deepEqual(await f.json('POST', path, restore), (await state()).lastChange)
  },
)
