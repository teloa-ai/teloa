import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { until } from '../compose-project.mjs'

export async function verifyRefusals({
  compose,
  base,
  target,
  context,
  conversation,
  grant,
  work,
  decide,
  fault,
  counters,
}) {
  const path = base + '/conversations/' + conversation + '/work'
  const post = (url, data) => context.request.post(url, { data })
  async function create(title, parameters = { text: title }) {
    const input = { requestId: randomUUID(), title, grantId: grant.id, parameters }
    const response = await post(path, input)
    assert.equal(response.status(), 200)
    const item = await response.json()
    const repeat = await post(path, input)
    assert.equal((await repeat.json()).executionId, item.executionId)
    assert.equal((await post(path, { ...input, parameters: { text: 'changed' } })).status(), 409)
    return item
  }
  const read = (item) =>
    work().then((rows) => rows.find((row) => row.executionId === item.executionId))
  const settled = async (item) => {
    await until(
      () => read(item),
      (row) => row?.state === 'cancelled',
      'prevented operation',
    )
    assert.deepEqual(await counters(target, item.operationId), {
      writes: 0,
      queries: 0,
      records: 0,
    })
  }
  const absent = await create('Unconfirmed')
  const fake = await fetch(base + '/api/approvals/' + absent.approvalId + '/decisions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decision: 'approved', digest: absent.digest }),
  })
  assert.equal(fake.status, 401)
  const pretended = await post(base + '/api/approvals/' + absent.approvalId + '/decisions', {
    actor: 'assistant',
    decision: 'approved',
    digest: absent.digest,
  })
  assert.equal(pretended.status(), 400)
  assert.equal((await decide(absent.approvalId, '0'.repeat(64), 'approved')).status(), 409)
  assert.equal((await decide(absent.approvalId, absent.digest, 'rejected')).status(), 200)
  await settled(absent)
  const prefix = 'p'.repeat(70000)
  const first = await create('Identical preview', { text: prefix + 'first' })
  const second = await create('Identical preview', { text: prefix + 'second' })
  assert.notEqual(first.digest, second.digest)
  assert.equal((await decide(first.approvalId, second.digest, 'approved')).status(), 409)
  for (const item of [first, second]) {
    assert.equal((await decide(item.approvalId, item.digest, 'rejected')).status(), 200)
    await settled(item)
  }
  const large = await create('Approved full parameters', { text: prefix + 'approved suffix' })
  assert.equal((await decide(large.approvalId, large.digest, 'approved')).status(), 200)
  await until(
    () => read(large),
    (row) => row?.state === 'completed',
    'verified large approved parameters',
  )
  const largeCounts = await counters(target, large.operationId)
  assert.deepEqual(largeCounts, { writes: 1, queries: 1, records: 1 })
  const unknown = await create('Unavailable external receipt')
  await fault(target, unknown.operationId, 'missing')
  assert.equal((await decide(unknown.approvalId, unknown.digest, 'approved')).status(), 200)
  await until(
    () => read(unknown),
    (row) => row?.state === 'blocked' && row.reason === 'external_receipt_unavailable',
    'unverified external result',
  )
  const unknownCounts = await counters(target, unknown.operationId)
  assert.deepEqual(unknownCounts, { writes: 1, queries: 1, records: 1 })
  const revoke = await create('Revoke approval before execution'),
    expired = await create('Approval expired'),
    revokedGrant = await create('Revoke grant before execution')
  await until(
    work,
    (rows) =>
      [revoke, expired, revokedGrant].every((item) =>
        rows.some((row) => row.executionId === item.executionId && row.runId),
      ),
    'pending workflows',
  )
  await compose(['stop', '-t', '10', 'worker'])
  assert.equal((await decide(revoke.approvalId, revoke.digest, 'approved')).status(), 200)
  assert.equal((await decide(revoke.approvalId, revoke.digest, 'revoked')).status(), 200)
  // Advance only this synthetic approval's deadline and wake its existing Workflow.
  await compose(
    [
      'exec',
      '-T',
      'database',
      'psql',
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'postgres',
      '-d',
      'teloa',
      '-v',
      'approval=' + expired.approvalId,
      '-v',
      'run=' + expired.executionId,
      '-f',
      '-',
    ],
    "BEGIN; UPDATE work_approvals SET expires_at=now()-interval '1 second' WHERE id=:'approval'; INSERT INTO workflow_notifications(execution_id,kind) VALUES(:'run','refresh'); COMMIT;",
  )
  assert.equal((await decide(expired.approvalId, expired.digest, 'approved')).status(), 409)
  assert.equal(
    (await decide(revokedGrant.approvalId, revokedGrant.digest, 'approved')).status(),
    200,
  )
  assert.ok((await context.request.delete(base + '/api/tool-grants/' + grant.id)).ok())
  await compose(['start', 'worker'])
  for (const item of [revoke, expired, revokedGrant]) await settled(item)
  assert.deepEqual(await counters(target, unknown.operationId), unknownCounts)
  return {
    selfApproval: 'denied',
    samePreviewWrongDigest: 'denied',
    largeApprovedParameters: largeCounts,
    rejectedWrites: 0,
    revokedWrites: 0,
    expiredWrites: 0,
    withdrawnGrantWrites: 0,
    unverified: unknownCounts,
  }
}
