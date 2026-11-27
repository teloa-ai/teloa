import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { McpObservedTool, TeamResource } from '@teloa/protocol'
import type { Binding } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { installedProgram } from './editions.ts'

type Application = Extract<TeamResource, { kind: 'application' }>
export interface EmployeeLocalRead {
  grant_id: string
  account_id: string
  account_name: string
  resource_id: string
  version_id: string
  tool: string
  definition_digest: string
  installation_revision: number
  host_revision: number
  observed: McpObservedTool
  resource: Application
}
const denied = () => new HttpError(403, 'employee_local_mcp_unavailable')
function owner(binding: Binding) {
  return { userId: binding.userId, workspace: { id: binding.workspaceId } }
}
/** All readers use the same current employee, account, installation and observed tool definition. */
export async function employeeLocalRead(
  ctx: Context,
  c: PoolClient,
  b: Binding,
  employee: string,
  grant: string,
) {
  if (!b.teamId) throw denied()
  const row = (
    await c.query<EmployeeLocalRead>(
      'SELECT * FROM employee_local_mcp_reads WHERE workspace_id=$1 AND owner_id=$2 AND team_id=$3 AND node_id=$4 AND employee_id=$5 AND grant_id=$6',
      [b.workspaceId, b.userId, b.teamId, b.nodeId, employee, grant],
    )
  ).rows[0]
  if (!row) throw denied()
  const authorized = await ctx.teamAccess.authorize(
    c,
    owner(b),
    b.teamId,
    employee,
    row.resource_id,
    row.account_id,
    row.tool,
  )
  if (authorized.grantId !== grant || authorized.environmentId !== b.environmentId) throw denied()
  return row
}
export async function employeeLocalProgram(c: PoolClient, b: Binding, read: EmployeeLocalRead) {
  if (!b.teamId) throw denied()
  const edition = await installedProgram(c, owner(b), b.teamId, read.resource_id, true)
  if (
    edition.nodeId !== b.nodeId ||
    edition.environmentId !== b.environmentId ||
    edition.digest !== read.definition_digest ||
    edition.versionId !== read.version_id ||
    !edition.file ||
    edition.file.digest !== edition.program.dependencyLock.sha256 ||
    edition.resource.definition.authentication !== 'none' ||
    edition.resource.definition.mcpTransport !== 'stdio'
  )
    throw denied()
  return { resource: edition.resource, file: edition.file }
}
export async function localGrantIds(
  c: PoolClient,
  b: Binding,
  employee: string,
  after: string | null,
  scope?: { resourceId: string; accountId: string },
) {
  const { rows } = await c.query<{ grant_id: string }>(
    'SELECT grant_id FROM employee_local_mcp_reads WHERE workspace_id=$1 AND owner_id=$2 AND team_id=$3 AND node_id=$4 AND employee_id=$5 ' +
      'AND ($6::uuid IS NULL OR grant_id>$6) AND ($7::uuid IS NULL OR resource_id=$7 AND account_id=$8) ORDER BY grant_id LIMIT 5',
    [
      b.workspaceId,
      b.userId,
      b.teamId,
      b.nodeId,
      employee,
      after,
      scope?.resourceId ?? null,
      scope?.accountId ?? null,
    ],
  )
  return rows.map((r) => r.grant_id)
}
