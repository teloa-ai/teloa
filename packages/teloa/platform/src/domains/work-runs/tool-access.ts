import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { checkRequestProof } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { TurnState } from '../work-queue/index.ts'
import { turnScope } from './inputs.ts'

export async function issuedToolTurn(
  ctx: Context,
  client: PoolClient,
  id: string,
  path: string,
  digest: string,
  proof: string,
) {
  const row = (
    await client.query<
      TurnState & { employee_id: string; owner: string; token: string; public_key: string }
    >(
      `SELECT u.*,n.owner_id AS owner,n.public_key,cmd.id AS token FROM work_turns u
       JOIN node_bindings n ON n.node_id=u.node_id AND n.team_id=u.team_id AND n.workspace_id=u.workspace_id AND n.revoked_at IS NULL
       JOIN team_environments env ON env.team_id=u.team_id AND env.environment_id=n.environment_id
       JOIN workspaces w ON w.id=u.workspace_id AND w.owner_id=n.owner_id AND NOT w.background_paused
       JOIN execution_commands cmd ON cmd.execution_id=u.execution_id
       WHERE u.id::text=$1 AND u.employee_id IS NOT NULL AND u.status='running' AND u.issued_at IS NOT NULL AND u.stop_requested_at IS NULL
         AND NOT EXISTS(SELECT 1 FROM work_handoff_holds h WHERE h.source_task=u.task_id)
       FOR SHARE OF u,n,w,env`,
      [id],
    )
  ).rows[0]
  if (!row || !checkRequestProof(row.public_key, row.token, 'POST', path, digest, proof))
    throw new HttpError(403, 'turn_proof_rejected')
  const owner = { userId: row.owner, workspace: { id: row.workspace_id } }
  const { task } = await turnScope(ctx, client, owner, row)
  return { row, owner, task }
}
