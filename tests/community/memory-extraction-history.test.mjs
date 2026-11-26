import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { textProvider, configurePlatformModel } from './auxiliary-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'the original memory settings calendar shows only authorized extraction results and never dispatches a model on read',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const team = await recordTeam(f.json, '记忆来源团队')
    const member = await activateTeamEmployee(f.json, team, f.endpoint)
    f.closePeers(() => member.peer.stop())
    const root = '/api/memory-extractions/recent'
    const employee = member.employee
    const read = () => f.json('GET', root)
    const rowFor = (value) => value.rows.find((r) => r.scope.id === employee.id)
    const empty = await read()
    assert.equal(empty.timezone, 'UTC')
    assert.equal(empty.rows[0].scope.kind, 'private')
    assert.ok(rowFor(empty).days.every((d) => d.saved === 0))
    assert.equal((await fetch(f.base + root)).status, 401)
    assert.equal((await f.api('GET', root + '?asEmployee=' + employee.id)).status, 403)
    assert.equal((await f.api('GET', root + '?after=unknown')).status, 422)
    const timezone = 'Asia/Kathmandu'
    await f.json('PUT', '/api/settings/profile', {
      requestId: randomUUID(),
      expectedRevision: 0,
      basics: { displayName: null, language: null, timeZone: timezone, workingHours: [] },
    })
    const provider = await textProvider(t, (request) => {
      const text = request.body.messages[1].content
      if (text.includes('凭据失败')) return { code: 401 }
      if (text.includes('没有新记忆')) return { text: 'null' }
      return { text: JSON.stringify({ title: '保留的合成说明', body: '按原文核对。' }) }
    })
    await configurePlatformModel(f.json, provider.url)
    const employeePath = '/api/memories/employee/' + employee.id
    async function extract(title) {
      const doc = await f.json('POST', '/api/materials', {
        requestId: randomUUID(),
        title,
        body: title + '的合成原文',
        format: 'text',
        source: { kind: 'authored' },
      })
      const material = '/api/teams/' + team.id + '/materials/' + doc.documentId
      await f.json('PUT', material + '/use', {
        expectedRevision: 0,
        use: { mode: 'fixed', version: 1, searchable: false },
      })
      const grant = material + '/employees/' + employee.id
      await f.json('PUT', grant, { expectedRevision: 0, access: 'read' })
      const job = await f.json('POST', employeePath + '/extractions', {
        requestId: randomUUID(),
        sources: [{ kind: 'material', ...doc }],
      })
      const ended = await until(
        () => f.json('GET', employeePath + '/extractions/' + job.id),
        (j) => ['completed', 'failed'].includes(j.status),
        'real extraction receipt',
      )
      return { ...ended, grant, source: { kind: 'material', ...doc } }
    }
    const kept = await extract('保留这条'),
      absent = await extract('没有新记忆'),
      failed = await extract('凭据失败')
    assert.equal(kept.status, 'completed')
    assert.equal(absent.status, 'completed')
    assert.equal(failed.reason, 'model_credentials_rejected')
    // Place a real receipt just inside the first local calendar day, before UTC midnight there.
    await f.ctx.database.pool.query(
      `UPDATE auxiliary_jobs SET created_at=(date_trunc('day',CURRENT_TIMESTAMP AT TIME ZONE $2)-interval '6 days'+ interval '15 minutes') AT TIME ZONE $2 WHERE id=$1`,
      [kept.id, timezone],
    )
    const overview = await read(),
      subject = rowFor(overview),
      today = subject.days.at(-1)
    assert.equal(overview.timezone, timezone)
    assert.equal(subject.team.name, '记忆来源团队')
    assert.equal(subject.days.length, 7)
    assert.equal(subject.days[0].saved, 1)
    assert.equal(today.withoutMemory, 1)
    assert.equal(today.failed, 1)
    assert.deepEqual(today.reasons, ['model_credentials_rejected'])
    assert.ok(!JSON.stringify(overview).includes('合成原文'))

    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    await page.goto(f.base + '/#settings?section=teloa-auto-dream')
    const pane = page.getByRole('region', { name: '自动记忆', exact: true })
    const staffRow = pane.locator('[data-memory-history-subject*="' + employee.id + '"]')
    await staffRow.locator('[data-day="' + today.day + '"]').click()
    await pane.getByText('模型服务拒绝了凭据', { exact: true }).waitFor()
    if (process.env.TELOA_TEST_CAPTURE_DIR) {
      await mkdir(process.env.TELOA_TEST_CAPTURE_DIR, { recursive: true })
      for (const [label, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await pane.screenshot({
          path: join(
            process.env.TELOA_TEST_CAPTURE_DIR,
            'current-memory-history-' + label + '.png',
          ),
        })
      }
    }
    await pane.getByRole('button', { name: '刷新' }).click()
    await staffRow.getByRole('link').click()
    await page.getByText('保留的合成说明', { exact: true }).waitFor()
    await page.goBack()
    await pane.getByRole('heading', { name: '最近 7 天', exact: false }).waitFor()
    await f.json('PUT', failed.grant, { expectedRevision: 1, access: 'none' })
    await until(
      () => read(),
      (r) => !rowFor(r).days.some((d) => d.failed),
      'revoked evidence disappears from history',
    )
    const day = staffRow.locator('[data-day="' + today.day + '"]')
    await until(
      () => day.getAttribute('aria-label'),
      (label) => !!label && !label.includes('失败'),
      'browser removes revoked failure',
    )
    const [note] = (await f.json('GET', employeePath)).items
    const corrected = await f.json('POST', employeePath + '/' + note.id + '/changes', {
      action: 'correct',
      expectedVersion: note.version,
      requestId: randomUUID(),
      title: '更正后的依据',
      body: '采用新依据。',
      evidence: [[absent.source]],
    })
    await f.json('PUT', absent.grant, { expectedRevision: 1, access: 'none' })
    assert.equal(rowFor(await read()).days[0].saved, 0)
    await f.json('PUT', absent.grant, { expectedRevision: 2, access: 'read' })
    assert.equal(rowFor(await read()).days[0].saved, 1)
    await f.json('POST', employeePath + '/' + note.id + '/changes', {
      action: 'withdraw',
      expectedVersion: corrected.version,
      requestId: randomUUID(),
    })
    assert.equal(rowFor(await read()).days[0].saved, 0)
    await f.ctx.database.pool.query(
      `UPDATE auxiliary_jobs SET created_at=CURRENT_TIMESTAMP-interval '8 days' WHERE id=$1`,
      [absent.id],
    )
    assert.ok(rowFor(await read()).days.every((d) => !d.withoutMemory))

    for (let i = 0; i < 13; i++)
      await f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title: '同名项目', goal: '核对分页的归属', employeeIds: [] },
      })
    const pages = await read()
    assert.ok(pages.next)
    const next = await f.json('GET', root + '?after=' + encodeURIComponent(pages.next))
    const projects = [...pages.rows, ...next.rows].filter((r) => r.scope.kind === 'project')
    assert.equal(new Set(projects.map((r) => r.scope.id)).size, 13)
    assert.equal(provider.requests.length, 3)
  },
)
