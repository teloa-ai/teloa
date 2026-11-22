import type { PoolClient } from 'pg'
import type { WorkbenchChange } from '@teloa/protocol'

export const retainedPositions = 4096

/** Save a visible invalidation in the business transaction. The locked head also orders concurrent commits. */
export async function appendWorkbenchChange(
  client: PoolClient,
  workspaceId: string,
  change: WorkbenchChange,
) {
  const result = await client.query<{ revision: string }>(
    `INSERT INTO workbench_heads(workspace_id,revision) VALUES($1,1) ON CONFLICT(workspace_id)
     DO UPDATE SET revision=workbench_heads.revision+1 RETURNING revision::text`,
    [workspaceId],
  )
  const revision = result.rows[0]!.revision
  await client.query(
    'INSERT INTO workbench_changes(workspace_id,revision,conversation_id,change) VALUES($1,$2,$3,$4)',
    [workspaceId, revision, 'conversationId' in change ? change.conversationId : null, change],
  )
  await client.query(
    'DELETE FROM workbench_changes WHERE workspace_id=$1 AND revision <= $2::bigint-$3::bigint',
    [workspaceId, revision, retainedPositions],
  )
}
