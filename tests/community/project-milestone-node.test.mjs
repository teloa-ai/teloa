import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { appendWorkbenchChange } from '../../packages/teloa/platform/lib/domains/events/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { answer } from './model-response.mjs'
import { openProjectReportTask } from './project-report-fixture.mjs'

for (const listener of [false, true]) {
  const direction = listener ? 'platform connects to Node' : 'Node connects to platform'
  test(
    'the project lead uses fixed reports, proposes settings and submits a retrospective when ' +
      direction,
    { timeout: 180000 },
    async (t) => {
      const f = await employeeDialogueFixture(t)
      const listTool = 'teloa_project_milestones'
      const submitTool = 'teloa_project_submit_milestone'
      const adjustmentTool = 'teloa_project_propose_adjustment'
      const readRetrospective = 'teloa_project_retrospective'
      const submitRetrospective = 'teloa_project_submit_retrospective'
      const retrospective = {
        wentWell: '及时同步一期成果',
        rework: '重新核对报告版次',
        nextTime: '先固定验收报告再送审',
      }
      const revisedRetrospective = { ...retrospective, nextTime: '更新第二版的下一步' }
      const unexpected = []
      let staff,
        project,
        task,
        otherTask,
        other,
        plain = false,
        completed = false
      let submitArgs
      let retrospectiveBase = 0
      const body = '已核对项目报告第一版，阶段交付独立成文。'
      const server = createServer(async (request, response) => {
        try {
          const parts = []
          for await (const part of request) parts.push(part)
          const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
          assert.equal(input.model, staff.model)
          const tools = input.tools.map((v) => v.function.name)
          assert.equal(tools.includes(listTool), !plain && !completed)
          assert.equal(tools.includes(submitTool), !plain && !completed)
          assert.equal(tools.includes(adjustmentTool), !plain && !completed)
          assert.equal(tools.includes(readRetrospective), completed && !plain)
          assert.equal(tools.includes(submitRetrospective), completed && !plain)
          const replies = input.messages.filter((m) => m.role === 'tool')
          const last = replies.at(-1)?.content
          let action
          if (plain) action = '只办理员工直聊。'
          else if (completed) {
            if (!replies.length) action = { tool: readRetrospective, args: {} }
            else if (replies.length === 1) {
              const basis = JSON.parse(last)
              assert.equal(basis.kind, 'retrospective')
              assert.equal(basis.version, retrospectiveBase)
              action = {
                tool: submitRetrospective,
                args: {
                  ...(retrospectiveBase === 0 ? retrospective : revisedRetrospective),
                  expectedRevision: basis.revision,
                  baseVersion: basis.version,
                },
              }
            } else {
              assert.equal(replies.length, 2)
              assert.equal(JSON.parse(last).kind, 'retrospective-submitted')
              action = '项目复盘已送交本人。'
            }
          } else if (!replies.length) action = { tool: listTool, args: {} }
          else if (replies.length === 1) {
            const snapshot = JSON.parse(last)
            assert.equal(snapshot.kind, 'milestones')
            assert.equal(snapshot.items[0].id, project.id)
            assert.equal(snapshot.items[0].deliveryId, null)
            assert.equal(snapshot.items[0].status, 'missing')
            submitArgs = {
              milestoneId: project.id,
              expectedRevision: snapshot.revision,
              baseVersion: 0,
              title: '可验收的阶段成果',
              body,
            }
            action = {
              tool: adjustmentTool,
              args: {
                expectedRevision: snapshot.revision,
                milestones: [
                  {
                    title: '计划中的核对阶段',
                    acceptance: '核对固定版依据',
                    taskIds: [task.taskId],
                  },
                ],
                reason: '先提请更改阶段安排',
                taskIds: [task.taskId],
                budget: '沿用额度',
              },
            }
          } else if (replies.length === 2) {
            assert.equal(JSON.parse(last).kind, 'adjustment-proposed')
            action = {
              tool: submitTool,
              args: { ...submitArgs, reports: [{ taskId: otherTask.taskId, version: 1 }] },
            }
          } else if (replies.length === 3) {
            assert.doesNotMatch(last, /"kind":"submitted"/)
            action = {
              tool: submitTool,
              args: { ...submitArgs, reports: [{ taskId: task.taskId, version: 1 }] },
            }
          } else if (replies.length === 4) {
            const delivery = JSON.parse(last)
            assert.equal(delivery.kind, 'submitted')
            action = {
              tool: adjustmentTool,
              args: {
                expectedRevision: delivery.receipt.revision,
                scope: '核对新增范围',
                reason: '纳入同项目任务',
                taskIds: [task.taskId],
                budget: '沿用额度',
              },
            }
          } else {
            assert.equal(replies.length, 5)
            assert.equal(JSON.parse(last).kind, 'adjustment-proposed')
            action = '已提交给本人验收。'
          }
          answer(response, input.model, action, {
            prompt_tokens: 9,
            completion_tokens: 3,
            total_tokens: 12,
          })
        } catch (error) {
          unexpected.push(error)
          response.writeHead(400).end()
        }
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      t.after(async () => {
        server.closeAllConnections()
        await new Promise((done) => server.close(done))
      })
      staff = await f.staff('阶段交付队', {
        listener,
        modelUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
        driver: createDshDriver({ workspace: f.dir, home: join(f.dir, 'milestone-dsh') }),
      })
      assert.equal(f.ctx.nodes.supportsProjectMilestones(staff.node), true)
      assert.equal(f.ctx.nodes.supportsProjectRetrospective(staff.node), true)
      const create = (title) =>
        f.json('POST', '/api/projects', {
          requestId: randomUUID(),
          fields: {
            title,
            goal: '验收合成成果',
            acceptance: '核对固定版依据',
            employeeIds: [staff.employee.id],
          },
        })
      project = await create('负责的项目')
      other = await create('其他项目')
      task = await openProjectReportTask(f.json, project, staff.team, '自己的报告')
      otherTask = await openProjectReportTask(f.json, other, staff.team, '另一个项目的报告')
      const report = await task.submit(0, '固定版报告')
      await otherTask.submit(0, '另一个项目的报告')
      const submitRequests = []
      const callbacks = []
      const fetch = globalThis.fetch
      t.mock.method(globalThis, 'fetch', async (url, init) => {
        const { pathname, origin } = new URL(url)
        if (listener && origin === f.base && pathname.startsWith('/node/employee-dialogues/')) {
          callbacks.push(pathname)
          throw Error('This Node can accept connections from the platform only')
        }
        if (!listener && origin === f.base && pathname.endsWith('/milestones') && init?.body) {
          const { call } = JSON.parse(init.body)
          if (call.kind === 'submit' && call.delivery.reports[0].taskId === task.taskId) {
            submitRequests.push(call.delivery.requestId)
            const response = await fetch(url, init)
            if (submitRequests.length === 1 && response.ok) {
              await response.arrayBuffer()
              throw new TypeError('Lose one committed receipt')
            }
            return response
          }
        }
        return fetch(url, init)
      })
      const chat = await f.open(staff, project.id)
      const { reply, r } = await f.send(chat.id, '提交引用第一版报告的阶段成果。')
      assert.equal(r.nodeId, staff.node)
      assert.equal(reply.body, '已提交给本人验收。')
      const stage = '/api/projects/' + project.id + '/milestones/' + project.id + '/deliveries'
      const history = await f.json('GET', stage)
      assert.equal(history.items.length, 1)
      const [saved] = history.items
      const content = await f.json(
        'GET',
        '/api/projects/' + project.id + '/milestone-deliveries/' + saved.id,
      )
      assert.equal(content.body, body)
      assert.deepEqual(content.author, { kind: 'employee', id: staff.employee.id })
      assert.deepEqual(
        content.reports.map((item) => item.reportId),
        [report.reportId],
      )
      assert.ok((await f.json('GET', '/workbench/attention/' + saved.id)).projectId === project.id)
      const range = '?from=1&through=' + reply.cursor
      const collection = '/conversations/' + chat.id + '/milestone-deliveries'
      const projectReceipts = '/conversations/' + chat.id + '/project-receipts'
      const source = {
        conversationId: chat.id,
        messageId: reply.id,
        executionId: r.executionId,
        projectId: project.id,
        employeeId: staff.employee.id,
      }
      const card = {
        ...source,
        id: saved.id,
        version: 1,
        title: submitArgs.title,
        status: 'submitted',
      }
      assert.deepEqual(await f.json('GET', collection + range), {
        conversationId: chat.id,
        items: [card],
        next: null,
      })
      assert.equal(
        (await f.api('GET', collection + range + '&asEmployee=' + staff.employee.id)).status,
        403,
      )
      assert.equal((await f.api('GET', collection + range + '&after=broken')).status, 400)
      assert.deepEqual(
        (await f.json('GET', collection + range + '&after=' + saved.id + '.' + reply.id)).items,
        [],
      )
      const projectPath = '/api/projects/' + project.id
      const { items: adjustments } = await f.json('GET', projectPath + '/adjustments')
      assert.equal(adjustments.length, 2)
      const proposal = await f.json('GET', projectPath + '/adjustments/' + adjustments[0].id)
      assert.deepEqual(proposal.settings, { scope: '核对新增范围' })
      assert.deepEqual(proposal.impact, { taskIds: [task.taskId], budget: '沿用额度' })
      assert.equal(proposal.authorId, staff.employee.id)
      const plan = await f.json('GET', projectPath + '/adjustments/' + adjustments[1].id)
      assert.deepEqual(
        plan.settings.milestones.map(({ title, acceptance, taskIds }) => ({
          title,
          acceptance,
          taskIds,
        })),
        [{ title: '计划中的核对阶段', acceptance: '核对固定版依据', taskIds: [task.taskId] }],
      )
      assert.equal(plan.previous.milestones[0].id, project.id)
      assert.equal((await f.json('GET', projectPath + '/milestones')).milestones[0].implicit, true)
      assert.equal((await f.json('GET', projectPath)).scope, '')
      const unsigned = await fetch(
        f.base + '/node/employee-dialogues/' + r.executionId + '/milestones',
        {
          method: 'POST',
          body: '{}',
          headers: { 'content-type': 'application/json' },
        },
      )
      assert.equal(unsigned.status, 403)
      await unsigned.body?.cancel()
      await f.json('POST', projectPath + '/milestone-deliveries/' + saved.id + '/review', {
        requestId: randomUUID(),
        decision: 'accept',
        checks: [true],
        reason: '完成项目',
      })
      assert.equal((await f.json('GET', projectPath)).state, 'completed')
      completed = true
      const reviewChat = await f.open(staff, project.id, 'new')
      const firstReview = await f.send(reviewChat.id, '请提交项目复盘。')
      assert.equal(firstReview.reply.body, '项目复盘已送交本人。')
      const { items: versions } = await f.json('GET', projectPath + '/retrospectives')
      assert.equal(versions.length, 1)
      const summary = await f.json('GET', projectPath + '/retrospectives/' + versions[0].id)
      assert.deepEqual(summary.content, retrospective)
      assert.deepEqual(summary.author, { kind: 'employee', id: staff.employee.id })
      assert.equal(
        (await f.json('GET', '/workbench/attention/' + summary.id)).sourceKind,
        'project-retrospective',
      )
      retrospectiveBase = 1
      const newerChat = await f.open(staff, project.id, 'new')
      assert.equal(
        (await f.send(newerChat.id, '请保存第二版复盘。')).reply.body,
        '项目复盘已送交本人。',
      )
      const revised = (await f.json('GET', projectPath + '/retrospectives')).items[0]
      assert.equal(revised.version, 2)
      assert.notEqual(revised.id, summary.id)
      assert.deepEqual(callbacks, [])
      if (!listener) assert.equal(submitRequests.length, 2)
      assert.ok(submitRequests.every((id) => id === submitRequests[0]))
      plain = true
      const direct = await f.open(staff)
      assert.equal((await f.send(direct.id, '直接询问项目。')).reply.body, '只办理员工直聊。')
      for (const unrelated of [direct.id, reviewChat.id]) {
        assert.deepEqual(
          (
            await f.json(
              'GET',
              '/conversations/' +
                unrelated +
                '/milestone-deliveries?from=1&through=9223372036854775807',
            )
          ).items,
          [],
        )
      }
      assert.deepEqual(unexpected, [])

      await staff.stop()
      const accepted = await f.json('GET', collection + range)
      assert.deepEqual(accepted.items, [{ ...card, status: 'accepted' }])
      const toolCalls = async (conversation, cursor, options = '') =>
        (
          await f.json(
            'GET',
            '/conversations/' + conversation + '/tool-activity?from=1&through=' + cursor + options,
          )
        ).items.map((item) => item.call)
      const originalTools = await toolCalls(chat.id, reply.cursor)
      const [planCall, proposalCall] = originalTools.filter(
        (call) => call.name === adjustmentTool && call.state === 'succeeded',
      )
      const failedDelivery = originalTools.find(
        (call) => call.name === submitTool && call.state === 'failed',
      )
      const deliveryCall = originalTools.find(
        (call) => call.name === submitTool && call.state === 'succeeded',
      )
      assert.ok(planCall && proposalCall && failedDelivery && deliveryCall)
      assert.ok(originalTools.every((call) => !Object.hasOwn(call, 'projectReceipt')))
      const verifiedTools = await toolCalls(chat.id, reply.cursor, '&projectReceipts=1')
      assert.deepEqual(
        verifiedTools.flatMap((call) =>
          call.projectReceipt ? [[call.id, call.projectReceipt]] : [],
        ),
        [
          [planCall.id, { id: plan.id, kind: 'adjustment' }],
          [deliveryCall.id, { id: saved.id, kind: 'milestone' }],
          [proposalCall.id, { id: proposal.id, kind: 'adjustment' }],
        ],
      )
      const withoutPositions = await f.json('GET', projectReceipts + range)
      assert.ok(withoutPositions.items.every((item) => !Object.hasOwn(item, 'toolPosition')))
      const withPositions = projectReceipts + range + '&toolPositions=1'
      const submitted = await f.json('GET', withPositions)
      const expected = [
        { ...accepted.items[0], kind: 'milestone', toolPosition: deliveryCall.id },
        ...[plan, proposal].map(({ id, reason, status }, index) => ({
          ...source,
          id,
          kind: 'adjustment',
          reason,
          status,
          toolPosition: [planCall, proposalCall][index].id,
        })),
      ]
      assert.deepEqual(
        submitted.items,
        expected.sort((a, b) => a.id.localeCompare(b.id)),
      )
      const cursor = expected[0].id + '.' + reply.id
      assert.deepEqual(
        (await f.json('GET', withPositions + '&after=' + cursor)).items,
        expected.slice(1),
      )
      const retrospectivePage =
        '/conversations/' +
        reviewChat.id +
        '/project-receipts?from=1&through=' +
        firstReview.reply.cursor +
        '&toolPositions=1'
      const retrospectiveCall = (await toolCalls(reviewChat.id, firstReview.reply.cursor)).find(
        (call) => call.name === submitRetrospective && call.state === 'succeeded',
      )
      assert.ok(retrospectiveCall)
      assert.deepEqual((await f.json('GET', retrospectivePage)).items, [
        {
          ...source,
          id: summary.id,
          kind: 'retrospective',
          version: 1,
          toolPosition: retrospectiveCall.id,
          conversationId: reviewChat.id,
          messageId: firstReview.reply.id,
          executionId: firstReview.r.executionId,
        },
      ])
      assert.equal(
        (await f.api('GET', retrospectivePage + '&asEmployee=' + staff.employee.id)).status,
        403,
      )
      f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
      await f.ctx.lifecycle.flush()
      const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
      t.after(() => browser.close())
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: listener ? { width: 390, height: 844 } : { width: 1366, height: 900 },
      })
      assert.ok(
        (
          await context.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      const page = await context.newPage()
      const collectionRoute = (url) => url.pathname === projectReceipts
      const refreshStarted = Promise.withResolvers(),
        releaseRefresh = Promise.withResolvers()
      t.after(() => releaseRefresh.resolve())
      let holdRefresh = false
      let corrupt = true,
        corruptedReads = 0,
        swapPositions = false,
        omitProposalPosition = false
      await page.exposeFunction('allowProjectReceiptRetry', () => {
        corrupt = false
        omitProposalPosition = false
      })
      const wrong = { ...submitted, items: [{ ...submitted.items[0], executionId: randomUUID() }] }
      await page.route(collectionRoute, async (route) => {
        if (holdRefresh) {
          refreshStarted.resolve()
          await releaseRefresh.promise
        }
        if (swapPositions || omitProposalPosition)
          return route.fulfill({
            json: {
              conversationId: chat.id,
              items: expected.map((item) => {
                if (omitProposalPosition)
                  return item.id === proposal.id ? { ...item, toolPosition: undefined } : item
                if (item.id === plan.id) return { ...item, toolPosition: proposalCall.id }
                if (item.id === proposal.id) return { ...item, toolPosition: planCall.id }
                return item
              }),
              next: null,
            },
          })
        if (!corrupt) return route.continue()
        await route.fulfill({ json: wrong })
        corruptedReads++
      })
      await page.goto(f.base + '/#conversation=' + chat.id, { waitUntil: 'commit' })
      const cardButton = (id) =>
        page.getByRole('log').locator('[data-object-id="' + id + '"] button')
      async function openTool(execution, call, id) {
        const group = page.locator('[data-chat-group-key="' + execution + ':' + call.group + '"]')
        const toggle = group.locator('button[data-process-activity]').first()
        await toggle.waitFor()
        if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.press('Enter')
        const card = group.locator(
          '[data-tool-project-receipt="' + call.id + '"] [data-object-id="' + id + '"] button',
        )
        await card.waitFor()
        return { group, card }
      }
      const control = cardButton(saved.id)
      const retry = page
        .getByRole('alert')
        .filter({ hasText: /项目/ })
        .getByRole('button', { name: '重试' })
      await retry.waitFor()
      assert.ok(corruptedReads > 0)
      assert.equal(await control.count(), 0)
      // Keep returning the bad receipt until the workbench's retry control is activated.
      await page.evaluate(() => {
        globalThis.document.addEventListener(
          'click',
          (event) => {
            const button = event.target.closest('button')
            if (
              event.isTrusted &&
              button?.textContent.trim() === '重试' &&
              button.closest('[role="alert"]')?.textContent.includes('项目')
            )
              void globalThis.allowProjectReceiptRetry()
          },
          true,
        )
      })
      await retry.press('Enter')
      await control.waitFor()
      assert.equal(corrupt, false)
      assert.equal(await control.count(), 1)
      assert.equal(
        await control.evaluate((button, messageId) => {
          const original = button.ownerDocument.querySelector(
            '[data-message-id="' + messageId + '"]',
          )
          if (!original) return false
          return Boolean(
            original.compareDocumentPosition(button) &
            button.ownerDocument.defaultView.Node.DOCUMENT_POSITION_FOLLOWING,
          )
        }, reply.id),
        true,
      )
      const deliveryTool = await openTool(r.executionId, deliveryCall, saved.id)
      assert.equal(
        await deliveryTool.group
          .locator('[data-tool-project-receipt="' + failedDelivery.id + '"]')
          .count(),
        0,
      )
      const toolRow = deliveryTool.group.locator('[data-tool-call="' + deliveryCall.id + '"]')
      await deliveryTool.card.focus()
      assert.equal(
        await deliveryTool.card.evaluate((el) => el === el.ownerDocument.activeElement),
        true,
      )
      holdRefresh = true
      const { workspace } = await f.json('GET', '/api/session')
      await f.ctx.database.transaction((client) =>
        appendWorkbenchChange(client, workspace.id, { kind: 'workChanged' }),
      )
      try {
        await refreshStarted.promise
        await deliveryTool.card.waitFor({ state: 'hidden' })
        assert.equal(await toolRow.evaluate((el) => el === el.ownerDocument.activeElement), true)
      } finally {
        holdRefresh = false
        releaseRefresh.resolve()
      }
      await deliveryTool.card.waitFor()
      await page.keyboard.press('Tab')
      assert.equal(
        await deliveryTool.card.evaluate((el) => el === el.ownerDocument.activeElement),
        true,
      )
      await page.keyboard.press('Enter')
      await page.waitForURL(
        (url) => new URLSearchParams(url.hash.split('?')[1]).get('delivery') === saved.id,
      )
      const delivered = page.locator('[data-milestone-delivery="' + saved.id + '"]')
      await delivered.getByText(body).waitFor()
      const evidence = delivered.getByRole('link', { name: /自己的报告/ })
      const reportRoute = new URLSearchParams((await evidence.getAttribute('href')).split('?')[1])
      assert.equal(reportRoute.get('item'), task.taskId)
      assert.equal(reportRoute.get('report'), '1')

      await page.goBack()
      const proposalTool = await openTool(r.executionId, proposalCall, proposal.id)
      const planTool = await openTool(r.executionId, planCall, plan.id)
      swapPositions = true
      await f.ctx.database.transaction((client) =>
        appendWorkbenchChange(client, workspace.id, { kind: 'workChanged' }),
      )
      const mismatched = proposalTool.group.locator(
        '[data-tool-project-receipt="' + proposalCall.id + '"] [data-object-id="' + plan.id + '"]',
      )
      const retryTool = proposalTool.group.getByRole('alert').getByRole('button', { name: '重试' })
      await mismatched.or(retryTool.first()).waitFor()
      assert.equal(
        await mismatched.count(),
        0,
        'the call must never link to a different adjustment',
      )
      assert.equal(await proposalTool.card.count(), 0)
      assert.equal(await planTool.card.count(), 0)
      await cardButton(plan.id).waitFor()
      await cardButton(proposal.id).waitFor()
      swapPositions = false
      await retryTool.first().press('Enter')
      await proposalTool.card.waitFor()
      await planTool.card.waitFor()

      omitProposalPosition = true
      await f.ctx.database.transaction((client) =>
        appendWorkbenchChange(client, workspace.id, { kind: 'workChanged' }),
      )
      const proposalReceipt = proposalTool.group.locator(
        '[data-tool-project-receipt="' + proposalCall.id + '"]',
      )
      const retryMissingPosition = proposalReceipt
        .getByRole('alert')
        .getByRole('button', { name: '重试' })
      await retryMissingPosition.waitFor({ timeout: 10000 })
      assert.equal(await proposalTool.card.count(), 0)
      await planTool.card.waitFor()
      await cardButton(proposal.id).waitFor()
      await retryMissingPosition.press('Enter')
      await proposalTool.card.waitFor()
      assert.equal(omitProposalPosition, false)
      await proposalTool.card.press('Enter')
      const showsReview = (id) => (url) =>
        url.hash.startsWith('#attention?') &&
        new URLSearchParams(url.hash.split('?')[1]).get('item') === id
      await page.waitForURL(showsReview(proposal.id))
      const adjustment = page.locator('[data-project-adjustment="' + proposal.id + '"]')
      await adjustment.getByText(proposal.reason, { exact: true }).waitFor()
      await adjustment.getByText(/核对新增范围/).waitFor()

      await page.goto(f.base + '/#conversation=' + reviewChat.id, { waitUntil: 'commit' })
      await cardButton(summary.id).waitFor()
      assert.equal(await cardButton(revised.id).count(), 0)
      const retrospectiveTool = await openTool(
        firstReview.r.executionId,
        retrospectiveCall,
        summary.id,
      )
      await retrospectiveTool.card.press('Enter')
      await page.waitForURL(showsReview(summary.id))
      await page
        .locator('[data-project-retrospective="' + summary.id + '"]')
        .getByText(retrospective.nextTime)
        .waitFor()
      assert.equal((await f.json('GET', projectPath)).scope, '')
      // Two successes claiming one object cannot establish its position in the tool list.
      await f.ctx.database.pool.query(
        'UPDATE conversation_tool_calls SET project_receipt=$3 WHERE execution_id=$1 AND position=$2',
        [r.executionId, proposalCall.id, { id: plan.id, kind: 'adjustment' }],
      )
      const contradicted = await f.json('GET', withPositions)
      assert.deepEqual(
        contradicted.items,
        expected.map((item) =>
          item.kind === 'adjustment' ? { ...item, toolPosition: null } : item,
        ),
      )
      await page.unrouteAll({ behavior: 'wait' })
    },
  )
}
