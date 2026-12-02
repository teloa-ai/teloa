import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'
import { until } from './compose-project.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'permanently clearing an archived team requires the original review and preserves independent material',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '归档待清除'),
      peerTeam = await recordTeam(f.json, '独立保留')
    const { peer } = await activateTeamEmployee(f.json, team, f.endpoint)
    f.closePeers(() => peer.stop())
    const { task, main, submitted, send, actions } = await sourceReport(f.ctx, f.json, team)
    const root = '/api/teams/' + team.id
    const selection = {
      source: { kind: 'report', teamId: team.id, taskId: task.taskId, version: 1 },
      target: { kind: 'team', id: peerTeam.id },
      attachments: [main.id],
    }
    const checked = await f.json('POST', '/api/publications/preview', selection)
    const copy = await f.json('POST', '/api/publications', {
      ...selection,
      requestId: randomUUID(),
      digest: checked.digest,
    })
    const independentFile = (await f.json('GET', '/api/publications/' + copy.id)).content.files[0]
    const filePath = '/api/publications/' + copy.id + '/files/' + independentFile.id
    const before = await f.api('GET', filePath)
    assert.equal(before.status, 200)
    const publishedBytes = Buffer.from(await before.arrayBuffer())
    const change = (action, expectedRevision) =>
      f.json('POST', root + '/lifecycle', {
        requestId: randomUUID(),
        action,
        expectedRevision,
      })
    const review = () => f.json('GET', root + '/purge-impact')
    const begin = ({ lifecycleRevision, proof }) => ({
      requestId: randomUUID(),
      lifecycleRevision,
      proof,
    })
    const purge = (data, suffix = '') => f.api('POST', root + '/purge' + suffix, data)
    assert.equal(
      (await purge({ requestId: randomUUID(), lifecycleRevision: 0, proof: '0'.repeat(64) }))
        .status,
      409,
    )
    await change('archive', 0)
    const pending = begin(await review())
    assert.equal((await purge(pending)).status, 409)
    await send(actions, {
      action: 'review',
      reportId: submitted.reportId,
      version: 1,
      decision: 'accept',
      reason: '完成 synthetic review',
    })
    assert.equal((await purge(pending)).status, 409, 'the counts changed since the owner reviewed')
    const obsolete = begin(await review())
    await change('restore', 1)
    await change('archive', 2)
    assert.equal((await purge(obsolete)).status, 409)
    const request = begin(await review())
    assert.equal((await purge(request, '?asEmployee=' + team.employees[0].id)).status, 403)
    await peer.stop()
    const replies = await Promise.all([purge(request), purge(request)])
    for (const reply of replies) assert.equal(reply.status, 200, await reply.clone().text())
    const receipt = await replies[0].json()
    assert.deepEqual(receipt, await replies[1].json())
    assert.equal(receipt.teamId, team.id)
    assert.equal((await purge({ ...request, proof: '0'.repeat(64) })).status, 409)
    assert.deepEqual(
      (await f.json('GET', root + '/purge/requests/' + request.requestId)).receipt,
      receipt,
    )
    assert.equal((await f.api('GET', root)).status, 404)
    assert.equal((await f.api('GET', root + '/purge-impact')).status, 404)
    assert.equal(
      (await f.json('GET', '/api/publications/' + copy.id)).content.body,
      '以这个版本作复核。',
    )
    const after = await f.api('GET', filePath)
    assert.equal(after.status, 200)
    assert.deepEqual(Buffer.from(await after.arrayBuffer()), publishedBytes)
    const peerRead = await f.json('GET', '/api/teams/' + peerTeam.id)
    assert.equal(peerRead.id, peerTeam.id)
    for (const table of [
      'work_tasks',
      'work_turns',
      'business_record_index',
      'business_evidence',
      'team_preparations',
      'team_resources',
      'team_employees',
    ]) {
      const { rowCount } = await f.ctx.database.pool.query(
        'SELECT 1 FROM ' + table + ' WHERE team_id=$1',
        [team.id],
      )
      assert.equal(rowCount, 0, table)
    }
    const { rows } = await f.ctx.database.pool.query(
      'SELECT name,removed_at FROM teams WHERE id=$1',
      [team.id],
    )
    assert.equal(rows[0].name, '')
    assert.ok(rows[0].removed_at)
  },
)

