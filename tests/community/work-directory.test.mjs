import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { protocolFixture } from './protocol-fixture.mjs'
import {
  recordTeam,
  recordSource,
  publishRecords,
  activateTeamEmployee,
} from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'

test(
  'original task and plan directories preserve team filters, pinned sources and deliberate catch-up with the Worker offline',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, endpoint, json, api, closePeers } = await protocolFixture(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    let browser,
      peers = []
    closePeers(async () => {
      await browser?.close()
      await Promise.all(peers.map((p) => p.stop()))
    })
    const left = await recordTeam(json, '值班甲组'),
      right = await recordTeam(json, '值班乙组'),
      getPlan = (t) => t.resources.find((r) => r.resource.kind === 'plan')
    const selected = getPlan(left),
      root = '/api/teams/' + left.id,
      planPath = root + '/plans/' + selected.id,
      taskPath = root + '/assignments'
    for (const [team, keys] of [
      [left, ['first', 'second']],
      [right, ['third']],
    ]) {
      const source = await recordSource(json, team, 'Synthetic source')
      const { peer, employee } = await activateTeamEmployee(json, team, endpoint)
      peers.push(peer)
      await json('POST', '/api/teams/' + team.id + '/employees/' + employee.id + '/record-grants', {
        recordTypeId: team.resources.find((r) => r.resource.kind === 'record-type').id,
        sourceId: source.id,
        evidence: true,
      })
      const facts = await publishRecords(
        ctx,
        json,
        team,
        source,
        keys.map((externalId) => ({
          externalId,
          fields: { title: externalId, severity: 'high', status: 'open' },
        })),
      )
      if (team.id === right.id)
        await json('POST', '/api/teams/' + right.id + '/assignments', {
          requestId: randomUUID(),
          action: 'assign',
          planId: getPlan(team).id,
          factId: facts[0].id,
          goal: 'Right team only',
        })
    }
    const list = '/api/work/plans?limit=1'
    assert.equal((await api('GET', list, undefined, '')).status, 401)
    assert.equal((await api('GET', '/api/work/plans/' + randomUUID())).status, 404)
    const first = await json('GET', list),
      next = await json('GET', list + '&cursor=' + encodeURIComponent(first.next))
    assert.equal(first.total, 2)
    assert.notEqual(first.items[0].id, next.items[0].id)
    assert.equal(next.next, null)
    assert.equal(
      (await api('GET', list + '&team=' + left.id + '&cursor=' + encodeURIComponent(first.next)))
        .status,
      400,
    )
    const plan = await json('GET', '/api/work/plans/' + selected.id)
    assert.equal(plan.employeeId, left.employees[0].id)
    assert.ok(plan.templateVersionId)
    assert.equal(plan.state, 'paused')
    assert.deepEqual((await json('GET', '/api/work/tasks?team=' + left.id)).items, [])
    assert.equal((await json('GET', '/api/work/tasks?query=Right')).items[0].teamId, right.id)
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 900 } })
    page.setDefaultTimeout(13000)
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.goto(base + '/#plans?team=' + left.id + '&item=' + selected.id)
    const detail = page.locator('article[data-teloa-pane="detail"]')
    await detail
      .getByRole('heading', { name: plan.title })
      .waitFor()
      .catch(async (e) => {
        throw new Error(
          [
            e.message,
            page.url(),
            (await page.locator('body').innerText()).slice(-2000),
            ...pageErrors,
          ].join('\n'),
        )
      })
    await detail.getByRole('button', { name: /恢复|启动|启用/ }).click()
    const firstActivity = await until(
      () => json('GET', planPath + '/activity?optional=true'),
      (r) => r.inputs.length === 2,
      'two explicitly optional old events',
    )
    assert.equal(firstActivity.enabled, true)
    await until(
      () => json('GET', '/api/work/plans/' + selected.id),
      (r) => r.state === 'active' && r.optionalCount === 2,
      'plan read model',
    )
    const candidate = firstActivity.inputs.find((x) => x.externalId === 'first')
    await detail.locator('li').filter({ hasText: 'first' }).getByRole('checkbox').check()
    let request, receipt
    await page.route('**' + taskPath, async (route) => {
      if (!request && route.request().method() === 'POST') {
        request = route.request().postDataJSON()
        const accepted = await route.fetch()
        assert.equal(accepted.status(), 200)
        receipt = await accepted.json()
        return route.abort('connectionreset')
      }
      return route.continue()
    })
    await detail.getByRole('button', { name: /确认补|确认.*办理/ }).click()
    await detail.getByRole('alert').waitFor()
    await page.reload()
    const recover = detail.getByRole('button', { name: '核对原确认', exact: true })
    await recover.last().click()
    await until(
      () => json('GET', planPath + '/activity'),
      (r) => r.inputs.find((x) => x.factId === candidate.factId)?.taskId === receipt.taskId,
      'catchup receipt',
    )
    const one = (await json('GET', '/api/work/tasks?team=' + left.id)).items
    assert.equal(one.length, 1)
    assert.equal(one[0].sourceConversationId, null)
    assert.ok(
      !(await json('GET', '/conversations')).conversations.some(
        (row) => row.id === one[0].conversationId,
      ),
    )
    assert.ok(
      !(await json('GET', '/api/work/conversations')).items.some(
        (row) => row.id === one[0].conversationId,
      ),
    )
    assert.equal(one[0].factId, candidate.factId)
    assert.equal(one[0].recordVersionId, candidate.recordVersionId)
    assert.equal(request.action, 'backfill')
    assert.equal((await json('GET', '/api/work/plans/' + selected.id)).optionalCount, 1)
    await detail
      .locator('li')
      .filter({ hasText: 'first' })
      .getByRole('link', { name: '任务', exact: true })
      .click()
    await page
      .locator('[data-task-directory-mode="tasks"] article')
      .getByRole('heading', { name: one[0].title, exact: true })
      .waitFor()
    assert.equal((await json('GET', '/api/work/tasks/' + receipt.taskId)).teamName, '值班甲组')
    assert.deepEqual(
      (await json('GET', '/api/work/tasks/' + receipt.taskId + '/executions')).items,
      [],
    )
    assert.equal(
      await detail.locator('a[href="#conversation=' + one[0].conversationId + '"]').count(),
      0,
    )
    const sourceLink = detail.getByRole('link', { name: '业务记录', exact: true })
    assert.ok((await sourceLink.getAttribute('href')).includes(candidate.recordVersionId))
    await detail.getByRole('button', { name: '暂停任务', exact: true }).click()
    const control = detail
      .locator('form')
      .filter({ has: page.getByRole('textbox', { name: /原因/ }) })
    await control.getByRole('textbox').fill('原工作台暂停操作。')
    await control.getByRole('button', { name: '暂停任务', exact: true }).click()
    await until(
      () => json('GET', '/api/work/tasks/' + receipt.taskId),
      (r) => r.state === 'paused',
      'persisted with Worker offline',
    )
    await page.reload()
    await detail.getByRole('button', { name: '继续任务', exact: true }).waitFor()
    assert.equal((await json('GET', taskPath + '/' + receipt.taskId + '/runs')).issued, 0)
    assert.equal(
      (await api('GET', '/api/work/tasks/' + receipt.taskId + '/executions', undefined, '')).status,
      401,
    )
    await json('PUT', root + '/resources/' + selected.id + '/enabled', { enabled: false })
    const other = firstActivity.inputs.find((item) => item.factId !== candidate.factId)
    assert.equal(
      (await api('POST', taskPath, { ...request, requestId: randomUUID(), factId: other.factId }))
        .status,
      409,
    )
    assert.equal((await json('POST', taskPath, request)).taskId, receipt.taskId)
    assert.equal((await json('GET', planPath + '/activity?optional=true')).inputs.length, 1)
    const pageBeforeChange = await json('GET', list)
    const following = await json('GET', list + '&cursor=' + pageBeforeChange.next)
    const moved = following.items[0]
    await json('PUT', '/api/teams/' + moved.teamId + '/resources/' + moved.id + '/enabled', {
      enabled: true,
    })
    const afterChange = await json('GET', list + '&cursor=' + pageBeforeChange.next)
    assert.deepEqual(afterChange.items, [])
    assert.equal(afterChange.total, 2)
  },
)
