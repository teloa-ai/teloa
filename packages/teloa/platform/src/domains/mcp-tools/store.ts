import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { Context } from 'cordis'
import type {
  AccountDescriptor,
  McpInventoryView,
  McpObservedTool,
  TeamResource,
} from '@teloa/protocol'
import type { McpDiscoveryResult } from '@teloa/protocol/node'
import { compareMcpTools } from '@teloa/protocol'
import { canonicalJson } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

type Target = {
  definition: Extract<TeamResource, { kind: 'application' }>
  connectionId: string | null
  nodeId: string | null
}
export function mcpCredentialSource(
  app: Target['definition'],
  settings: AccountDescriptor['settings'],
) {
  const auth = app.definition.authentication
  if (auth === 'none') return { mode: 'none' } as const
  if (auth === 'oauth') return null
  const secret = settings.secret
  if (
    secret.mode === 'none' ||
    auth === 'local-account' ||
    (auth === 'environment' && secret.mode !== 'environment')
  )
    return null
  return secret
}
export function httpCredentialSource(
  app: Target['definition'],
  account: AccountDescriptor['settings'],
  connection?: AccountDescriptor['settings'],
) {
  if (app.definition.authentication === 'none') return { mode: 'none' } as const
  if (app.definition.authentication !== 'bearer') return null
  const secrets = [account.secret, connection?.secret].filter(
    (secret) => secret && secret.mode !== 'none',
  )
  return new Set(secrets.map((secret) => canonicalJson(secret))).size === 1 ? secrets[0]! : null
}
export async function applicationConnectionTarget(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  app: string,
): Promise<Target> {
  await requireFormalTeam(c, owner, team)
  const row = (
    await c.query<Target>(
      `SELECT v.definition,b.account_id AS "connectionId",n.node_id AS "nodeId"
    FROM team_resources r JOIN team_versions v ON v.id=r.version_id
    LEFT JOIN team_resource_bindings b ON b.resource_id=r.id AND b.kind='connection'
    LEFT JOIN team_environments e ON e.team_id=r.team_id LEFT JOIN node_bindings n ON n.environment_id=e.environment_id
       AND n.team_id=e.team_id AND n.workspace_id=$3 AND n.owner_id=$4 AND n.revoked_at IS NULL
    WHERE r.id::text=$1 AND r.team_id=$2 AND r.kind='application' FOR UPDATE OF r`,
      [app, team, owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'application_not_found')
  return row
}
export async function mcpTarget(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  app: string,
  connection?: string,
) {
  const row = await applicationConnectionTarget(c, owner, team, app)
  if (
    row.definition.definition.transport !== 'mcp' ||
    row.definition.definition.mcpTransport === 'stdio'
  )
    throw new HttpError(409, 'remote_mcp_required')
  if (!connection) return row
  const active = await c.query(
    `SELECT 1 FROM team_accounts WHERE id=$1 AND workspace_id=$2 AND (team_id IS NULL OR team_id=$3) AND kind='connection'`,
    [connection, owner.workspace.id, team],
  )
  if (!active.rowCount) throw new HttpError(404, 'mcp_connection_not_found')
  return { ...row, connectionId: connection }
}
export type InventoryCatalog = Pick<McpInventoryView, 'tools' | 'changes' | 'verifiedAt'>
async function catalog(c: PoolClient, app: string, target: Target): Promise<InventoryCatalog> {
  const row = (
    await c.query<{
      tools: McpObservedTool[]
      changes: McpInventoryView['changes']
      verified_at: Date
    }>(
      'SELECT tools,changes,verified_at FROM team_mcp_catalogs WHERE application_id=$1 AND connection_id=$2 AND node_id=$3',
      [app, target.connectionId, target.nodeId],
    )
  ).rows[0]
  return row
    ? { tools: row.tools, changes: row.changes, verifiedAt: row.verified_at.toISOString() }
    : { tools: [], changes: { added: [], removed: [], changed: [] }, verifiedAt: null }
}
type Check = {
  id: string
  team_id: string
  application_id: string
  connection_id: string
  node_id: string
  workspace_id: string
  owner_id: string
  expires_at: Date
  finished_at: Date | null
  reason: NonNullable<McpInventoryView['lastCheck']>['reason']
  result_digest: string | null
  explicit_connection: boolean
}
function status(row: Check): NonNullable<McpInventoryView['lastCheck']> {
  const reason =
    row.reason ??
    (!row.finished_at && row.expires_at.getTime() <= Date.now() ? 'mcp_probe_expired' : null)
  return { id: row.id, state: reason ? 'failed' : row.finished_at ? 'complete' : 'pending', reason }
}
export async function viewInventory(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  app: string,
  connection?: string,
): Promise<McpInventoryView> {
  const target = await mcpTarget(c, owner, team, app, connection)
  const last = (
    await c.query<Check>(
      'SELECT * FROM team_mcp_checks WHERE application_id=$1 AND connection_id=$2 AND node_id=$3 ORDER BY sequence DESC LIMIT 1',
      [app, target.connectionId, target.nodeId],
    )
  ).rows[0]
  return {
    title: target.definition.title,
    connectionId: target.connectionId,
    nodeId: target.nodeId,
    online: !!target.nodeId && !!ctx.nodes?.online(target.nodeId),
    supported: !!target.nodeId && !!ctx.nodes?.supportsMcpDiscovery(target.nodeId),
    lastCheck: last ? status(last) : null,
    ...(await catalog(c, app, target)),
  }
}
export async function startCheck(
  ctx: Context,
  owner: TeamScope,
  team: string,
  app: string,
  requestId: string,
  connection?: string,
) {
  const row = await ctx.database.transaction(async (c) => {
    const target = await mcpTarget(c, owner, team, app, connection)
    if (!target.connectionId) throw new HttpError(409, 'mcp_connection_required')
    const account = await ctx.teamAccess.requireAccount(
      c,
      owner,
      team,
      target.connectionId,
      'connection',
    )
    if (!target.nodeId) throw new HttpError(409, 'mcp_node_required')
    const usable =
      target.definition.definition.authentication === 'oauth'
        ? 'url' in account.settings &&
          !!account.settings.url &&
          (await ctx.applicationOAuth.ready(
            c,
            {
              team,
              app,
              connection: target.connectionId,
              identity: target.connectionId,
            },
            account.settings.url,
          ))
        : !!mcpCredentialSource(target.definition, account.settings)
    const reason = !ctx.nodes?.online(target.nodeId)
      ? 'node_offline'
      : !ctx.nodes.supportsMcpDiscovery(target.nodeId)
        ? 'mcp_node_update_required'
        : !usable
          ? 'runtime_credential_missing'
          : null
    const saved =
      (
        await c.query<Check>(
          `INSERT INTO team_mcp_checks(id,workspace_id,owner_id,team_id,application_id,connection_id,node_id,request_id,expires_at,reason,finished_at,explicit_connection)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()+interval '40 seconds',$9,CASE WHEN $9::text IS NOT NULL THEN clock_timestamp() END,$10)
      ON CONFLICT(workspace_id,request_id) DO NOTHING RETURNING *`,
          [
            randomUUID(),
            owner.workspace.id,
            owner.userId,
            team,
            app,
            target.connectionId,
            target.nodeId,
            requestId,
            reason,
            Boolean(connection),
          ],
        )
      ).rows[0] ??
      (
        await c.query<Check>(
          'SELECT * FROM team_mcp_checks WHERE workspace_id=$1 AND request_id=$2',
          [owner.workspace.id, requestId],
        )
      ).rows[0]!
    if (
      saved.application_id !== app ||
      saved.team_id !== team ||
      saved.connection_id !== target.connectionId ||
      saved.node_id !== target.nodeId ||
      saved.explicit_connection !== Boolean(connection)
    )
      throw new HttpError(409, 'mcp_check_conflict')
    return saved
  })
  if (status(row).state === 'pending') ctx.nodes?.discoverMcp(row.node_id, row.id)
  return { id: row.id }
}
export async function checkIdentity(c: PoolClient, id: string) {
  const job = (
    await c.query<Check & { public_key: string; environment_id: string; platform_id: string }>(
      `SELECT j.*,n.public_key,n.environment_id,n.platform_id FROM team_mcp_checks j JOIN node_bindings n ON n.node_id=j.node_id AND n.team_id=j.team_id
    AND n.workspace_id=j.workspace_id AND n.owner_id=j.owner_id AND n.revoked_at IS NULL WHERE j.id::text=$1 FOR SHARE OF n`,
      [id],
    )
  ).rows[0]
  if (!job) throw new HttpError(403, 'mcp_probe_rejected')
  return job
}
export async function currentCheck(c: PoolClient, job: Check) {
  const owner = { userId: job.owner_id, workspace: { id: job.workspace_id } }
  const target = await mcpTarget(
    c,
    owner,
    job.team_id,
    job.application_id,
    job.explicit_connection ? job.connection_id : undefined,
  )
  const latest = (
    await c.query<Check>(
      'SELECT * FROM team_mcp_checks WHERE application_id=$1 AND connection_id=$2 AND node_id=$3 ORDER BY sequence DESC LIMIT 1 FOR UPDATE',
      [job.application_id, target.connectionId, target.nodeId],
    )
  ).rows[0]
  if (latest?.id !== job.id || latest.expires_at.getTime() <= Date.now())
    throw new HttpError(409, 'mcp_connection_changed')
  return { owner, target, latest }
}
export async function recordInventory(
  c: PoolClient,
  app: string,
  target: Target,
  tools: McpObservedTool[],
  recheckAlternative = false,
) {
  const previous = await catalog(c, app, target)
  const changes = compareMcpTools(previous.tools, tools)
  if (recheckAlternative) {
    await c.query(
      `DELETE FROM application_connection_grants c USING employee_tool_grants g
      WHERE c.grant_id=g.id AND g.application_id=$1 AND c.connection_id=$2 AND g.mcp_node_id IS NOT NULL
        AND (g.mcp_node_id IS DISTINCT FROM $3::uuid OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements($4::jsonb) AS listed(tool)
          WHERE listed.tool->>'name'=g.tool AND listed.tool->>'digest'=g.mcp_tool_digest))`,
      [app, target.connectionId, target.nodeId, JSON.stringify(tools)],
    )
  } else {
    await c.query(
      `UPDATE employee_tool_grants SET revoked_at=clock_timestamp() WHERE application_id=$1 AND revoked_at IS NULL AND
    (mcp_connection_id IS DISTINCT FROM $2::uuid OR mcp_node_id IS DISTINCT FROM $3::uuid OR tool=ANY($4::text[]))`,
      [app, target.connectionId, target.nodeId, [...changes.changed, ...changes.removed]],
    )
  }
  await c.query(
    `INSERT INTO team_mcp_catalogs(application_id,connection_id,node_id,verified_at,tools,changes) VALUES($1,$2,$3,clock_timestamp(),$4,$5)
    ON CONFLICT(application_id,connection_id) DO UPDATE SET node_id=EXCLUDED.node_id,
    verified_at=EXCLUDED.verified_at,tools=EXCLUDED.tools,changes=EXCLUDED.changes`,
    [app, target.connectionId, target.nodeId, JSON.stringify(tools), changes],
  )
}
export async function finishCheck(
  c: PoolClient,
  job: Check,
  target: Target,
  result: McpDiscoveryResult,
  digest: string,
) {
  if (job.finished_at) {
    if (job.result_digest !== digest) throw new HttpError(409, 'mcp_result_changed')
    return
  }
  if (result.state === 'complete')
    await recordInventory(
      c,
      job.application_id,
      target,
      result.tools,
      job.explicit_connection &&
        !(
          await c.query(
            "SELECT 1 FROM team_resource_bindings WHERE resource_id=$1 AND kind='connection' AND account_id=$2",
            [job.application_id, job.connection_id],
          )
        ).rowCount,
    )
  await c.query(
    'UPDATE team_mcp_checks SET finished_at=clock_timestamp(),reason=$2,result_digest=$3 WHERE id=$1',
    [job.id, result.state === 'failed' ? result.reason : null, digest],
  )
  await appendWorkbenchChange(c, job.workspace_id, {
    kind: 'mcpCatalogChanged',
    teamId: job.team_id,
    applicationId: job.application_id,
  })
}
