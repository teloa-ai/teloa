import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { textProvider } from './auxiliary-fixture.mjs'
import { sourceReport } from './handoff-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'

test(
  'a different team receives only selected fields, a fixed report and granted files; revisions return to the original task',
  { timeout: 120000 },
  async (t) => {
    const { ctx, dir, json, api, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const a = await recordTeam(json, '派出团队'),
      b = await recordTeam(json, '复核团队'),
      journal = new NodeJournal(':memory:')
    let first, second, worker, node, connected
    const abort = new AbortController()
    closePeers(async () => {
      abort.abort()
      await connected?.catch(() => {})
      await node?.stop()
      await first?.peer.stop()
      await second?.peer.stop()
      await worker?.close()
      journal.close()
    })
    const unshared = join(dir, 'unselected.txt')
    await writeFile(unshared, 'unselected-fixture-body')
    const seen = [],
      paths = []
    let current
    const service = await textProvider(t, ({ body }) => {
      const replies = body.messages.filter((m) => m.role === 'tool')
      if (!replies.length) {
        current.tools = (body.tools ?? []).map((entry) => entry.function.name)
        current.prompt = JSON.stringify(body.messages.filter((m) => m.role === 'user'))
        return { tool: 'read', args: { file_path: unshared } }
      }
      const previous = JSON.stringify(replies.at(-1).content)
      if (replies.length === 1) {
        current.denied = previous
        return { tool: 'read', args: { file_path: current.file } }
      }
      if (replies.length === 2) {
        current.local = previous
        return { tool: 'read_image', args: { file_path: unshared } }
      }
      current.deniedImage = previous
      return {
        stream: true,
        text: JSON.stringify({
          action: 'submit',
          report: {
            title: '接手方报告',
            body: '已核对收到的文件。',
            basis: current.c.source.basis,
            evidence: current.c.handoff.editions
              .flatMap((e) => e.files)
              .map(({ id, recordVersionId, digest }) => ({ id, recordVersionId, digest })),
            gaps: [],
          },
        }),
      }
    })
    first = await activateTeamEmployee(json, a, endpoint)
    second = await activateTeamEmployee(json, b, endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'synthetic',
      url: service.url,
      secret: { mode: 'none' },
    })
    await second.peer.stop()
    const { root, fact, sourceTask, actions, send, pin, main, privateFile, submitted } =
      await sourceReport(ctx, json, a)
    const extra = await pin('第二次补充的材料'),
      employee = b.employees[0].id
    const project = await send('/api/projects', {
      fields: {
        title: '协作核对',
        goal: '复核一份固定的报告',
        employeeIds: [a.employees[0].id, employee],
        leaderId: a.employees[0].id,
      },
    })
    const input = {
      requestId: randomUUID(),
      employeeId: employee,
      projectId: project.id,
      title: '独立复核',
      goal: '核对所送材料',
      criteria: '按项引用可读证据',
      share: {
        factId: fact.id,
        fields: ['severity'],
        report: { id: submitted.reportId, version: 1, includeBody: true },
        evidence: [main],
      },
    }
    const path = sourceTask + '/handoffs'
    assert.equal((await api('POST', path, input, '')).status, 401)
    assert.equal((await api('POST', path, { ...input, employeeId: a.employees[0].id })).status, 422)
    assert.equal(
      (await api('POST', path, { ...input, share: { ...input.share, fields: ['unknown'] } }))
        .status,
      422,
    )
    assert.equal((await json('GET', '/workbench/attention')).pending, 1)
    const [h, again] = await Promise.all([json('POST', path, input), json('POST', path, input)])
    assert.deepEqual(h, again)
    assert.equal((await api('POST', path, { ...input, title: '替换交办内容' })).status, 409)
    assert.equal((await json('GET', sourceTask)).state, 'waiting')
    assert.equal((await json('GET', '/workbench/attention')).pending, 0)
    const parallel = await send(path, { ...input, requestId: randomUUID(), title: '第二项交接' })
    await send('/api/teams/' + b.id + '/assignments/' + parallel.childTask + '/control', {
      action: 'cancel',
      reason: '这一项无需再查',
    })
    assert.equal((await json('GET', sourceTask)).state, 'waiting')
    assert.equal((await json('GET', '/workbench/attention')).pending, 0)
    assert.equal((await json('GET', '/api/handoffs/' + parallel.id)).events[0].kind, 'cancel')
    const reviewSource = {
      action: 'review',
      decision: 'accept',
      reportId: submitted.reportId,
      version: 1,
      reason: '本人核对',
    }
    assert.equal(
      (await api('POST', actions, { requestId: randomUUID(), ...reviewSource })).status,
      409,
    )
    const target = '/api/teams/' + b.id + '/assignments/' + h.childTask,
      share = '/api/handoffs/' + h.id,
      audience = '?asEmployee=' + employee
    const data = await json('GET', share + audience)
    assert.deepEqual(data.materials[0].fields, { severity: 'high' })
    assert.deepEqual(
      data.materials[0].files.map((f) => f.id),
      [main.id],
    )
    assert.equal(data.materials[0].report.body, '以这个版本作复核。')
    assert.ok(!JSON.stringify(data).includes('仅本队可读'))
    const download = share + '/editions/' + h.edition + '/files/'
    assert.equal(await (await api('GET', download + main.id + audience)).text(), '准许交接的材料')
    assert.equal((await api('GET', download + privateFile.id + audience)).status, 404)
    assert.equal(
      (await api('GET', root + '/evidence/' + main.id + '/content' + audience)).status,
      404,
    )
    assert.equal((await api('GET', sourceTask + '/delivery/versions/1' + audience)).status, 404)
    const driver = createDshDriver({
      home: join(dir, 'engine'),
      workspace: dir,
      modelKey: async () => '',
    })
    node = new TeloaNode(journal, second.pairing, async (turn) => {
      const c = JSON.parse(turn.text.split('\nWork context: ')[1])
      assert.equal(turn.sharedFiles.length, 1)
      current = { c, file: turn.sharedFiles[0].path }
      paths.push(current.file)
      seen.push(current)
      return driver(turn)
    })
    const ready = Promise.withResolvers()
    connected = node.connect(endpoint, ready.resolve, abort.signal)
    void connected.catch(() => {})
    await Promise.race([
      ready.promise,
      connected.then(() => {
        throw Error('Node closed before admission')
      }),
    ])
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    await until(
      () => json('GET', target),
      (r) => r.state === 'awaiting-review',
      'first returned report',
    )
    const r1 = await json('GET', target + '/delivery/versions/1' + audience)
    assert.match(seen[0].local, /准许交接的材料/u)
    for (const tool of ['read', 'read_image']) assert.ok(seen[0].tools.includes(tool))
    for (const tool of ['write', 'edit', 'glob', 'grep', 'bash', 'pwsh'])
      assert.ok(!seen[0].tools.includes(tool))
    assert.ok(seen[0].prompt.includes(seen[0].file))
    assert.match(seen[0].denied, /outside_shared_files/)
    assert.match(seen[0].deniedImage, /outside_shared_files/)
    assert.doesNotMatch(seen[0].denied, /unselected-fixture-body/)
    assert.equal(seen[0].c.employeeId, employee)
    assert.ok(!JSON.stringify(seen[0]).includes('private-external-key'))
    assert.ok(!JSON.stringify(seen[0]).includes(privateFile.id))
    assert.deepEqual(r1.files[0].shared, { handoffId: h.id, editionId: h.edition })
    const results = await json('GET', share)
    assert.ok(results.events.some((x) => x.reportId === r1.id && x.kind === 'submit'))
    const returned = root + '/records/' + fact.recordId + '/handoffs',
      sourceReader = '?asEmployee=' + a.employees[0].id
    const firstReturn = await json('GET', returned + sourceReader)
    assert.equal(firstReturn.items.find((x) => x.id === h.id).reportId, r1.id)
    assert.equal(firstReturn.items.find((x) => x.id === h.id).status, 'submitted')
    assert.equal(
      (await json('GET', returned + '/' + h.id + '/reports/1' + sourceReader)).body,
      '已核对收到的文件。',
    )
    assert.equal((await api('GET', returned + '/' + h.id + '/reports/1' + audience)).status, 404)
    await worker.stopWorker()
    const childCommands = target + '/delivery/commands'
    await send(childCommands, {
      action: 'review',
      decision: 'return',
      reportId: r1.id,
      version: 1,
      reason: '请核对补充的材料',
    })
    const supplement = await send(share + '/supplements', {
      expectedRevision: 1,
      reason: '补充另一份证据',
      share: { factId: fact.id, fields: ['status'], evidence: [extra] },
    })
    await send(share + '/changes', {
      expectedRevision: supplement.revision,
      reason: '撤回第一份文件',
      action: { kind: 'withdraw-file', editionId: h.edition, evidenceId: main.id },
    })
    assert.equal((await api('GET', download + main.id + audience)).status, 404)
    assert.equal((await json('GET', target + '/delivery' + audience)).versions.length, 0)
    worker.startWorker()
    await until(
      () => json('GET', target + '/delivery'),
      (r) => r.latestVersion === 2,
      'revised report on the same child task',
    )
    const r2 = await json('GET', target + '/delivery/versions/2' + audience)
    assert.match(seen[1].local, /第二次补充的材料/u)
    assert.doesNotMatch(seen[1].local, /准许交接的材料/u)
    assert.ok(!seen[1].prompt.includes(seen[0].file))
    await send(childCommands, {
      action: 'review',
      decision: 'accept',
      reportId: r2.id,
      version: 2,
      reason: '按补充材料核对通过',
    })
    assert.equal((await json('GET', sourceTask)).state, 'awaiting-review')
    assert.equal((await json('GET', target)).state, 'completed')
    assert.ok(
      (await json('GET', sourceTask + '/handoffs')).items.some(
        (item) => item.childTask === h.childTask,
      ),
    )
    assert.equal((await json('GET', '/workbench/attention')).pending, 1)
    const accepted = await json('GET', returned + '/' + h.id + '/reports/2' + sourceReader)
    assert.deepEqual(accepted.versions, [2, 1])
    assert.equal(accepted.status, 'accepted')
    assert.deepEqual(
      accepted.files.map((f) => f.id),
      [extra.id],
    )
    await worker.stopWorker()
    await send(childCommands, {
      action: 'request-revision',
      reportId: r2.id,
      version: 2,
      reason: '原任务办理中，再核对一次',
    })
    assert.equal((await json('GET', sourceTask)).state, 'waiting')
    assert.equal((await json('GET', '/workbench/attention')).pending, 0)
    await send(target + '/control', { action: 'cancel', reason: '结束补查，保留先前验收记录' })
    assert.equal((await json('GET', sourceTask)).state, 'awaiting-review')
    assert.equal((await send(actions, reviewSource)).state, 'completed')
    for (const name of paths) await assert.rejects(stat(name), { code: 'ENOENT' })
  },
)
