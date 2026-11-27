import type { PoolClient } from 'pg'
import type { McpObservedTool, McpToolIdentity, TeamResource } from '@teloa/protocol'
import { z } from 'zod'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { observedLocalMcpGrant } from '../application-programs/index.ts'

/** The resource is locked by the caller. The same name in another environment or connection is a different grant. */
export async function observedMcpGrant(
  c: PoolClient,
  team: string,
  application: string,
  resource: Extract<TeamResource, { kind: 'application' }>,
  tool: string,
  owner: TeamScope,
): Promise<McpToolIdentity | null> {
  if (resource.definition.transport !== 'mcp') return null
  if (resource.definition.mcpTransport === 'stdio') {
    if (!resource.definition.program) throw new HttpError(409, 'mcp_tool_unverified')
    return observedLocalMcpGrant(c, { owner, team, resource: application }, tool)
  }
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

const correlationInput = z.object({ type: z.literal('string') })
const lookupProperties = z.object({ operationId: correlationInput, digest: correlationInput })
const writeProperties = lookupProperties.extend({
  parameters: z.object({ type: z.literal('object') }),
})

/** The package chooses the write and lookup. Only a target accepting their agreed correlation fields can be reconciled. */
export async function requireMcpActionContract(
  client: PoolClient,
  appId: string,
  connection: string,
  node: string,
  write: string,
  lookup: string,
) {
  const { rows } = await client.query<{ tool: McpObservedTool }>(
    `SELECT t.tool FROM team_mcp_catalogs c
    CROSS JOIN LATERAL jsonb_array_elements(c.tools) t(tool)
    WHERE c.application_id=$1 AND c.connection_id=$2 AND c.node_id=$3 AND t.tool->>'name'=ANY($4::text[])`,
    [appId, connection, node, [write, lookup]],
  )
  const fits = (name: string, mode: 'write' | 'lookup') => {
    const tool = rows.find((row) => row.tool.name === name)?.tool
    if (!tool || tool.definition.readOnly !== (mode === 'lookup')) return false
    const properties = mode === 'write' ? writeProperties : lookupProperties
    const { required = [] } = tool.definition.input
    return (
      properties.safeParse(tool.definition.input.properties).success &&
      Array.isArray(required) &&
      required.every((key) => typeof key === 'string' && Object.hasOwn(properties.shape, key))
    )
  }
  if (write === lookup || !fits(write, 'write') || !fits(lookup, 'lookup'))
    throw new HttpError(409, 'mcp_action_receipt_unavailable')
}
