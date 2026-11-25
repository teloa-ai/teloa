import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordSource } from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { consent, localServer, oauthTeam, syntheticIssuer } from './application-oauth-fixture.mjs'

test(
  'the collector reads with its own authorization and the team Node uses the employee grant for an approved business write',
  { timeout: 115000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      auth = await syntheticIssuer(t)
    const seen = [],
      tickets = new Map()
    const origin = await localServer(t, async (req, res) => {
      const url = new URL(req.url, 'http://localhost')
      const actor = auth.issued.get(req.headers.authorization?.replace(/^Bearer /iu, ''))
      const reply = (status, v) =>
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v))
      seen.push({ actor, path: url.pathname, method: req.method })
      if (url.pathname === '/history' && actor === 'meter-collector') {
        const at = '2026-01-02T12:00:00Z'
        return reply(200, {
          format: 'teloa.changes/v1',
          batchKey: 'once',
          nextCursor: 'next',
          hasMore: false,
          coverage: { from: at, to: at },
          gaps: [],
          items: [
            {
              eventKey: 'created',
              revision: '1',
              order: '1',
              record: {
                id: 'reading-1',
                title: 'Synthetic meter',
                severity: 'high',
                status: 'open',
                'changed-at': at,
              },
            },
          ],
        })
      }
      if (actor !== 'review-account') return reply(403, {})
      if (req.method === 'POST' && url.pathname === '/tickets') {
        const parts = []
        for await (const p of req) parts.push(p)
        const { operationId, digest } = JSON.parse(Buffer.concat(parts))
        const receipt = 'METER-' + operationId
        tickets.set(operationId, { operationId, digest, receipt })
        return reply(201, { reference: receipt })
      }
      const row = tickets.get(url.pathname.slice('/tickets/'.length))
      return reply(row ? 200 : 404, row ?? {})
    })
    const unit = await oauthTeam(f, '独立授权仪表', origin + '/mcp', { http: true }),
      team = unit.team,
      root = unit.root
    const source = await recordSource(f.json, team, '采集入口', origin + '/history')
    const sync =
      '/api/teams/' + team.id + '/sources/' + source.id + '/rules/' + source.ruleId + '/sync'
    const appId = (key) => team.resources.find((r) => r.resource.key === key).id
    const authApp = (id, connection) => ({
      path: root + '/applications/' + id + '/oauth',
      connection,
    })
    const collector = authApp(appId('alert-history'), source.connectionId)
    assert.equal((await f.api('POST', sync)).status, 409)
    assert.deepEqual(seen, [])
    auth.state.subject = 'meter-collector'
    const collectionLogin = await consent(f, auth, collector, source.collectorId)
    assert.equal((await f.api('GET', collectionLogin.callback)).status, 200)
    const collected = await f.json('POST', sync)
    assert.equal(collected.factIds.length, 1)
    const fact = await f.json(
      'GET',
      root + '/sources/' + source.id + '/facts/' + collected.factIds[0],
    )
    assert.equal(fact.externalId, 'reading-1')
    assert.deepEqual(seen, [{ actor: 'meter-collector', path: '/history', method: 'GET' }])
    const clock = await teamTurnWorker(f.ctx.database.pool.options.connectionString),
      journal = new NodeJournal(':memory:')
    let node, peer, running
    f.closePeers(async () => {
      try {
        await peer?.stop()
        await node?.stop()
        await running
      } finally {
        journal.close()
        await clock.close()
      }
    })
    const enabled = await activateTeamEmployee(f.json, team, f.endpoint, journal.key)
    peer = enabled.peer
    await peer.stop()
    peer = undefined
    node = new TeloaNode(journal, enabled.pairing, async (turn) => {
      const data = JSON.parse(turn.text.split('\nWork context: ')[1])
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '核对合成读数',
          body: '读数已收到。',
          basis: data.source.basis,
          evidence: [],
          gaps: [],
        },
      })
    })
    const ready = Promise.withResolvers()
    running = node.connect(f.endpoint, ready.resolve)
    void running.catch(() => {})
    await Promise.race([running, ready.promise])
    const person = root + '/employees/' + enabled.employee.id
    const employeeAccount = (await f.json('GET', root + '/accounts')).accounts.find(
      (a) => a.name === 'Synthetic analyst',
    ).id
    const connection = await f.json('POST', '/api/accounts', {
      teamId: team.id,
      name: '对接仪表工单',
      kind: 'connection',
      settings: { url: origin + '/tickets', secret: { mode: 'none' } },
    })
    const writeApp = appId('investigation-tickets')
    await f.json('PUT', root + '/resources/' + writeApp + '/bindings', {
      type: 'connection',
      reference: connection.id,
    })
    await f.json('POST', person + '/record-grants', {
      recordTypeId: fact.recordTypeId,
      sourceId: source.id,
      evidence: true,
    })
    for (const tool of ['create-ticket', 'find-ticket'])
      await f.json('POST', person + '/grants', {
        applicationId: writeApp,
        accountId: employeeAccount,
        tool,
      })
    const assigned = await f.json('POST', root + '/assignments', {
      requestId: randomUUID(),
      action: 'assign',
      planId: team.resources.find((r) => r.resource.kind === 'plan').id,
      factId: fact.id,
    })
    const actions = root + '/assignments/' + assigned.taskId + '/actions'
    assert.equal((await f.json('GET', actions)).actions[0].reason, 'oauth_login_required')
    auth.state.subject = 'review-account'
    const employeeLogin = await consent(f, auth, authApp(writeApp, connection.id), employeeAccount)
    assert.equal((await f.api('GET', employeeLogin.callback)).status, 200)
    const proposed = await f.json('POST', actions, {
      actionId: appId('request-ticket'),
      requestId: randomUUID(),
      parameters: { subject: '合成读数', description: '核对一次读数。' },
    })
    assert.equal(proposed.approval, 'pending')
    assert.equal(seen.filter((v) => v.method === 'POST').length, 0)
    await f.json('POST', '/api/approvals/' + proposed.approvalId + '/decisions', {
      decision: 'approved',
      digest: proposed.digest,
    })
    await until(
      () => f.json('GET', actions),
      (r) =>
        r.calls.some(
          (c) =>
            c.operationId === proposed.operationId && c.receipt === 'METER-' + proposed.operationId,
        ),
      'approved OAuth effect',
      25000,
    )
    assert.ok(tickets.has(proposed.operationId))
    assert.deepEqual(
      seen.filter((v) => v.method === 'POST'),
      [{ actor: 'review-account', path: '/tickets', method: 'POST' }],
    )
  },
)
