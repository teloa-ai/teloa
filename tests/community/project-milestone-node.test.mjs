import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { answer } from './model-response.mjs'
import { openProjectReportTask } from './project-report-fixture.mjs'

for (const listener of [false, true]) {
  const direction = listener ? 'platform connects to Node' : 'Node connects to platform'
  test(
    'the project lead uses fixed reports, proposes settings and submits a retrospective when ' +
      direction,
    { timeout: 100000 },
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
      const unexpected = []
      let staff,
        project,
        task,
        otherTask,
        other,
        plain = false,
        completed = false
      let submitArgs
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
              assert.equal(basis.version, 0)
              action = {
                tool: submitRetrospective,
                args: {
                  ...retrospective,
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
      assert.equal(
        (await f.send(reviewChat.id, '请提交项目复盘。')).reply.body,
        '项目复盘已送交本人。',
      )
      const { items: versions } = await f.json('GET', projectPath + '/retrospectives')
      assert.equal(versions.length, 1)
      const summary = await f.json('GET', projectPath + '/retrospectives/' + versions[0].id)
      assert.deepEqual(summary.content, retrospective)
      assert.deepEqual(summary.author, { kind: 'employee', id: staff.employee.id })
      assert.equal(
        (await f.json('GET', '/workbench/attention/' + summary.id)).sourceKind,
        'project-retrospective',
      )
      assert.deepEqual(callbacks, [])
      if (!listener) assert.equal(submitRequests.length, 2)
      assert.ok(submitRequests.every((id) => id === submitRequests[0]))
      plain = true
      const direct = await f.open(staff)
      assert.equal((await f.send(direct.id, '直接询问项目。')).reply.body, '只办理员工直聊。')
      assert.deepEqual(unexpected, [])
    },
  )
}
