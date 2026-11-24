import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../../packages/teloa/platform/lib/domains/workbench/index.js'
import { actionTarget } from '../background/action-target.mjs'
import { teamTurnWorker } from '../background/team-turn-worker.mjs'
import { officialTeam, publishRecords, recordSource } from '../business-fixture.mjs'
import { employeeDialogueFixture } from '../employee-dialogue-fixture.mjs'

// Both input methods start with their own conversation, pending approval and versioned report.
export async function dailyWorkFixture(t) {
  let worker, target
  t.after(async () => {
    try {
      await worker?.close()
    } finally {
      await target?.close()
    }
  })
  const f = await employeeDialogueFixture(t)
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const person = await f.staff('设备值班团队', {
    source: { ...officialTeam, version: '1.1.0' },
    driver: async (turn) => {
      const context = turn.text.split('\nWork context: ')[1]
      if (!context) return '设备巡查交接已就绪。'
      const { source } = JSON.parse(context)
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '设备巡查小结',
          body: '已核对当班巡查清单。',
          basis: source.basis,
          evidence: [],
          gaps: [],
        },
      })
    },
  })
  const { team, employee } = person
  const chat = await f.open(person)
  const { reply } = await f.send(chat.id, '交接本班设备巡查。')
  const source = await recordSource(f.json, team, '设备值班来源')
  const [fact, ticketFact] = await publishRecords(f.ctx, f.json, team, source, [
    {
      externalId: 'device-42',
      fields: { title: '设备四十二号读数', status: 'open', severity: 'high' },
    },
    {
      externalId: 'device-43',
      fields: { title: '设备交接工单', status: 'open', severity: 'high' },
    },
  ])
  const root = '/api/teams/' + team.id
  const resource = (key) => team.resources.find((row) => row.resource.key === key).id
  const grants = root + '/employees/' + employee.id
  await f.json('POST', grants + '/record-grants', {
    recordTypeId: fact.recordTypeId,
    sourceId: source.id,
    evidence: true,
  })
  const evidenceText = '设备四十二号的值班记录已由两人签收。'
  const file = await f.json(
    'POST',
    root + '/records/' + fact.recordId + '/versions/' + fact.recordVersionId + '/evidence',
    {
      requestId: randomUUID(),
      title: '设备签收记录',
      digest: sha256(evidenceText),
      content: { kind: 'excerpt', text: evidenceText },
    },
  )
  const assign = (factId) =>
    f.json('POST', root + '/assignments', {
      requestId: randomUUID(),
      action: 'assign',
      planId: resource('triage-new-alerts'),
      factId,
    })
  const assigned = await assign(fact.id)
  const assignment = root + '/assignments/' + assigned.taskId
  const delivery = assignment + '/delivery'
  await f.json('POST', delivery + '/commands', { requestId: randomUUID(), action: 'take-over' })
  const report = await f.json('POST', delivery + '/commands', {
    requestId: randomUUID(),
    action: 'submit',
    expectedVersion: 0,
    report: {
      title: '设备读数核对报告',
      body: '请核对本班的原始签收记录。',
      gaps: [],
      basis: { factId: fact.id, recordVersionId: fact.recordVersionId },
      evidence: [{ id: file.id, digest: file.digest, recordVersionId: fact.recordVersionId }],
    },
  })
  assert.equal(report.state, 'awaiting-review')

  const token = randomUUID()
  target = await actionTarget(join(f.dir, 'daily-ticket.sqlite'), token)
  const credential = await f.json('POST', '/api/credentials', {
    teamId: team.id,
    name: '测试单据',
    value: token,
  })
  const account = await f.json('POST', '/api/accounts', {
    teamId: team.id,
    kind: 'account',
    name: '本班经办人',
    settings: { principal: 'shift', secret: { mode: 'platform', credentialId: credential.id } },
  })
  const connection = await f.json('POST', '/api/accounts', {
    teamId: team.id,
    kind: 'connection',
    name: '测试单据簿',
    settings: { url: target.url('desk'), secret: { mode: 'none' } },
  })
  const app = resource('investigation-tickets')
  await f.json('PUT', root + '/resources/' + app + '/bindings', {
    type: 'connection',
    reference: connection.id,
  })
  await f.json('PUT', root + '/resources/' + employee.resourceId + '/bindings', {
    type: 'account',
    reference: account.id,
  })
  await f.json('PUT', root + '/resources/' + employee.resourceId + '/enabled', { enabled: true })
  for (const tool of ['create-ticket', 'find-ticket']) {
    await f.json('POST', grants + '/grants', { tool, applicationId: app, accountId: account.id })
  }
  const ticketTask = await assign(ticketFact.id)
  const response = await f.api('POST', root + '/assignments/' + ticketTask.taskId + '/actions', {
    requestId: randomUUID(),
    actionId: resource('request-ticket'),
    parameters: { subject: '设备交接签收', description: '核对当班记录的批准依据。' },
  })
  const approval = await response.json()
  assert.equal(response.status, 200, JSON.stringify(approval))
  assert.equal(target.record(approval.operationId), undefined)
  worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
  return {
    ...f,
    chat,
    reply,
    file,
    evidenceText,
    report,
    approval,
    target,
    delivery,
    assigned,
    messageTasks: '/conversations/' + chat.id + '/messages/' + reply.id + '/tasks',
  }
}
