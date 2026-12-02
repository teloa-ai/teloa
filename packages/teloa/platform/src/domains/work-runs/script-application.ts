import type { Context } from 'cordis'
import type { KeyObject } from 'node:crypto'
import type { PoolClient } from 'pg'
import { httpScriptTools, type TeamResource } from '@teloa/protocol'
import {
  canonicalJson,
  sealScopedInput,
  sha256,
  skillApplicationAccess,
  skillHttpApplicationProtocolVersion,
  skillLocalApplicationProtocolVersion,
  skillMcpReceiptProtocolVersion,
  skillApplicationOperationId,
  type Binding,
  type SkillAuthorityRequest,
  type SkillApplicationAccess,
  type SkillRunClaim,
  type McpActionPair,
} from '@teloa/protocol/node'
import { assignmentConnection, requireGrantConnection } from '../team-access/index.ts'
import { HttpError } from '../http/index.ts'
import {
  applicationConnectionTarget,
  httpCredentialSource,
  mcpCredentialSource,
  observedMcpGrant,
  requireMcpActionContract,
} from '../mcp-tools/index.ts'
import { selectedScriptAccount } from '../skill-library/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { issueScriptLocalApplication } from './script-local-application.ts'

const unavailable = () => new HttpError(403, 'script_application_unavailable')

async function observedTool(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  application: string,
  target: {
    definition: Extract<TeamResource, { kind: 'application' }>
    connectionId: string
    nodeId: string
  },
  operation: string,
  action: 'read' | 'write',
) {
  const observed = await observedMcpGrant(
    client,
    team,
    application,
    target.definition,
    operation,
    owner,
  )
  if (!observed) throw unavailable()
  const report = (
    await client.query<{ readOnly: boolean | null }>(
      `SELECT item#>'{definition,readOnly}' AS "readOnly"
       FROM team_mcp_catalogs c CROSS JOIN LATERAL jsonb_array_elements(c.tools) item
       WHERE application_id=$1 AND connection_id=$2 AND node_id=$3
         AND item->>'name'=$4 AND item->>'digest'=$5`,
      [application, target.connectionId, target.nodeId, operation, observed.digest],
    )
  ).rows[0]
  if (!report || report.readOnly !== (action === 'read')) throw unavailable()
  return observed.digest
}

