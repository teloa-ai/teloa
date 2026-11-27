import { randomUUID } from 'node:crypto'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { recordSource, publishRecords } from './business-fixture.mjs'

export async function sourceReport(ctx, json, a, body = '以这个版本作复核。', summary) {
  const root = '/api/teams/' + a.id,
    source = await recordSource(json, a, '合成读数')
  const [fact] = await publishRecords(ctx, json, a, source, [
    {
      externalId: 'private-external-key',
      fields: {
        title: '仅本队可读的合成说明',
        severity: 'high',
        status: 'open',
        ...(summary ? { summary } : {}),
      },
    },
  ])
  const grant = await json('POST', root + '/employees/' + a.employees[0].id + '/record-grants', {
    recordTypeId: fact.recordTypeId,
    sourceId: source.id,
    evidence: true,
  })
  const task = await json('POST', root + '/assignments', {
    requestId: randomUUID(),
    action: 'assign',
    planId: a.resources.find((r) => r.resource.kind === 'plan').id,
    factId: fact.id,
  })
  const sourceTask = root + '/assignments/' + task.taskId,
    actions = sourceTask + '/delivery/commands',
    send = (path, cmd) => json('POST', path, { requestId: randomUUID(), ...cmd })
  await send(actions, { action: 'take-over' })
  async function pin(name) {
    const row = await send(
      root + '/records/' + fact.recordId + '/versions/' + fact.recordVersionId + '/evidence',
      { title: name + '.txt', digest: sha256(name), content: { kind: 'excerpt', text: name } },
    )
    return { id: row.id, recordVersionId: fact.recordVersionId, digest: row.digest }
  }
  const main = await pin('准许交接的材料'),
    privateFile = await pin('原团队的其他材料')
  const submitted = await send(actions, {
    action: 'submit',
    expectedVersion: 0,
    report: {
      title: '原报告',
      body,
      basis: { factId: fact.id, recordVersionId: fact.recordVersionId },
      gaps: [],
      evidence: [main, privateFile],
    },
  })
  return {
    root,
    source,
    fact,
    task,
    sourceTask,
    actions,
    send,
    pin,
    main,
    privateFile,
    submitted,
    grant,
  }
}
