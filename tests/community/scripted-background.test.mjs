import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import { test } from 'node:test'
import { BackgroundRuntime } from '../../packages/teloa/platform/lib/domains/orchestration/index.js'
import {
  operationCapability,
  chatCapability,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'

test(
  'scripted background admissions and uncertain writes reconcile against an independent registry',
  { timeout: 90_000 },
  async (t) => {
    const { dir, ctx, endpoint, journal, json, api, pairing, closePeers } = await protocolFixture(t)
    const child = fork(new URL('./background/target.mjs', import.meta.url), [], {
      env: {
        TELOA_TEST_DATABASE: join(dir, 'registry.sqlite'),
        TELOA_TEST_HOST: '127.0.0.1',
        TELOA_TEST_PORT: '0',
      },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      execArgv: [],
    })
    let peer
    const exited = once(child, 'exit')
    closePeers(async () => {
      try {
        if (peer) await peer.stop()
      } finally {
        child.kill()
        await exited
      }
    })
    const [{ port }] = await once(child, 'message')
    const registry = 'http://127.0.0.1:' + port
    const counter = async (id) => (await fetch(registry + '/counts/' + id)).json()
    const targetPost = (path, data) =>
      fetch(registry + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data),
      })
    const runtime = new BackgroundRuntime(ctx.database)
    const capabilities = [chatCapability, operationCapability]
    const connect = () => openPeer(endpoint, pairing, journal.key, { capabilities })
    peer = await connect()
    const conversation = (await json('POST', '/conversations', {})).id
    const path = '/conversations/' + conversation + '/work'
    const grant = await json('POST', '/api/tool-grants', {
      environmentId: pairing.binding.environmentId,
      tool: 'synthetic-registry',
      action: 'register',
      target: 'independent-test-registry',
      account: 'synthetic-owner',
    })
    const create = (title) =>
      json('POST', path, {
        requestId: randomUUID(),
        title,
        grantId: grant.id,
        parameters: { text: title },
      })
    const decide = (item, decision) =>
      json('POST', '/api/approvals/' + item.approvalId + '/decisions', {
        decision,
        digest: item.digest,
      })
    const counts = { writes: 0, queries: 0, records: 0 }
    for (const decision of ['rejected', 'revoked']) {
      const item = await create('Synthetic ' + decision)
      const run = randomUUID()
      assert.equal((await runtime.advance(item.executionId, run)).state, 'waiting')
      if (decision === 'revoked') await decide(item, 'approved')
      await decide(item, decision)
      if (decision === 'revoked') {
        // Preserve both clock readings, including a correction between approval and revocation.
        await ctx.database.pool.query(
          `UPDATE approval_decisions SET created_at=(
            SELECT created_at - interval '1 second' FROM approval_decisions WHERE approval_id=$1 AND decision='approved'
          ) WHERE approval_id=$1 AND decision='revoked'`,
          [item.approvalId],
        )
        const { decisions } = await json('GET', '/api/approvals/' + item.approvalId + '/delegation')
        assert.deepEqual(
          decisions.map((d) => d.decision),
          ['approved', 'revoked'],
        )
        assert.ok(Date.parse(decisions[0].at) > Date.parse(decisions[1].at))
      }
      assert.equal((await runtime.advance(item.executionId, run)).state, 'finished')
      assert.equal((await json('GET', '/executions/' + item.executionId)).state, 'cancelled')
      assert.deepEqual(await counter(item.operationId), counts)
    }
    for (const missing of [false, true]) {
      const item = await create('Synthetic reconcile ' + String(missing)),
        run = randomUUID()
      assert.deepEqual(await counter(item.operationId), counts)
      await decide(item, 'approved')
      await runtime.advance(item.executionId, run)
      const cmd = await peer.receive('command')
      assert.equal(cmd.action.kind, 'prepareOperation')
      assert.equal(journal.admit(pairing.binding, cmd), 'accepted')
      // Lose the admission acknowledgement before any write permission is requested.
      await peer.stop()
      peer = await connect()
      const recheck = await peer.receive('reconcile')
      assert.equal(recheck.through, 0)
      peer.send(journal.snapshot(pairing.binding, item.executionId))
      const again = await peer.receive('command')
      assert.deepEqual(again, cmd)
      assert.equal(journal.admit(pairing.binding, again), 'duplicate')
      assert.deepEqual(await counter(item.operationId), counts)
      const ack = {
        type: 'ack',
        executionId: item.executionId,
        commandId: cmd.commandId,
        status: 'duplicate',
      }
      const check = {
        type: 'operationCheck',
        executionId: item.executionId,
        operationId: item.operationId,
        digest: item.digest,
      }
      peer.send(ack)
      peer.send(check)
      const permit = await peer.receive('operationPermit')
      assert.equal(permit.mode, 'write')
      assert.deepEqual(permit.parameters, item.parameters)
      const started = journal.append(pairing.binding, item.executionId, { kind: 'started' })
      peer.send(started)
      assert.equal((await peer.receive('received')).through, 1)
      assert.equal(
        (
          await targetPost('/records', {
            operationId: item.operationId,
            digest: item.digest,
            parameters: permit.parameters,
          })
        ).status,
        201,
      )
      await peer.stop()
      assert.deepEqual(await counter(item.operationId), { writes: 1, queries: 0, records: 1 })
      if (missing)
        await targetPost('/test/fault', { operationId: item.operationId, mode: 'missing' })
      peer = await connect()
      assert.equal((await peer.receive('reconcile')).through, 1)
      peer.send(journal.snapshot(pairing.binding, item.executionId))
      assert.deepEqual(await peer.receive('command'), cmd)
      peer.send(ack)
      peer.send(check)
      const recovered = await peer.receive('operationPermit')
      assert.equal(recovered.mode, 'inspect')
      const result = await fetch(registry + '/records/' + item.operationId)
      assert.equal(result.status, missing ? 503 : 200)
      const response = await result.json()
      const outcome = journal.append(pairing.binding, item.executionId, {
        kind: 'operationOutcome',
        operationId: item.operationId,
        digest: item.digest,
        result: missing
          ? { status: 'unverified', reason: 'external_receipt_unavailable' }
          : { status: 'confirmed', receipt: response.receipt },
      })
      peer.send(outcome)
      assert.equal((await peer.receive('received')).through, 2)
      peer.send(outcome)
      assert.equal((await peer.receive('received')).through, 2)
      assert.equal((await runtime.advance(item.executionId, run)).state, 'finished')
      const rows = (await json('GET', path)).work
      const record = rows.find((x) => x.operationId === item.operationId)
      assert.equal(record.state, missing ? 'blocked' : 'completed')
      if (missing) assert.equal(record.reason, 'external_receipt_unavailable')
      else assert.equal(record.receipt, response.receipt)
      assert.deepEqual(await counter(item.operationId), { writes: 1, queries: 1, records: 1 })
      assert.equal((await api('GET', '/executions/' + item.executionId, undefined, '')).status, 401)
    }
  },
)