/** Only the original paired Node receives a scoped target. This service never invokes the external tool. */
export async function authorizeScriptApplication(
  ctx: Context,
  key: KeyObject,
  client: PoolClient,
  binding: Binding,
  claim: SkillRunClaim,
  artifactId: string,
  input: Extract<SkillAuthorityRequest, { kind: 'application' }>['input'],
  version: number,
  environmentCredentials: boolean,
) {
  const team = claim.binding.teamId
  const owner = { userId: binding.userId, workspace: { id: binding.workspaceId } }
  const { call, phase } = input
  const spec = {
    script: claim.script,
    versionId: claim.versionId,
    digest: claim.artifact.digest,
    application: call.application,
    operation: call.operation,
  }
  const option = await selectedScriptAccount(
    ctx,
    client,
    owner,
    {
      team,
      resource: claim.resourceId,
      employee: claim.employeeId,
    },
    artifactId,
    spec,
  )
  const {
    rows: [application],
  } = await client.query<{ id: string; version: string }>(
    `SELECT id,version_id AS version FROM team_resources
     WHERE team_id=$1 AND kind='application' AND source || '/' || resource_key=$2 FOR SHARE`,
    [team, call.application],
  )
  if (!application) throw unavailable()
  const target = await applicationConnectionTarget(client, owner, team, application.id)
  const defaultConnection = target.connectionId
  const connectionId =
    (await assignmentConnection(client, claim.taskId, application.id)) ?? defaultConnection
  const definition = target.definition.definition
  const tool = definition.tools.find((tool) => tool.key === call.operation)
  if (!tool || target.nodeId !== binding.nodeId) throw unavailable()
  const { action } = tool
  if (definition.transport === 'cli' || definition.mcpTransport === 'stdio') {
    if (version < skillLocalApplicationProtocolVersion || phase !== 'prepare' || action !== 'read')
      throw unavailable()
    return issueScriptLocalApplication(
      ctx,
      key,
      client,
      binding,
      claim,
      call,
      {
        resourceId: application.id,
        grantId: option.grantId,
        accountId: option.accountId,
        cli: definition.transport === 'cli',
      },
      environmentCredentials,
    )
  }
  const allowed = await ctx.teamAccess.authorize(
    client,
    owner,
    team,
    claim.employeeId,
    application.id,
    option.accountId,
    call.operation,
  )
  if (allowed.grantId !== option.grantId || allowed.environmentId !== binding.environmentId)
    throw unavailable()
  if (!connectionId) throw unavailable()
  await requireGrantConnection(client, allowed.grantId, connectionId, defaultConnection)
  const http = definition.transport === 'http'
  const pair = http && version >= skillHttpApplicationProtocolVersion && httpScriptTools(definition)
  let lookupGrant: string | null = null
  let mcpReceipt: McpActionPair | undefined
  let toolDigest: string
  const lookupAccess = async (name: string) => {
    const lookup = await ctx.teamAccess.authorize(
      client,
      owner,
      team,
      claim.employeeId,
      application.id,
      option.accountId,
      name,
    )
    if (lookup.environmentId !== binding.environmentId) throw unavailable()
    await requireGrantConnection(client, lookup.grantId, connectionId, defaultConnection)
    return lookup.grantId
  }
  if (http) {
    if (!pair || (action === 'write' ? pair.write : pair.lookup) !== call.operation)
      throw unavailable()
    if (action === 'write') lookupGrant = await lookupAccess(pair.lookup)
    toolDigest = sha256(canonicalJson([application.version, pair]))
  } else {
    if (definition.mcpTransport !== 'streamable-http') throw unavailable()
    const remote = {
      definition: target.definition,
      connectionId: connectionId,
      nodeId: target.nodeId,
    }
    toolDigest = await observedTool(
      client,
      owner,
      team,
      application.id,
      remote,
      call.operation,
      action,
    )
    if (action === 'write' && tool.lookup) {
      if (
        version < skillMcpReceiptProtocolVersion ||
        !definition.tools.some((item) => item.key === tool.lookup && item.action === 'read')
      )
        throw unavailable()
      await requireMcpActionContract(
        client,
        application.id,
        remote.connectionId,
        remote.nodeId,
        call.operation,
        tool.lookup,
      )
      lookupGrant = await lookupAccess(tool.lookup)
      mcpReceipt = {
        write: { name: call.operation, digest: toolDigest },
        lookup: {
          name: tool.lookup,
          digest: await observedTool(
            client,
            owner,
            team,
            application.id,
            remote,
            tool.lookup,
            'read',
          ),
        },
      }
    }
  }
  const connection = await ctx.teamAccess.requireAccount(
    client,
    owner,
    team,
    connectionId,
    'connection',
  )
  const account = await ctx.teamAccess.requireAccount(
    client,
    owner,
    team,
    option.accountId,
    'account',
  )
  const endpoint = 'url' in connection.settings && connection.settings.url
  if (!endpoint) throw unavailable()
  const oauth = {
    team,
    app: application.id,
    connection: connectionId,
    identity: option.accountId,
  }
  const secret = http
    ? httpCredentialSource(target.definition, account.settings, connection.settings)
    : mcpCredentialSource(target.definition, account.settings)
  let credentialVersion: number | null = null
  if (definition.authentication === 'oauth') {
    if (!(await ctx.applicationOAuth.ready(client, oauth, endpoint))) throw unavailable()
  } else if (secret?.mode === 'platform') {
    const {
      rows: [credential],
    } = await client.query<{ version: number }>(
      `SELECT version FROM platform_credentials WHERE id=$1 AND workspace_id=$2
         AND (team_id IS NULL OR team_id=$3) AND purpose='binding' AND revoked_at IS NULL FOR SHARE`,
      [secret.credentialId, binding.workspaceId, team],
    )
    if (!credential) throw unavailable()
    credentialVersion = credential.version
  } else if (!secret) {
    throw unavailable()
  }
  const fingerprint = sha256(
    canonicalJson([
      application,
      connectionId,
      toolDigest,
      lookupGrant,
      ...(mcpReceipt ? [mcpReceipt] : []),
      connection.settings,
      account.settings,
      credentialVersion,
    ]),
  )
  const params = [
    claim.invocationId,
    call.index,
    sha256(canonicalJson(call)),
    fingerprint,
    option.grantId,
  ]
  if (phase === 'dispatch') {
    const dispatched = await client.query(
      `UPDATE employee_skill_application_calls SET dispatched_at=clock_timestamp()
       WHERE invocation_id=$1 AND position=$2 AND call_digest=$3 AND target_digest=$4 AND grant_id=$5
         AND dispatched_at IS NULL`,
      params,
    )
    if (!dispatched.rowCount) throw unavailable()
    return {}
  }
  if (phase === 'inspect') {
    if (!lookupGrant) throw unavailable()
    const sent = await client.query(
      `SELECT 1 FROM employee_skill_application_calls
       WHERE invocation_id=$1 AND position=$2 AND call_digest=$3 AND target_digest=$4 AND grant_id=$5
         AND dispatched_at IS NOT NULL`,
      params,
    )
    if (!sent.rowCount) throw unavailable()
    return {}
  }
  if (phase === 'confirm') {
    const saved = await client.query(
      `UPDATE employee_skill_application_calls SET confirmed_at=COALESCE(confirmed_at,clock_timestamp()),result_digest=$6
       WHERE invocation_id=$1 AND position=$2 AND call_digest=$3 AND target_digest=$4 AND grant_id=$5
         AND dispatched_at IS NOT NULL AND (result_digest IS NULL OR result_digest=$6)`,
      [...params, input.resultDigest],
    )
    if (!saved.rowCount) throw unavailable()
    return {}
  }
  const added = await client.query(
    `INSERT INTO employee_skill_application_calls
      (invocation_id,position,call_digest,target_digest,grant_id,application_id,account_id,connection_id,operation)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
    [...params, application.id, option.accountId, connectionId, call.operation],
  )
  if (!added.rowCount) throw unavailable()
  const seal = (authentication: SkillApplicationAccess['authentication']) =>
    sealScopedInput(input.publicKey, skillApplicationAccess, {
      invocationId: claim.invocationId,
      index: call.index,
      parametersDigest: call.parametersDigest,
      endpoint,
      ...(http
        ? { http: { operationId: skillApplicationOperationId(call.invocationId, call.index) } }
        : {}),
      ...(mcpReceipt
        ? {
            mcpReceipt: {
              operationId: skillApplicationOperationId(call.invocationId, call.index),
              pair: mcpReceipt,
            },
          }
        : {}),
      tool: { name: call.operation, digest: toolDigest, action },
      authentication,
    })
  let sealed: string
  if (definition.authentication === 'oauth') {
    const token = await ctx.applicationOAuth.access(owner, oauth, endpoint)
    sealed = await seal({ kind: 'bearer', value: token })
  } else {
    if (!secret) throw unavailable()
    sealed =
      secret.mode === 'none'
        ? await seal({ kind: 'none' })
        : secret.mode === 'environment'
          ? await seal({ kind: 'environment', variable: secret.variable })
          : await ctx.credentials.use(client, owner, team, secret.credentialId, (value) =>
              seal({ kind: 'bearer', value }),
            )
  }
  if (sealed.length > 48 * 1024) throw unavailable()
  return { sealed }
}
