import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { revealWorkbenchAccount } from './open-workbench-page.mjs'

test(
  'saved owner settings reach the assistant and the employee turn; private memories stay with the assistant',
  { timeout: 140000 },
  async (t) => {
    const f = await protocolFixture(t),
      { json, api, ctx } = f,
      path = '/api/settings/profile'
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const original = await json('GET', path)
    assert.deepEqual(original, {
      revision: 0,
      basics: { displayName: null, language: null, timeZone: null, workingHours: [] },
    })
    const update = (revision, basics) => ({
      requestId: randomUUID(),
      expectedRevision: revision,
      basics,
    })
    assert.equal((await api('GET', path, undefined, '')).status, 401)
    assert.equal((await api('GET', path + '?asEmployee=' + randomUUID())).status, 403)
    for (const patch of [
      { displayName: 'x@example.invalid' },
      { timeZone: 'Not/A_Zone' },
      { language: 'not a tag' },
      { workingHours: [{ days: [1], start: '09:00', end: '18:00' }] },
      { aboutYou: 'private' },
    ])
      assert.equal(
        (await api('PUT', path, update(0, { ...original.basics, ...patch }))).status,
        422,
      )
    const seen = [],
      teamTurns = [],
      secret = '仅供私人助手的合成偏好'
    const personal = new TeloaNode(f.journal, f.pairing, async (turn) => {
      seen.push(turn.text)
      return '已收到公开称呼'
    })
    const ready = Promise.withResolvers(),
      connection = personal.connect(f.endpoint, ready.resolve)
    let browser, member, teamNode, teamConnection, worker, db
    f.closePeers(async () => {
      await browser?.close()
      await personal.stop()
      await connection.catch(() => {})
      await teamNode?.stop()
      await teamConnection?.catch(() => {})
      await member?.peer.stop()
      await worker?.close()
      db?.close()
    })
    await ready.promise
    browser = await firefox.launch()
    const session = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1320, height: 860 },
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
    page.setDefaultTimeout(14000)
    await page.goto(f.base)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '个人资料', exact: true }).click()
    const sheet = page.getByRole('region', { name: '个人资料', exact: true })
    await sheet.getByLabel('显示名称').fill('林星')
    await sheet.getByLabel('工作语言').fill('zh-cn')
    await sheet.getByLabel('工作时区').fill('Asia/Shanghai')
    await sheet.getByRole('button', { name: '添加时段' }).click()
    await sheet.getByLabel('开始时间').fill('22:00')
    await sheet.getByLabel('结束时间').fill('06:00')
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await sheet.getByText('已保存。', { exact: true }).waitFor()
    const saved = await json('GET', path)
    assert.equal(saved.revision, 1)
    assert.deepEqual(saved.basics, {
      displayName: '林星',
      language: 'zh-CN',
      timeZone: 'Asia/Shanghai',
      workingHours: [{ days: [1, 2, 3, 4, 5], start: '22:00', end: '06:00' }],
    })
    const avatar = await revealWorkbenchAccount(page)
    await avatar.filter({ hasText: /^林$/ }).waitFor()
    const change = update(1, { ...saved.basics, timeZone: 'America/New_York' })
    await sheet.getByLabel('显示名称').fill('梅琳')
    assert.deepEqual(await Promise.all([json('PUT', path, change), json('PUT', path, change)]), [
      { revision: 2 },
      { revision: 2 },
    ])
    assert.equal((await api('PUT', path, { ...change, basics: saved.basics })).status, 409)
    assert.equal((await api('PUT', path, { ...change, requestId: randomUUID() })).status, 409)
    await sheet.getByText('查看其他页面已保存的设置').click()
    await sheet.getByText('America/New_York', { exact: true }).waitFor()
    assert.equal(await sheet.getByLabel('显示名称').inputValue(), '梅琳')
    await sheet.getByRole('button', { name: '已核对新版，继续编辑' }).click()
    await page.route(
      '**' + path,
      async (route) => {
        assert.equal(route.request().method(), 'PUT')
        assert.ok((await route.fetch()).ok())
        await route.abort()
      },
      { times: 1 },
    )
    await sheet.getByRole('button', { name: '保存', exact: true }).click()
    await sheet.getByText('已保存。', { exact: true }).waitFor()
    await until(
      () => json('GET', path),
      (p) => p.revision === 3,
      'saved both scoped edits',
    )
    await page.reload()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '个人资料', exact: true }).click()
    await sheet.getByLabel('显示名称').waitFor()
    assert.equal(await sheet.getByLabel('显示名称').inputValue(), '梅琳')
    assert.equal(await sheet.getByLabel('工作时区').inputValue(), 'America/New_York')
    await sheet.getByLabel('工作语言').fill('it-IT')
    await sheet.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal(await sheet.getByLabel('工作语言').inputValue(), 'zh-CN')
    assert.equal((await json('GET', path)).revision, 3)
    if (process.env.TELOA_UI_EVIDENCE)
      await page.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-owner-profile.png'),
      })
    const shared = (await json('GET', path)).basics
    await json('POST', '/api/memories/private/self', {
      requestId: randomUUID(),
      title: '私有验收资料',
      body: secret,
      evidence: [[{ kind: 'owner' }]],
    })
    const conversation = await json('POST', '/conversations/assistant')
    const ask = async (text) => {
      const run = await json('POST', '/conversations/' + conversation.id + '/messages', {
        requestId: randomUUID(),
        text,
      })
      return until(
        () => json('GET', '/conversations/' + conversation.id + '/messages'),
        (m) => m.messages.some((v) => v.id === run.replyMessageId),
        'confirmed assistant response',
      )
    }
    let history = await ask('你怎么称呼我？')
    assert.ok(
      seen[0].includes('梅琳') && seen[0].includes('America/New_York') && seen[0].includes(secret),
    )
    assert.equal(history.messages.find((v) => v.role === 'user').body, '你怎么称呼我？')
    const team = await recordTeam(json, '共享设置验收')
    db = new NodeJournal(join(f.dir, 'profile-team.sqlite'))
    member = await activateTeamEmployee(json, team, f.endpoint, db.key, {
      provider: 'openai-compatible',
      model: 'test',
      url: 'http://127.0.0.1:1/v1',
      secret: { mode: 'none' },
    })
    await member.peer.stop()
    const online = Promise.withResolvers()
    teamNode = new TeloaNode(db, member.pairing, async (turn) => {
      const work = JSON.parse(turn.text.split('\nWork context: ')[1])
      teamTurns.push(work)
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '核对称呼',
          body: work.ownerSettings.displayName,
          basis: work.source.basis,
          gaps: [],
          evidence: [],
        },
      })
    })
    teamConnection = teamNode.connect(f.endpoint, online.resolve)
    await online.promise
    const employee = member.employee.id
    assert.equal(
      (await api('GET', '/api/memories/private/self?asEmployee=' + employee)).status,
      404,
    )
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '设置验收', goal: '核对称呼', employeeIds: [employee] },
    })
    const task = await json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee,
      title: '核对称呼',
      goal: '核实共享设定',
      criteria: '交回称呼',
    })
    // Admit the real turn, then change the profile before Temporal gives it to the employee.
    await until(
      async () =>
        (
          await ctx.database.pool.query(
            'SELECT owner_basics FROM work_turns WHERE task_id=$1 AND execution_id IS NOT NULL',
            [task.taskId],
          )
        ).rows[0],
      Boolean,
      'employee settings pinned at admission',
    )
    await json('PUT', path, update(3, { ...shared, displayName: '青遥' }))
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    const report = await until(
      async () => {
        const r = await api(
          'GET',
          '/api/teams/' + team.id + '/assignments/' + task.taskId + '/delivery/versions/1',
        )
        return r.ok ? r.json() : null
      },
      Boolean,
      'employee report',
    )
    assert.deepEqual(teamTurns[0].ownerSettings, shared)
    assert.ok(!JSON.stringify(teamTurns[0]).includes(secret))
    assert.equal(report.report.body, '梅琳')
    history = await ask('现在怎么称呼我？')
    assert.ok(seen.at(-1).includes('青遥'))
    assert.equal(history.messages.filter((m) => m.role === 'user').length, 2)
  },
)
