import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  AccountDescriptor,
  ScriptApplicationAccount,
  ScriptApplicationAccountChoice,
  ScriptApplicationAccounts,
  TeamResource,
} from '@teloa/protocol'
import { httpScriptTools } from '@teloa/protocol'
import { cliCredentialVariable } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import { httpCredentialSource, mcpCredentialSource } from '../mcp-tools/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { programDeclaration, programManifest, requireFixedProgram } from './programs.ts'

type Target = { team: string; resource: string; employee: string }

export async function selectedScriptAccount(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  target: Target,
  artifactId: string,
  input: ScriptApplicationAccount,
) {
  const selection = await accounts(ctx, client, owner, target, artifactId, input)
  const option = selection.options.find((candidate) => candidate.grantId === selection.grantId)
  if (!option) throw new HttpError(409, 'script_application_account_' + selection.state)
  return option
}

async function accounts(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  target: Target,
  artifactId: string,
  input: ScriptApplicationAccount,
): Promise<ScriptApplicationAccounts> {
  const { team, employee } = target
  const { rows } = await client.query<
    ScriptApplicationAccounts['options'][number] & {
      applicationId: string
      definition: Extract<TeamResource, { kind: 'application' }>
      accountSettings: AccountDescriptor['settings']
      connectionSettings: AccountDescriptor['settings'] | null
      connectionId: string | null
      endpoint: string | null
    }
  >(
    `SELECT g.id AS "grantId",g.account_id AS "accountId",a.name,r.id AS "applicationId",
       v.definition,a.settings AS "accountSettings",b.account_id AS "connectionId",
       c.settings AS "connectionSettings",c.settings->>'url' AS endpoint
     FROM employee_tool_grants g JOIN team_resources r ON r.id=g.application_id
     JOIN team_versions v ON v.id=r.version_id JOIN team_accounts a ON a.id=g.account_id
     LEFT JOIN team_resource_bindings b ON b.resource_id=r.id AND b.kind='connection'
     LEFT JOIN team_accounts c ON c.id=b.account_id
     WHERE g.employee_id=$1 AND r.team_id=$2 AND g.revoked_at IS NULL
       AND r.kind='application' AND r.source || '/' || r.resource_key=$3 AND g.tool=$4
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(v.definition#>'{definition,tools}') d
                   WHERE d->>'key'=$4)
     ORDER BY a.name,a.id`,
    [employee, team, input.application, input.operation],
  )
  const options: ScriptApplicationAccounts['options'] = []
  for (const {
    applicationId,
    definition,
    accountSettings,
    connectionSettings,
    connectionId,
    endpoint,
    ...candidate
  } of rows) {
    try {
      const grant = await ctx.teamAccess.configuredGrant(
        client,
        owner,
        team,
        employee,
        applicationId,
        candidate.accountId,
        input.operation,
      )
      if (grant.grantId !== candidate.grantId) continue
      if (
        definition.definition.transport === 'cli' &&
        definition.definition.authentication !== 'none' &&
        (definition.definition.authentication !== 'environment' ||
          accountSettings.secret.mode !== 'environment' ||
          !cliCredentialVariable.safeParse(accountSettings.secret.variable).success)
      )
        continue
      const http = definition.definition.transport === 'http'
      const pair = httpScriptTools(definition.definition)
      const remoteWrite =
        definition.definition.mcpTransport === 'streamable-http' &&
        definition.definition.tools.find(
          (tool) => tool.action === 'write' && tool.key === input.operation,
        )
      const lookup =
        pair?.write === input.operation ? pair.lookup : remoteWrite && remoteWrite.lookup
      if (lookup) {
        await ctx.teamAccess.configuredGrant(
          client,
          owner,
          team,
          employee,
          applicationId,
          candidate.accountId,
          lookup,
        )
      }
      if (http || definition.definition.mcpTransport === 'streamable-http') {
        if (definition.definition.authentication === 'oauth') {
          if (
            !connectionId ||
            !endpoint ||
            !(await ctx.applicationOAuth.ready(
              client,
              { team, app: applicationId, connection: connectionId, identity: candidate.accountId },
              endpoint,
            ))
          )
            continue
        } else if (
          !(http
            ? httpCredentialSource(definition, accountSettings, connectionSettings ?? undefined)
            : mcpCredentialSource(definition, accountSettings))
        ) {
          continue
        }
      }
      options.push(candidate)
    } catch (error) {
      if (!(error instanceof HttpError) || ![403, 404, 409].includes(error.status)) throw error
    }
  }
  const { rows: saved } = await client.query<{ grantId: string; revision: number }>(
    `SELECT grant_id AS "grantId",revision FROM employee_skill_application_accounts
     WHERE artifact_id=$1 AND employee_id=$2 AND script=$3 AND application=$4 AND operation=$5`,
    [artifactId, employee, input.script, input.application, input.operation],
  )
  const selected = saved[0]
  if (selected)
    return {
      state: options.some((option) => option.grantId === selected.grantId) ? 'selected' : 'stale',
      ...selected,
      options,
    }
  if (options.length === 1)
    return { state: 'automatic', revision: 0, grantId: options[0]!.grantId, options }
  return {
    state: options.length > 1 ? 'choose' : 'unavailable',
    revision: 0,
    grantId: null,
    options,
  }
}

export async function scriptAccounts(
  ctx: Context,
  owner: TeamScope,
  target: Target,
  input: ScriptApplicationAccount,
  choice?: ScriptApplicationAccountChoice,
): Promise<ScriptApplicationAccounts> {
  const scope = { workspace: owner.workspace.id, team: target.team, resource: target.resource }
  const { manifest } = await programManifest(ctx, scope, input.versionId, input.digest)
  if (
    !manifest?.scripts
      .find((script) => script.id === input.script)
      ?.applications.some(
        ({ application, operation }) =>
          application === input.application && operation === input.operation,
      )
  )
    throw new HttpError(404, 'script_application_operation_missing')
  return ctx.database.retryRolledBackTransaction(async (client) => {
    const definition = await programDeclaration(client, scope, !!choice)
    requireFixedProgram(definition, input.versionId, input.digest)
    if (!definition.verified || !definition.storedId)
      throw new HttpError(409, 'skill_program_file_required')
    const { rowCount } = await client.query(
      `SELECT 1 FROM team_employees WHERE team_id=$1 AND id::text=$2 AND status!='retired'
       AND retirement_request IS NULL FOR SHARE`,
      [target.team, target.employee],
    )
    if (!rowCount) throw new HttpError(404, 'employee_not_found')
    const view = await accounts(ctx, client, owner, target, definition.storedId, input)
    if (!choice) return view
    if (!view.options.some((option) => option.grantId === choice.grantId))
      throw new HttpError(403, 'employee_tool_not_authorized')
    if (view.state === 'selected' && view.grantId === choice.grantId) return view
    if (view.revision !== choice.previousRevision)
      throw new HttpError(409, 'script_application_account_changed')
    const revision = view.revision + 1
    await client.query(
      `INSERT INTO employee_skill_application_accounts
        (artifact_id,employee_id,script,application,operation,grant_id,revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (artifact_id,employee_id,script,application,operation) DO UPDATE
       SET grant_id=EXCLUDED.grant_id,revision=EXCLUDED.revision`,
      [
        definition.storedId,
        target.employee,
        input.script,
        input.application,
        input.operation,
        choice.grantId,
        revision,
      ],
    )
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
    return { ...view, state: 'selected', grantId: choice.grantId, revision }
  })
}
