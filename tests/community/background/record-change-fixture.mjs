import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { NodeJournal, TeloaNode } from '../../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from '../protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from '../business-fixture.mjs'
import { teamTurnWorker } from './team-turn-worker.mjs'
import { listenForWork } from './listening-worker.mjs'
import { until } from '../compose-project.mjs'

export async function changeFixture(t, { direction = 'dial' } = {}) {
  const f = await protocolFixture(t, { pairAssistant: false })
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const team = await recordTeam(f.json, '本地巡检'),
    other = await recordTeam(f.json, '另一台账')
  const employee = team.employees[0],
    root = '/api/teams/' + team.id,
    changes = root + '/record-changes'
  function writer(ownerTeam) {
    const type = ownerTeam.resources.find((r) => r.resource.kind === 'record-type')
    return async (title, previous) =>
      f.json('POST', '/api/teams/' + ownerTeam.id + '/record-types/' + type.id + '/local-records', {
        requestId: randomUUID(),
        definitionVersionId: type.versionId,
        target: previous
          ? {
              kind: 'revise',
              recordId: previous.recordId,
              expectedVersionId: previous.recordVersionId,
            }
          : { kind: 'create' },
        fields: { title, severity: 'low', status: 'open' },
      })
  }
  const write = writer(team),
    a = await write('第一条'),
    b = await write('第二条'),
    foreign = await writer(other)('他队记录')
  const read = (id) => f.json('GET', root + '/records/' + id)
  const grants = root + '/employees/' + employee.id + '/record-grants'
  const allow = () =>
    f.json('POST', grants, {
      recordTypeId: team.resources.find((r) => r.resource.kind === 'record-type').id,
      sourceId: null,
      evidence: false,
    })
  const firstGrant = await allow()
  const journal = new NodeJournal(':memory:'),
    abort = new AbortController()
  let node, connected, listener, worker, enabled
  const disposers = []
  f.closePeers(async () => {
    abort.abort()
    await connected?.catch(() => {})
    await node?.stop()
    await listener?.close()
    await enabled?.peer.stop()
    await worker?.close()
    journal.close()
    for (const dispose of disposers) await dispose()
  })
  async function start(driver, model, prepareProject) {
    enabled = await activateTeamEmployee(
      f.json,
      team,
      f.endpoint,
      journal.key,
      model ?? {
        provider: 'openai-compatible',
        model: 'fixture',
        url: 'http://127.0.0.1:1/v1',
        secret: { mode: 'none' },
      },
    )
    await enabled.peer.stop()
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '巡检查错', goal: '核对本次工作记录', employeeIds: [employee.id] },
    })
    await prepareProject?.(project)
    const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee.id,
      title: '复核两条本地记录',
      goal: '核对 ' + a.factId + ' 和 ' + b.factId,
      criteria: '提交核对结果和更正建议',
    })
    const path = root + '/assignments/' + task.taskId
    const basis = { briefId: (await f.json('GET', path)).brief.id }
    node = new TeloaNode(journal, enabled.pairing, driver(basis))
    if (direction === 'listener') {
      listener = await listenForWork(f.json, node, enabled.pairing.binding.nodeId)
    } else {
      const ready = Promise.withResolvers()
      connected = node.connect(f.endpoint, ready.resolve, abort.signal)
      void connected.catch(() => {})
      await Promise.race([ready.promise, connected])
    }
    worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    return { task: task.taskId, path }
  }
  const waitReport = async (path, errors) =>
    until(
      async () => {
        if (errors.length) throw errors[0]
        const turns = await f.json('GET', path + '/runs')
        if (turns.turns.some((t) => t.reason))
          throw Error('Unexpected turn ' + JSON.stringify(turns.turns.map((t) => t.reason)))
        return f.json('GET', path + '/delivery')
      },
      (d) => d.versions.length === 1,
      'employee report with separate record changes',
      50000,
    )
  const draft = (key, title, rows) => ({
    kind: 'prepare',
    key,
    title,
    expectedRevision: 0,
    edits: rows.map(([r, value]) => ({ factId: r.factId, fields: { title: value } })),
  })
  const submit = (r) => ({
    kind: 'submit',
    changeId: r.changeId,
    revision: r.revision,
    digest: r.digest,
  })
  const decision = (r, action) => ({
    requestId: randomUUID(),
    action,
    revision: r.revision,
    digest: r.digest,
  })
  const report = (basis) =>
    JSON.stringify({
      action: 'submit',
      report: { title: '已完成复核', body: '请核对具体业务修改。', basis, evidence: [], gaps: [] },
    })
  return {
    dispose: (fn) => disposers.push(fn),
    f,
    team,
    other,
    employee,
    root,
    changes,
    write,
    read,
    grants,
    allow,
    firstGrant,
    a,
    b,
    foreign,
    start,
    waitReport,
    draft,
    submit,
    decision,
    report,
  }
}
