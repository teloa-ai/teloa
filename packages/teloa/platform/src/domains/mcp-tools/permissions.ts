import type { PoolClient } from 'pg'
import type { McpToolIdentity, TeamResource } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

/** The resource is locked by the caller. The same name in another environment or connection is a different grant. */
export async function observedMcpGrant(
  c: PoolClient,
  team: string,
  application: string,
  resource: Extract<TeamResource, { kind: 'application' }>,
  tool: string,
): Promise<McpToolIdentity | null> {
  if (resource.definition.transport !== 'mcp' || resource.definition.mcpTransport === 'stdio')
    return null
  const row = (
    await c.query<{ connection_id: string; node_id: string | null; digest: string | null }>(
      `SELECT b.account_id AS connection_id,n.node_id,t.item->>'digest' AS digest
    FROM team_resource_bindings b LEFT JOIN team_environments e ON e.team_id=$2
    LEFT JOIN node_bindings n ON n.environment_id=e.environment_id AND n.team_id=e.team_id AND n.revoked_at IS NULL
    LEFT JOIN team_mcp_catalogs m ON m.application_id=b.resource_id AND m.connection_id=b.account_id AND m.node_id=n.node_id
    LEFT JOIN LATERAL jsonb_array_elements(m.tools) AS t(item) ON t.item->>'name'=$3
    WHERE b.resource_id=$1 AND b.kind='connection'`,
      [application, team, tool],
    )
  ).rows[0]
  if (!row && !resource.definition.mcpTransport) return null
  if (!row?.node_id || !row.digest) throw new HttpError(409, 'mcp_tool_unverified')
  return { connectionId: row.connection_id, nodeId: row.node_id, digest: row.digest }
}
