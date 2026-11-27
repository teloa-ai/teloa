import type { PoolClient } from 'pg'
import type { ProgramExecutionHost } from '@teloa/protocol'

/** A historical receipt belongs to one installed edition on one registered executor. */
export async function programExecutionHost(
  client: Pick<PoolClient, 'query'>,
  workspaceId: string,
  program: {
    teamId: string
    resourceId: string
    versionId: string
    storedId: string | null
    digest: string
  },
  kind: 'skill' | 'application',
): Promise<ProgramExecutionHost> {
  const claim =
    kind === 'skill'
      ? `NOT (i.claim ? 'kind') AND i.claim#>>'{artifact,digest}'=$6`
      : `i.claim->>'kind' IN ('application-cli','application-mcp-read') AND i.claim->>'definitionDigest'=$6`
  const { rows } = await client.query<{
    nodeId: string
    revision: number | null
    receipt: Date | null
  }>(
    `SELECT n.node_id AS "nodeId",h.revision,(
       SELECT i.confirmed_at FROM team_skill_invocations i
       WHERE i.source_artifact_id=$3 AND i.node_id=n.node_id AND i.host_revision=h.revision
         AND i.confirmed_at IS NOT NULL AND i.claim->>'executorKey'=h.executor_key
         AND i.claim->>'resourceId'=$4 AND i.claim->>'versionId'=$5 AND ${claim}
       ORDER BY i.confirmed_at DESC LIMIT 1
     ) AS receipt FROM team_environments e
     JOIN node_bindings n ON n.environment_id=e.environment_id AND n.team_id=e.team_id AND n.revoked_at IS NULL
     JOIN workspaces w ON w.id=n.workspace_id AND w.owner_id=n.owner_id
     LEFT JOIN team_skill_hosts h ON h.node_id=n.node_id AND h.executor_key IS NOT NULL
     WHERE w.id=$1 AND e.team_id=$2`,
    [
      workspaceId,
      program.teamId,
      program.storedId,
      program.resourceId,
      program.versionId,
      program.digest,
    ],
  )
  const binding = rows[0]
  if (!binding) return { registration: 'unpaired', lastVerifiedReceiptAt: null }
  if (binding.revision === null)
    return { registration: 'unregistered', lastVerifiedReceiptAt: null }
  return {
    registration: 'registered',
    nodeId: binding.nodeId,
    revision: binding.revision,
    lastVerifiedReceiptAt: binding.receipt?.toISOString() ?? null,
  }
}