test(
  'the owner can cancel in Firefox and check the original removal after losing the reply and reloading',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '浏览器核对清除')
    const root = '/api/teams/' + team.id
    await f.json('POST', root + '/lifecycle', {
      requestId: randomUUID(),
      action: 'archive',
      expectedRevision: 0,
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(15000)
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await page.goto(f.base + '/#business?archived=yes&team=' + team.id)
    const panel = page.locator('[data-team-purge-preview="' + team.id + '"]')
    await panel.locator('summary').press('Enter')
    await panel.getByRole('button', { name: '核对清除影响' }).click()
    const remove = panel.getByRole('button', { name: '永久清除团队', exact: true })
    const confirm = panel.getByRole('button', { name: '确认永久清除' })
    let writes = 0
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url() === f.base + root + '/purge') writes++
    })
    await remove.click()
    await confirm.waitFor()
    await panel.getByRole('button', { name: '取消' }).click()
    assert.equal(writes, 0)
    assert.equal((await f.api('GET', root)).status, 200)
    await remove.click()
    const cleared = f.dropNextResponse('POST', root + '/purge')
    await confirm.press('Enter')
    assert.equal(await cleared, 200)
    await page.getByRole('button', { name: '核对原团队请求' }).waitFor()
    await page.reload()
    const recovered = page.waitForResponse((res) => res.url().includes(root + '/purge/requests/'))
    await page.getByRole('button', { name: '核对原团队请求' }).press('Enter')
    assert.equal((await recovered).status(), 200)
    await page.getByRole('status').filter({ hasText: '已永久清除团队的平台私有记录。' }).waitFor()
    assert.equal(writes, 1)
    assert.equal((await f.api('GET', root)).status, 404)
  },
)

test(
  'a purged schedule stays queued while the Worker is down and is removed after restart',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t)
    const clock = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    let peer
    f.closePeers(async () => {
      await peer?.stop()
      await clock.close()
    })
    const team = await recordTeam(f.json, '计划清除复核', schedulePackage('@every 24h'))
    const active = await activateTeamEmployee(f.json, team, f.endpoint)
    peer = active.peer
    const plan = team.resources.find((entry) => entry.resource.kind === 'plan')
    const scheduleId = 'plan-' + plan.id
    const root = '/api/teams/' + team.id
    const handle = () =>
      clock.temporal(['schedule', 'describe', '--schedule-id', scheduleId]).catch(() => null)
    await f.json('PUT', root + '/resources/' + plan.id + '/enabled', {
      enabled: true,
      timezone: 'UTC',
    })
    await until(handle, Boolean, 'the plan exists in Temporal')
    await clock.stopWorker()
    await f.json('POST', root + '/lifecycle', {
      requestId: randomUUID(),
      action: 'archive',
      expectedRevision: 0,
    })
    const { lifecycleRevision, proof } = await f.json('GET', root + '/purge-impact')
    await f.json('POST', root + '/purge', { requestId: randomUUID(), lifecycleRevision, proof })
    assert.ok(await handle(), 'Temporal still owns the schedule while the Worker is down')
    assert.equal(
      (
        await f.ctx.database.pool.query('SELECT 1 FROM team_purged_schedules WHERE id=$1', [
          scheduleId,
        ])
      ).rowCount,
      1,
    )
    clock.startWorker()
    await until(
      async () =>
        (
          await f.ctx.database.pool.query('SELECT 1 FROM team_purged_schedules WHERE id=$1', [
            scheduleId,
          ])
        ).rowCount,
      (count) => count === 0,
      'the Worker committed the cleanup receipt',
    )
    assert.equal(await handle(), null)
  },
)
