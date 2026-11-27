import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'

test(
  'a source change or withdrawal privately notifies the sender who can retain or explicitly share a new version',
  { timeout: 120000 },
  async (t) => {
    const { ctx, json, api, base, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const a = await recordTeam(json, '资料派出团队'),
      b = await recordTeam(json, '资料接收团队'),
      peers = []
    let browser
    closePeers(async () => {
      await browser?.close()
      for (const peer of peers) await peer.stop()
    })
    for (const team of [a, b]) peers.push((await activateTeamEmployee(json, team, endpoint)).peer)
    const { fact, source, sourceTask, send } = await sourceReport(ctx, json, a)
    const handoff = await send(sourceTask + '/handoffs', {
      employeeId: b.employees[0].id,
      title: '观察已共享的严重性',
      goal: '核对同一条读数',
      criteria: '固定复核来源',
      share: { factId: fact.id, fields: ['severity'] },
    })
    const path = '/api/handoffs/' + handoff.id,
      changes = path + '/source-changes',
      audience = '?asEmployee=' + b.employees[0].id
    const owner = await json('GET', '/api/session')
    async function publish(n, title, severity, withdrawn = false) {
      return ctx.businessRecords.commitPage(
        owner,
        a.id,
        source.id,
        source.ruleId,
        { kind: 'platform' },
        {
          batchKey: 'change-' + n,
          cursor: n === 2 ? 'end' : String(n - 1),
          nextCursor: String(n),
          coverage: null,
          gaps: [],
          readings: [
            {
              ...{
                externalId: fact.externalId,
                eventKey: 'update-' + n,
                revision: String(n),
                order: String(n),
                occurredAt: '2026-01-02T00:00:00Z',
              },
              withdrawn,
              fields: { title, severity, status: 'open' },
            },
          ],
        },
      )
    }
    await publish(2, '只更新未共享的标题', 'high')
    assert.deepEqual((await json('GET', changes)).items, [])
    const changed = await publish(3, '未发送给接手方的新版说明', 'medium')
    assert.deepEqual(await publish(3, '未发送给接手方的新版说明', 'medium'), changed)
    const entries = await json('GET', changes)
    assert.equal(entries.items.length, 1)
    assert.equal(entries.items[0].factId, changed.factIds[0])
    assert.equal((await api('GET', changes + audience)).status, 404)
    assert.equal((await json('GET', path + audience)).materials[0].fields.severity, 'high')
    assert.equal(
      (await json('GET', '/workbench/attention')).items.filter(
        (i) => i.sourceKind === 'handoff-source',
      ).length,
      1,
    )
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(12000)
    await openWorkbenchPage(page, base, 'signed-out')
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.goto(base + '/#attention')
    await page
      .locator('a[href*="handoff=' + handoff.id + '"]')
      .first()
      .click()
    const reader = page.getByRole('dialog')
    await reader.getByRole('button', { name: '保留已共享版本', exact: true }).click()
    await reader.locator('form textarea').fill('派出方内部核对说明。')
    await reader
      .locator('form')
      .getByRole('button', { name: '保留已共享版本', exact: true })
      .click()
    await reader.getByText(/已保留原版/).waitFor()
    const target = await json('GET', path + audience)
    assert.deepEqual(
      target.materials.map((m) => m.fields),
      [{ severity: 'high' }],
    )
    assert.ok(!JSON.stringify(target).includes('派出方内部'))
    assert.equal((await json('GET', '/workbench/attention')).pending, 0)
    const withdrawn = await publish(4, '仅派出方可见的撤回备注', 'medium', true)
    await reader.getByRole('button', { name: '选择本版材料', exact: true }).click()
    assert.equal(
      await reader.getByLabel('来源版本', { exact: true }).inputValue(),
      withdrawn.factIds[0],
    )
    await reader.locator('textarea').fill('共享撤回时的严重性字段')
    await reader.getByRole('checkbox', { name: /medium/ }).check()
    await reader.getByRole('button', { name: '补充材料', exact: true }).click()
    await reader.getByText(/已补充新版/).waitFor()
    const latest = await json('GET', path + audience)
    assert.deepEqual(
      latest.materials.map((m) => [m.recordVersion, m.withdrawn]),
      [
        [1, false],
        [4, true],
      ],
    )
    assert.deepEqual(
      latest.materials.map((m) => m.fields),
      [{ severity: 'high' }, { severity: 'medium' }],
    )
    assert.ok(!JSON.stringify(latest).includes('仅派出方可见'))
    const history = await json('GET', changes)
    assert.deepEqual(
      history.items.map((i) => [i.withdrawn, i.decision]),
      [
        [true, 'shared'],
        [false, 'kept'],
      ],
    )
    assert.equal((await json('GET', '/workbench/attention')).pending, 0)
    await publish(5, '已恢复有效', 'high')
    const child = '/api/teams/' + b.id + '/assignments/' + handoff.childTask
    await send(child + '/control', { action: 'cancel', reason: '结束调查' })
    assert.equal((await json('GET', changes)).items[0].decision, 'closed')
    assert.ok(
      !(await json('GET', '/workbench/attention')).items.some(
        (i) => i.sourceKind === 'handoff-source',
      ),
    )
  },
)
