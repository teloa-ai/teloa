import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { checkRequestProof, type Binding } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { TurnState } from '../work-queue/index.ts'
import { turnScope } from './inputs.ts'

type ActiveTurn = TurnState & {
  employee_id: string
  owner: string
  token: string
  public_key: string
  platform_id: string
  environment_id: string
  execution_id: string
}
async function activeTurn(client: PoolClient, id: string, binding?: Binding) {
  const row = (
    await client.query<ActiveTurn>(
      `SELECT u.*,n.owner_id AS owner,n.public_key,n.platform_id,n.environment_id,cmd.id AS token FROM work_turns u
       JOIN node_bindings n ON n.node_id=u.node_id AND n.team_id=u.team_id AND n.workspace_id=u.workspace_id AND n.revoked_at IS NULL
       JOIN work_assignments a ON a.task_id=u.task_id
       LEFT JOIN work_review_places review ON review.task_id=u.task_id AND review.team_id=u.team_id
       JOIN workspaces w ON w.id=u.workspace_id AND w.owner_id=n.owner_id AND NOT w.background_paused
       JOIN execution_commands cmd ON cmd.execution_id=u.execution_id
       WHERE u.id::text=$1 AND u.employee_id IS NOT NULL AND u.status='running' AND u.issued_at IS NOT NULL AND u.stop_requested_at IS NULL
         AND n.environment_id=CASE WHEN u.team_id=a.team_id THEN a.employee_environment ELSE review.environment_id END
         AND NOT EXISTS(SELECT 1 FROM work_handoff_holds h WHERE h.source_task=u.task_id)
       FOR SHARE OF u,n,w,a`,
      [id],
    )
  ).rows[0]
  if (
    !row ||
    (binding &&
      (row.node_id !== binding.nodeId ||
        row.environment_id !== binding.environmentId ||
        row.platform_id !== binding.platformId ||
        row.owner !== binding.userId ||
        row.workspace_id !== binding.workspaceId ||
        row.team_id !== binding.teamId))
  )
    throw new HttpError(403, 'turn_proof_rejected')
  return row
}
async function confirmedTurn(ctx: Context, client: PoolClient, row: ActiveTurn) {
  const owner = { userId: row.owner, workspace: { id: row.workspace_id } }
  const { task } = await turnScope(ctx, client, owner, row)
  return { row, owner, task }
}
export async function issuedToolTurn(
  ctx: Context,
  client: PoolClient,
  id: string,
  path: string,
  digest: string,
  proof: string,
  binding?: Binding,
) {
  const row = await activeTurn(client, id, binding)
  if (!checkRequestProof(row.public_key, row.token, 'POST', path, digest, proof))
    throw new HttpError(403, 'turn_proof_rejected')
  return confirmedTurn(ctx, client, row)
}

/** Only for the gateway's mutually authenticated session, including when the platform dialed the Node. */
export async function pairedToolTurn(
  ctx: Context,
  client: PoolClient,
  id: string,
  binding: Binding,
) {
  return confirmedTurn(ctx, client, await activeTurn(client, id, binding))
}
