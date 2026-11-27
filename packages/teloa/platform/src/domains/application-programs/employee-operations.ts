import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { Binding, CliGrantPage, CliPermitRequest } from '@teloa/protocol/node'
import { cliCredentialVariable } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { currentProgramPermission } from '../resources/index.ts'
import { installedProgram } from './editions.ts'

type Identity = Pick<CliPermitRequest, 'accountId' | 'grantId' | 'resourceId' | 'operation'>
const unavailable = () => new HttpError(403, 'employee_cli_unavailable')

/** The actual program must also report a verified installation before the host may issue any arguments. */
export async function permittedCliOperation(
  ctx: Context,
  client: PoolClient,
  binding: Binding,
  employee: string,
  target: Identity,
  environmentCredentials: boolean,
) {
  const team = binding.teamId
  if (!team) throw unavailable()
  const owner = { userId: binding.userId, workspace: { id: binding.workspaceId } }
  const edition = await installedProgram(client, owner, team, target.resourceId, true)
  const { resource, file } = edition
  if (
    edition.environmentId !== binding.environmentId ||
    edition.nodeId !== binding.nodeId ||
    !file ||
    file.digest !== edition.program.dependencyLock.sha256 ||
    resource.definition.transport !== 'cli'
  )
    throw unavailable()
  const tool = resource.definition.tools.find((operation) => operation.key === target.operation)
  if (!tool?.cli || tool.action !== 'read') throw unavailable()
  const permission = await currentProgramPermission(client, owner, edition)
  if (permission?.level !== 'run' || permission.digest !== edition.digest) throw unavailable()
  const grant = await ctx.teamAccess.authorizedGrant(
    client,
    owner,
    team,
    employee,
    target.resourceId,
    target.accountId,
    target.operation,
  )
  if (grant.grantId !== target.grantId) throw unavailable()
  let credentialVariable: string | undefined
  if (resource.definition.authentication !== 'none') {
    if (!environmentCredentials || resource.definition.authentication !== 'environment')
      throw unavailable()
    const { settings } = await ctx.teamAccess.requireAccount(
      client,
      owner,
      team,
      target.accountId,
      'account',
    )
    if (
      settings.secret.mode !== 'environment' ||
      !cliCredentialVariable.safeParse(settings.secret.variable).success
    )
      throw unavailable()
    credentialVariable = settings.secret.variable
  }
  const ready = await ctx.teamAccess.readinessIn(client, owner, team)
  const entry = ready.resources.find((item) => item.id === target.resourceId)
  if (!ready.online || !entry || entry.missing.some((reason) => reason !== 'binding:program'))
    throw unavailable()
  return {
    resource,
    file,
    tool,
    parameters: tool.cli.parameters,
    versionId: edition.versionId,
    definitionDigest: edition.digest,
    installationRevision: permission.revision,
    credentialVariable,
  }
}

export async function employeeCliGrants(
  ctx: Context,
  client: PoolClient,
  binding: Binding,
  employee: string,
  after: string | null,
  environmentCredentials: boolean,
): Promise<CliGrantPage> {
  const { rows } = await client.query<Identity & { accountName: string }>(
    `SELECT g.id AS "grantId",g.application_id AS "resourceId",g.account_id AS "accountId",g.tool AS operation,a.name AS "accountName"
     FROM employee_tool_grants g JOIN team_resources r ON r.id=g.application_id
     JOIN team_versions v ON v.id=r.version_id JOIN team_accounts a ON a.id=g.account_id
     WHERE g.employee_id=$1 AND r.team_id=$2 AND g.revoked_at IS NULL AND r.kind='application'
       AND v.definition#>>'{definition,transport}'='cli'
       AND (v.definition#>>'{definition,authentication}'='none' OR ($4 AND v.definition#>>'{definition,authentication}'='environment'))
       AND ($3::uuid IS NULL OR g.id>$3) ORDER BY g.id LIMIT 5`,
    [employee, binding.teamId, after, environmentCredentials],
  )
  const items: CliGrantPage['items'] = []
  for (const row of rows.slice(0, 4)) {
    try {
      const grant = await permittedCliOperation(
        ctx,
        client,
        binding,
        employee,
        row,
        environmentCredentials,
      )
      items.push({
        ...row,
        versionId: grant.versionId,
        definitionDigest: grant.definitionDigest,
        installationRevision: grant.installationRevision,
        title: grant.resource.title,
        operationTitle: grant.tool.title,
        parameters: grant.parameters.map(({ name, type, required }) => ({ name, type, required })),
      })
    } catch (error) {
      if (!(error instanceof HttpError) || ![403, 404, 409].includes(error.status)) throw error
    }
  }
  return { items, next: rows.length > 4 ? rows[3]!.grantId : null }
}
