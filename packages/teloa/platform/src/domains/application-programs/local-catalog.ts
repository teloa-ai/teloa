import { randomUUID, type KeyObject } from 'node:crypto'
import { buffer } from 'node:stream/consumers'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  compareMcpTools,
  type McpInventoryView,
  type McpProbeFailure,
  type McpToolIdentity,
} from '@teloa/protocol'
import {
  canonicalJson,
  issueLocalMcpCatalog,
  localMcpCatalogLifetime,
  packApplicationInput,
  sha256,
  verifyLocalMcpCatalogResult,
  type LocalMcpCatalogPermit,
  type LocalMcpCatalogResult,
} from '@teloa/protocol/node'
import { findOwnedSkillHostPin } from '../nodes/index.ts'
import { currentProgramPermission } from '../resources/index.ts'
import { requireTeamIntake, type TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import { installedProgram } from './editions.ts'

type Scope = { owner: TeamScope; team: string; resource: string }
type Check = {
  id: string
  team_id: string
  resource_id: string
  version_id: string
  installation_id: string
  permit: LocalMcpCatalogPermit
  expires_at: Date
  finished_at: Date | null
  reason: McpProbeFailure | null
  receipt: LocalMcpCatalogResult | null
  changes: McpInventoryView['changes'] | null
}
const missing = () => new HttpError(409, 'local_mcp_preparation_required')
export async function isLocalMcpProgram(c: Pick<PoolClient, 'query'>, scope: Scope) {
  const result = await c.query(
    `SELECT 1 FROM team_resources r JOIN team_versions v ON v.id=r.version_id
    JOIN teams t ON t.id=r.team_id JOIN workspaces w ON w.id=t.workspace_id
    WHERE r.id::text=$1 AND r.team_id::text=$2 AND w.id=$3 AND w.owner_id=$4 AND r.kind='application'
    AND v.definition#>>'{definition,mcpTransport}'='stdio' AND v.definition#>'{definition,program}' IS NOT NULL`,
    [scope.resource, scope.team, scope.owner.workspace.id, scope.owner.userId],
  )
  return !!result.rowCount
}
async function selected(c: PoolClient, scope: Scope, lock = false) {
  const row = await installedProgram(c, scope.owner, scope.team, scope.resource, lock)
  if (
    row.resource.definition.transport !== 'mcp' ||
    row.resource.definition.mcpTransport !== 'stdio'
  )
    throw missing()
  const pin = await findOwnedSkillHostPin(c, scope.owner, scope.team)
  const permission = await currentProgramPermission(c, scope.owner, row)
  const ready =
    !!pin &&
    row.nodeId === pin.binding.nodeId &&
    row.environmentId === pin.binding.environmentId &&
    !!row.file &&
    row.file.digest === row.program.dependencyLock.sha256 &&
    permission?.level === 'run' &&
    permission.digest === row.digest &&
    row.resource.definition.authentication === 'none'
  return { row, pin, permission, ready }
}
type Selected = Awaited<ReturnType<typeof selected>>
function installation(sel: Selected) {
  return sel.ready && sel.pin && sel.permission
    ? {
        versionId: sel.row.versionId,
        hostRevision: sel.pin.revision,
        permissionId: sel.permission.requestId,
      }
    : undefined
}
export async function observedLocalMcpGrant(
  c: PoolClient,
  scope: Scope,
  tool: string,
): Promise<McpToolIdentity> {
  const { rows } = await c.query<McpToolIdentity>(
    `SELECT t.item->>'digest' AS digest,v.node_id AS "nodeId",
    jsonb_build_object('versionId',v.version_id,'permissionId',v.installation_id,'hostRevision',v.host_revision) AS installation
    FROM current_local_mcp_catalogs v CROSS JOIN LATERAL jsonb_array_elements(v.receipt->'tools') t(item)
    WHERE v.workspace_id=$1 AND v.owner_id=$2 AND v.team_id=$3 AND v.resource_id=$4 AND t.item->>'name'=$5`,
    [scope.owner.workspace.id, scope.owner.userId, scope.team, scope.resource, tool],
  )
  if (!rows[0]) throw new HttpError(409, 'mcp_tool_unverified')
  return rows[0]
}
async function latest(c: PoolClient, sel: Selected, verified = false) {
  if (!sel.pin || !sel.permission) return null
  return (
    (
      await c.query<Check>(
        `SELECT * FROM team_local_mcp_checks WHERE resource_id=$1 AND version_id=$2
    AND node_id=$3 AND host_revision=$4 AND installation_id=$5` +
          (verified ? ' AND receipt IS NOT NULL' : '') +
          ' ORDER BY sequence DESC LIMIT 1',
        [
          sel.row.resourceId,
          sel.row.versionId,
          sel.row.nodeId,
          sel.pin.revision,
          sel.permission.requestId,
        ],
      )
    ).rows[0] ?? null
  )
}
function status(check: Check): NonNullable<McpInventoryView['lastCheck']> {
  const reason =
    check.reason ??
    (!check.finished_at && check.expires_at.getTime() <= Date.now() ? 'mcp_probe_expired' : null)
  return {
    id: check.id,
    state: reason ? 'failed' : check.finished_at ? 'complete' : 'pending',
    reason,
  }
}
export async function localCatalogView(
  ctx: Context,
  c: PoolClient,
  scope: Scope,
): Promise<McpInventoryView> {
  const sel = await selected(c, scope),
    last = await latest(c, sel),
    confirmed = last?.receipt ? last : await latest(c, sel, true)
  const node = sel.row.nodeId
  const edition = confirmed && installation(sel)
  return {
    title: sel.row.resource.title,
    nodeId: node,
    connectionId: null,
    localProgram: { ready: sel.ready, ...(edition ? { installation: edition } : {}) },
    online: !!node && !!ctx.nodes?.online(node),
    supported: !!node && !!ctx.nodes?.localMcpCatalogs.supports(node),
    lastCheck: last ? status(last) : null,
    verifiedAt: confirmed?.finished_at?.toISOString() ?? null,
    tools: confirmed?.receipt?.tools ?? [],
    changes: confirmed?.changes ?? { added: [], changed: [], removed: [] },
  }
}
async function current(c: PoolClient, scope: Scope, permit: LocalMcpCatalogPermit) {
  await requireTeamIntake(c, scope.team)
  const sel = await selected(c, scope, true),
    check = await latest(c, sel)
  if (
    !sel.ready ||
    !check ||
    check.id !== permit.claim.id ||
    status(check).state !== 'pending' ||
    sel.row.digest !== permit.claim.definitionDigest ||
    canonicalJson(sel.pin) !== canonicalJson(permit.claim.pin) ||
    sel.permission?.revision !== permit.claim.installationRevision
  )
    throw missing()
  return sel
}
async function execute(ctx: Context, scope: Scope, permit: LocalMcpCatalogPermit, input: Buffer) {
  try {
    if (!ctx.nodes) throw missing()
    const result = await ctx.nodes.localMcpCatalogs.inspect(permit, input, async () => {
      await ctx.database.transaction((c) => current(c, scope, permit))
    })
    await ctx.database.transaction(async (c) => {
      const sel = await current(c, scope, permit)
      const previous = await latest(c, sel, true)
      const tools = verifyLocalMcpCatalogResult(permit, result)
      const changes = compareMcpTools(previous?.receipt?.tools ?? [], tools)
      await c.query(
        `UPDATE employee_tool_grants SET revoked_at=clock_timestamp() WHERE application_id=$1 AND revoked_at IS NULL
        AND (mcp_installation IS DISTINCT FROM $2::jsonb OR mcp_node_id IS DISTINCT FROM $3 OR tool=ANY($4::text[]))`,
        [
          scope.resource,
          installation(sel),
          sel.row.nodeId,
          [...changes.changed, ...changes.removed],
        ],
      )
      await c.query(
        'UPDATE team_local_mcp_checks SET receipt=$2,changes=$3,finished_at=clock_timestamp() WHERE id=$1',
        [permit.claim.id, JSON.stringify(result), changes],
      )
      await notify(c, scope)
    })
  } catch (error) {
    const reason =
      error instanceof HttpError && error.status === 503
        ? 'node_offline'
        : error instanceof HttpError && error.message === 'mcp_node_update_required'
          ? 'mcp_node_update_required'
          : 'mcp_inventory_incomplete'
    await ctx.database.transaction(async (c) => {
      await c.query(
        'UPDATE team_local_mcp_checks SET reason=$2,finished_at=clock_timestamp() WHERE id=$1 AND finished_at IS NULL',
        [permit.claim.id, reason],
      )
      await notify(c, scope)
    })
  }
}
function notify(c: PoolClient, scope: Scope) {
  return appendWorkbenchChange(c, scope.owner.workspace.id, {
    kind: 'mcpCatalogChanged',
    teamId: scope.team,
    applicationId: scope.resource,
  })
}
export async function startLocalCatalog(
  ctx: Context,
  key: KeyObject,
  scope: Scope,
  requestId: string,
) {
  const request = await ctx.database.transaction(async (c) => {
    await requireTeamIntake(c, scope.team)
    const sel = await selected(c, scope, true)
    // Serialize the same request even if two different application pages submit it concurrently.
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'local-mcp-check:' + scope.owner.workspace.id + ':' + requestId,
    ])
    const old = (
      await c.query<Check>(
        'SELECT * FROM team_local_mcp_checks WHERE workspace_id=$1 AND request_id=$2',
        [scope.owner.workspace.id, requestId],
      )
    ).rows[0]
    if (old) {
      if (old.team_id !== scope.team || old.resource_id !== scope.resource)
        throw new HttpError(409, 'mcp_check_conflict')
      return { id: old.id }
    }
    if (!sel.ready || !sel.pin || !sel.permission || !sel.row.file) throw missing()
    const input = packApplicationInput(
      sel.row.resource,
      await buffer(await ctx.files.content.verifiedStream(sel.row.file)),
    )
    const now = Date.now(),
      id = randomUUID(),
      expiresAt = now + localMcpCatalogLifetime
    const permit = issueLocalMcpCatalog(key, {
      id,
      pin: sel.pin,
      resourceId: scope.resource,
      versionId: sel.row.versionId,
      definitionDigest: sel.row.digest,
      installationRevision: sel.permission.revision,
      input: { bytes: input.length, digest: sha256(input) },
      issuedAt: now,
      expiresAt,
    })
    await c.query(
      `INSERT INTO team_local_mcp_checks(id,workspace_id,owner_id,team_id,resource_id,version_id,node_id,
      host_revision,installation_id,request_id,permit,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        id,
        scope.owner.workspace.id,
        scope.owner.userId,
        scope.team,
        scope.resource,
        sel.row.versionId,
        sel.row.nodeId,
        sel.pin.revision,
        sel.permission.requestId,
        requestId,
        JSON.stringify(permit),
        new Date(expiresAt),
      ],
    )
    await notify(c, scope)
    return { id, permit, input }
  })
  if (request.permit && request.input)
    void execute(ctx, scope, request.permit, request.input).catch(() => {})
  return { id: request.id }
}
