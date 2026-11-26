import { appendWorkbenchChange } from '../events/index.ts'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { backgroundCommand, type BackgroundCommand, type BackgroundStatus } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
export { backgroundPaused } from './policy.ts'

async function status(client: PoolClient, owner: TeamScope): Promise<BackgroundStatus> {
  const row = (
    await client.query<BackgroundStatus>(
      `SELECT w.background_paused AS paused,w.background_version AS version,w.background_changed_at AS "changedAt",
    (SELECT count(*)::int FROM work_turns u WHERE u.workspace_id=w.id AND u.issued_at IS NOT NULL AND u.finished_at IS NULL AND u.status IN ('running','cancelled'))
    +(SELECT count(*)::int FROM delegated_tool_reviews j JOIN conversations v ON v.id=j.conversation_id AND v.workspace_id=w.id
      JOIN executions e ON e.conversation_id=v.id AND e.request_id=j.approval_id JOIN execution_commands c ON c.execution_id=e.id
      WHERE c.first_dispatch IS NOT NULL AND e.state IN ('queued','accepted','running')) AS "modelCalls",
    (SELECT count(*)::int FROM work_operations o JOIN executions e ON e.id=o.execution_id JOIN conversations c ON c.id=e.conversation_id WHERE c.workspace_id=w.id AND o.state='issued') AS "applications",
    (SELECT count(*)::int FROM business_collection_ticks t JOIN business_sync_rules r ON r.id=t.rule_id JOIN business_sources s ON s.id=r.source_id JOIN teams tm ON tm.id=s.team_id WHERE tm.workspace_id=w.id AND t.state='reading')
    +(SELECT count(*)::int FROM business_collection_jobs j JOIN node_bindings n ON n.node_id=j.node_id WHERE n.workspace_id=w.id AND j.state='waiting' AND NOT j.manual_request AND j.input_issued_at IS NOT NULL) AS "sourceReads",
    (SELECT count(*)::int FROM work_operations o JOIN executions e ON e.id=o.execution_id JOIN conversations c ON c.id=e.conversation_id WHERE c.workspace_id=w.id AND (o.state='unverified' OR (o.state='issued' AND e.state='needs-review')))
    +(SELECT count(*)::int FROM work_turns u WHERE u.workspace_id=w.id AND u.status='blocked' AND u.issued_at IS NOT NULL AND u.reason IS DISTINCT FROM 'pause_acknowledged') AS "needsReview"
    FROM workspaces w WHERE w.id=$1 AND w.owner_id=$2`,
      [owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'workspace_missing')
  return row
}
async function change(client: PoolClient, owner: TeamScope, input: BackgroundCommand) {
  const workspace = owner.workspace.id,
    digest = sha256(canonicalJson(input))
  const state = (
    await client.query<{ background_paused: boolean; background_version: number }>(
      'SELECT background_paused,background_version FROM workspaces WHERE id=$1 AND owner_id=$2 FOR NO KEY UPDATE',
      [workspace, owner.userId],
    )
  ).rows[0]
  if (!state) throw new HttpError(404, 'workspace_missing')
  const old = (
    await client.query<{ digest: string; receipt: BackgroundStatus }>(
      'SELECT digest,receipt FROM background_decisions WHERE workspace_id=$1 AND request_id=$2',
      [workspace, input.requestId],
    )
  ).rows[0]
  if (old) {
    if (old.digest !== digest) throw new HttpError(409, 'background_command_changed')
    return old.receipt
  }
  if (input.expectedVersion !== state.background_version)
    throw new HttpError(409, 'background_version_changed')
  const paused = input.action === 'pause'
  if (paused !== state.background_paused) {
    const updated = await client.query<{ at: Date }>(
      'UPDATE workspaces SET background_paused=$2,background_version=background_version+1,background_changed_at=clock_timestamp() WHERE id=$1 RETURNING background_changed_at AS at',
      [workspace, paused],
    )
    const when = updated.rows[0]!.at
    if (paused)
      await client.query(
        'INSERT INTO background_pauses(id,workspace_id,started_at)VALUES($1,$2,$3)',
        [input.requestId, workspace, when],
      )
    else
      await client.query(
        'UPDATE background_pauses SET ended_at=$2 WHERE workspace_id=$1 AND ended_at IS NULL',
        [workspace, when],
      )
    await appendWorkbenchChange(client, workspace, { kind: 'backgroundChanged' })
    if (!paused)
      await client.query(
        `UPDATE auxiliary_jobs SET due_at=clock_timestamp() WHERE id IN(
      SELECT id FROM auxiliary_jobs WHERE workspace_id=$1 AND purpose='memory' AND subject->>'trigger'='daily' AND status='waiting'
        AND reason='background_paused' FOR UPDATE SKIP LOCKED)`,
        [workspace],
      )
    await client.query(
      `INSERT INTO workflow_notifications(execution_id,kind)
      SELECT u.execution_id,'refresh' FROM work_turns u WHERE u.workspace_id=$1 AND u.execution_id IS NOT NULL AND u.status IN('queued','ready','running')
      UNION ALL SELECT e.id,'refresh' FROM work_operations o JOIN executions e ON e.id=o.execution_id JOIN conversations c ON c.id=e.conversation_id WHERE c.workspace_id=$1 AND o.state IN('waiting','ready')`,
      [workspace],
    )
  }
  const receipt = await status(client, owner)
  await client.query(
    'INSERT INTO background_decisions(workspace_id,request_id,digest,action,actor,reason,receipt)VALUES($1,$2,$3,$4,$5,$6,$7)',
    [workspace, input.requestId, digest, input.action, owner.userId, input.reason, receipt],
  )
  return receipt
}
export const backgroundControlPlugin = {
  inject: ['http', 'identity', 'database'],
  apply(ctx: Context) {
    ctx.http.route(ctx, 'GET', '/api/background-control', async ({ request }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((client) => status(client, owner))
    })
    ctx.http.route(ctx, 'POST', '/api/background-control', async ({ request }) => {
      const owner = await ctx.identity.require(request),
        parsed = backgroundCommand.safeParse(await jsonBody(request))
      if (!parsed.success) throw new HttpError(422, 'invalid_background_command')
      return ctx.database.transaction((client) => change(client, owner, parsed.data))
    })
  },
}
