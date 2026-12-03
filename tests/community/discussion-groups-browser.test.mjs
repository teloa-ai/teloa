import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { pressDuringGroupHistoryCheck } from './pointer-fixture.mjs'
import {
  recordTeam,
  recordSource,
  activateTeamEmployee,
  publishRecords,
} from './business-fixture.mjs'

test(
  'conversation directory creates a cross-team group and both Firefox tabs obey history and attachment revocation',
  { timeout: 120000 },
  async (t) => {
    const { ctx, base, json, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const first = await recordTeam(json, '甲组'),
      next = await recordTeam(json, '乙组'),
      employee = next.employees[0].id
    await json('POST', '/api/materials', {
      requestId: randomUUID(),
      title: '共享合成资料',
      body: '版本一的正文',
      format: 'text',
      source: { kind: 'authored' },
    })
    const browser = await firefox.launch({ headless: true })
    let teamPeer
    closePeers(async () => {
      await browser.close()
      await teamPeer?.stop()
    })
    const source = await recordSource(json, next, '群任务来源'),
      prepared = await activateTeamEmployee(json, next, endpoint)
    teamPeer = prepared.peer
    const [fact] = await publishRecords(ctx, json, next, source, [
      { externalId: 'group-ui', fields: { title: '浏览器交接', status: 'open', severity: 'high' } },
    ])
    await json('POST', '/api/teams/' + next.id + '/employees/' + employee + '/record-grants', {
      recordTypeId: fact.recordTypeId,
      sourceId: source.id,
      evidence: true,
    })
    const assignment = await json('POST', '/api/teams/' + next.id + '/assignments', {
      requestId: randomUUID(),
      action: 'assign',
      planId: next.resources.find((r) => r.resource.kind === 'plan').id,
      factId: fact.id,
      goal: '核对群共享',
    })

    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    const errors = []
    context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
    const page = await context.newPage()
    await openWorkbenchPage(page, base, 'signed-out')
    page.setDefaultTimeout(10000)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    const [login] = await Promise.all([
      page.waitForResponse(base + '/api/session/login'),
      page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click(),
    ])
    assert.equal(login.status(), 200)
    assert.equal((await login.json()).status, 'signed-in')
    await page.getByRole('button', { name: '对话', exact: true }).click()
    await page.getByRole('button', { name: '群', exact: true }).click()
    const directory = page.locator('[data-conversation-directory]')
    await directory.getByRole('button', { name: '添加对话', exact: true }).click()
    await directory.getByRole('button', { name: '创建协作群' }).click()
    const form = page.getByRole('dialog')
    await form.getByLabel('群名称').fill('跨组合成讨论')
    await form.getByRole('button', { name: '下一步' }).click()
    await form.getByRole('checkbox', { name: new RegExp(first.name ?? '甲组') }).check()
    await form.getByRole('button', { name: '创建协作群' }).click()
    await page.getByRole('heading', { name: '跨组合成讨论' }).waitFor()
    const emptyHistory = page.getByRole('status').filter({ hasText: '当前查看范围还没有消息' })
    await emptyHistory.waitFor()
    const desktop = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    const findMessages = page.getByRole('search').getByRole('button')
    const box = await findMessages.boundingBox()
    assert.ok(box && box.width >= 44 && box.x >= 0 && box.x + box.width <= 390)
    await page.setViewportSize(desktop)
    const groupId = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('group')
    const root = '/api/groups/' + groupId
    assert.deepEqual(
      (await json('GET', root)).members.map((m) => m.id),
      [first.employees[0].id],
    )
    async function post(body) {
      await page.bringToFront()
      await page.getByRole('textbox', { name: '群讨论消息' }).fill(body)
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.request().method() === 'POST' && new URL(r.url()).pathname === root + '/messages',
        ),
        page.getByRole('button', { name: '发送群消息' }).click(),
      ])
      assert.equal(response.status(), 200)
      await page.locator('[data-group-message]').getByText(body, { exact: true }).waitFor()
    }
    await post('入群前的浏览器消息')
    await emptyHistory.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '群设置', exact: true }).first().click()
    await form.getByRole('button', { name: '成员', exact: true }).click()
    await form.getByRole('checkbox', { name: /乙组/ }).check()
    await form.getByRole('button', { name: '保存群设置' }).click()
    await form.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '添加资料版本' }).click()
    await form.getByRole('button', { name: /共享合成资料/ }).click()
    await form.waitFor({ state: 'hidden' })
    await page.locator('form').getByRole('button', { name: '共享合成资料 · v1' }).waitFor()
    await post('入群后的浏览器消息')
    await page.getByRole('button', { name: '成员', exact: true }).click()
    const panel = page.getByRole('complementary', { name: '成员', exact: true })
    await panel.getByRole('textbox').fill('乙组')
    await panel.getByText('乙组', { exact: true }).waitFor()
    assert.equal(await panel.getByText('甲组', { exact: true }).count(), 0)
    await panel.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    const article = page.locator('[data-group-message]').filter({ hasText: '入群后的浏览器消息' })
    function pressDuringHistoryCheck(tab, control, reader, dragAway = false) {
      return pressDuringGroupHistoryCheck(tab, control, {
        groupId,
        reader,
        revealFrom:
          reader === null ? article.getByText('入群后的浏览器消息', { exact: true }) : undefined,
        dragAway,
      })
    }
    const reference = article.getByRole('button', { name: '引用到任务' })
    await page.getByRole('textbox', { name: '群讨论消息' }).focus()
    await reference.evaluate((button) => button.scrollIntoView({ block: 'center' }))
    await page.mouse.move(0, 0)
    const hiddenToolbar = await until(
      () =>
        reference.evaluate((button) => {
          const bar = button.parentElement
          // Group history is temporarily removed while membership is checked again.
          if (!button.isConnected || !bar) return null
          button.scrollIntoView({ block: 'center' })
          const box = button.getBoundingClientRect()
          if (!box.width || !box.height) return null
          const target = button.ownerDocument.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2,
          )
          if (!target) return null
          return {
            opacity: globalThis.getComputedStyle(bar).opacity,
            intercepts: bar.contains(target),
          }
        }),
      (sample) => sample !== null,
      'mounted group message toolbar',
      10000,
    )
    assert.deepEqual(hiddenToolbar, { opacity: '0', intercepts: false })
    await pressDuringHistoryCheck(page, reference, null, true)
    assert.equal(await form.count(), 0)
    await article.hover()
    await pressDuringHistoryCheck(page, reference, null)
    await form.getByRole('radio').first().check()
    await form.getByRole('button', { name: '引用到任务' }).click()
    await page.getByText('已引用到任务', { exact: true }).waitFor()
    const { rowCount } = await ctx.database.pool.query(
      'SELECT 1 FROM discussion_task_references WHERE task_id=$1 AND group_id=$2 AND active',
      [assignment.taskId, groupId],
    )
    assert.equal(rowCount, 1)
    const preview = await context.newPage()
    preview.setDefaultTimeout(10000)
    const previewSession = await openWorkbenchPage(preview, page.url(), 'signed-in')
    assert.equal(previewSession.workspace.id, fact.workspaceId)
    await preview.getByRole('combobox', { name: '查看范围' }).selectOption(employee)
    const posts = preview.locator('[data-group-message]')
    // Read exactly one DOM frame; a focus or revocation check intentionally hides all pending rows.
    async function assertHistoryIncludes(expected) {
      const rendered = await preview.waitForFunction((body) => {
        const text = Array.from(
          globalThis.document.querySelectorAll('[data-group-message] p'),
          (el) => el.textContent,
        )
        return text.includes(body) ? text : null
      }, expected)
      assert.deepEqual(await rendered.jsonValue(), [expected])
    }
    await assertHistoryIncludes('入群后的浏览器消息')
    assert.equal(await preview.getByRole('textbox', { name: '群讨论消息' }).count(), 0)
    const attachment = preview.getByRole('button', { name: /共享合成资料/ })
    await pressDuringHistoryCheck(preview, attachment, employee, true)
    await assertHistoryIncludes('入群后的浏览器消息')
    assert.equal(await preview.getByRole('dialog').count(), 0)
    await attachment.focus()
    await preview.keyboard.press('Enter')
    await preview.getByRole('dialog').getByText('版本一的正文', { exact: true }).waitFor()
    await preview.keyboard.press('Escape')
    await pressDuringHistoryCheck(preview, attachment, employee)
    const document = preview.getByRole('dialog')
    await document.getByText('版本一的正文', { exact: true }).waitFor()
    const withdraw = page.getByRole('button', { name: '撤回附件共享' })
    const withdrawals = []
    page.on('request', (request) => {
      if (
        request.method() === 'DELETE' &&
        new URL(request.url()).pathname.startsWith(root + '/attachments/')
      )
        withdrawals.push(request.url())
    })
    await pressDuringHistoryCheck(page, withdraw, null, true)
    assert.deepEqual(withdrawals, [])
    const confirmed = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' &&
        new URL(response.url()).pathname.startsWith(root + '/attachments/'),
    )
    await pressDuringHistoryCheck(page, withdraw, null)
    assert.equal((await confirmed).status(), 200)
    assert.equal(withdrawals.length, 1)
    await document.getByText('当前范围无法读取这项内容。', { exact: true }).waitFor()
    assert.equal(await document.getByText('版本一的正文', { exact: true }).count(), 0)
    await preview.keyboard.press('Escape')
    async function setHistory(enabled) {
      await page.getByRole('button', { name: '群设置', exact: true }).first().click()
      await form.getByRole('button', { name: '群规则', exact: true }).click()
      await form.getByRole('checkbox', { name: '新成员可以查看历史消息' }).setChecked(enabled)
      await form.getByRole('button', { name: '保存群设置' }).click()
      await form.waitFor({ state: 'hidden' })
    }
    await setHistory(true)
    await posts.getByText('入群前的浏览器消息', { exact: true }).waitFor()
    await preview.getByRole('textbox', { name: '搜索群消息' }).fill('入群前')
    await preview.getByRole('button', { name: '搜索正文' }).click()
    await preview.getByRole('button', { name: '关闭搜索结果' }).waitFor()
    await setHistory(false)
    await posts.getByText('入群前的浏览器消息', { exact: true }).waitFor({ state: 'detached' })
    const searchResult = await json(
      'GET',
      root + '/messages?asEmployee=' + employee + '&q=' + encodeURIComponent('入群前'),
    )
    assert.deepEqual(searchResult.messages, [])
    await preview.getByRole('button', { name: '关闭搜索结果' }).click()
    await posts.getByText('入群后的浏览器消息', { exact: true }).waitFor()
    const shift = async (active) =>
      json('POST', root + '/changes', {
        requestId: randomUUID(),
        expectedRevision: (await json('GET', root)).revision,
        change: { kind: 'member', employeeId: employee, active },
      })
    await shift(false)
    await preview.getByRole('alert').getByText('当前范围无法读取这项内容。').waitFor()
    await shift(true)
    await post('重新加入后的浏览器消息')
    await assertHistoryIncludes('重新加入后的浏览器消息')
    await preview.setViewportSize({ width: 390, height: 844 })
    await preview.getByRole('button', { name: '返回群目录' }).click()
    await preview
      .locator('[data-conversation-directory]')
      .getByRole('button', { name: '跨组合成讨论' })
      .waitFor()
    const chats = preview.locator('[data-conversation-directory]')
    await chats.getByRole('button', { name: '对话', exact: true }).click()
    await chats.locator('[data-session-id] > button').first().click()
    await preview.locator('[data-composer-input]').waitFor()
    assert.deepEqual(errors, [])
  },
)
