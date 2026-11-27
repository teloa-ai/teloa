import { backgroundPaused } from '../background-control/index.ts'
import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import {
  actionAccessRequest,
  actionAccessPath,
  canonicalJson,
  checkRequestProof,
  requestProof,
  scopedActionInput,
  sealScopedInput,
  sha256,
  type ScopedActionInput,
  type ActionAccessRequest,
  type Binding,
  type McpActionPair,
} from '@teloa/protocol/node'
import type { TeamResource } from '@teloa/protocol'
import { lockOperation, freshDigest } from '../approvals/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { checkActionRecord } from './conditions.ts'
import { mcpCredentialSource } from '../mcp-tools/index.ts'

export async function actionAccess(
  ctx: Context,
  key: KeyObject | undefined,
  id: string,
  request: IncomingMessage,
) {
  const parsed = actionAccessRequest.safeParse(await jsonBody(request)),
    proof = request.headers['x-teloa-proof']
  if (!key || !parsed.success || typeof proof !== 'string')
    throw new HttpError(403, 'action_proof_required')
  return issueActionInput(ctx, key, id, parsed.data, proof)
}

export function issueActionInput(
  ctx: Context,
  key: KeyObject,
  id: string,
  input: ActionAccessRequest,
  proof: string,
  listener?: { binding: Binding; executionId: string },
) {
  const path = actionAccessPath(id),
    claim = sha256(canonicalJson(input))
  return ctx.database.transaction(async (client) => {
    const target = (
      await client.query<{
        execution_id: string
        token: string
        node_key: string
        account_id: string
        connection_id: string
        application_id: string
        app: TeamResource
        action: TeamResource
        mcp: McpActionPair | null
      }>(
        `SELECT o.execution_id,c.id AS token,n.public_key AS node_key,b.account_id,b.connection_id,b.application_id,v.definition AS app,av.definition AS action,
        CASE WHEN pinned.id IS NOT NULL THEN jsonb_build_object(
          'write',jsonb_build_object('name',original.tool,'digest',original.mcp_tool_digest),
          'lookup',jsonb_build_object('name',pinned.tool,'digest',pinned.mcp_tool_digest)) END AS mcp
      FROM work_action_calls b JOIN work_operations o ON o.id=b.operation_id JOIN executions e ON e.id=o.execution_id JOIN execution_commands c ON c.execution_id=e.id
      JOIN employee_tool_grants original ON original.id=o.employee_grant_id LEFT JOIN employee_tool_grants pinned ON pinned.id=b.mcp_lookup_grant_id
      JOIN node_bindings n ON n.node_id=e.node_id AND n.team_id=b.team_id AND n.environment_id=o.environment_id AND n.revoked_at IS NULL
      JOIN team_versions v ON v.id=b.application_version JOIN team_versions av ON av.id=b.action_version WHERE o.id::text=$1`,
        [id],
      )
    ).rows[0]
    if (!target || !checkRequestProof(target.node_key, target.token, 'POST', path, claim, proof))
      throw new HttpError(403, 'action_proof_rejected')
    const op = await lockOperation(client, target.execution_id)
    if (
      listener &&
      (target.execution_id !== listener.executionId ||
        op.nodeId !== listener.binding.nodeId ||
        op.environmentId !== listener.binding.environmentId ||
        op.userId !== listener.binding.userId ||
        op.workspaceId !== listener.binding.workspaceId ||
        op.source?.teamId !== listener.binding.teamId)
    ) {
      throw new HttpError(403, 'action_proof_rejected')
    }
    const claimState = (
      await client.query<{ write_claim: string | null }>(
        'SELECT write_claim FROM work_action_calls WHERE operation_id=$1 FOR UPDATE',
        [id],
      )
    ).rows[0]!
    if (
      !op.source ||
      op.operationState !== 'issued' ||
      freshDigest(op) !== op.digest ||
      !op.lookupAuthorized
    )
      throw new HttpError(403, 'action_access_unavailable')
    if (
      input.mode === 'write' &&
      ((await backgroundPaused(client, op.workspaceId)) ||
        op.reason === 'connection_lost_after_permit' ||
        !op.authorized ||
        !op.delegationValid ||
        op.approval !== 'approved' ||
        op.decisionDigest !== op.digest ||
        op.expired ||
        (claimState.write_claim !== null && claimState.write_claim !== claim))
    )
      throw new HttpError(403, 'action_write_unavailable')
    const owner = { userId: op.userId, workspace: { id: op.workspaceId } },
      team = op.source.teamId
    if (input.mode === 'write') {
      if (target.action.kind !== 'business-action')
        throw new HttpError(409, 'action_version_unavailable')
      await checkActionRecord(client, team, op.source.recordId, target.action.definition.conditions)
    }
    const connection = await ctx.teamAccess.requireAccount(
      client,
      owner,
      team,
      target.connection_id,
      'connection',
    )
    const account = await ctx.teamAccess.requireAccount(
      client,
      owner,
      team,
      target.account_id,
      'account',
    )
    const endpoint = 'url' in connection.settings && connection.settings.url
    if (!endpoint || target.app.kind !== 'application')
      throw new HttpError(409, 'action_connection_unavailable')
    const remoteMcp = target.app.definition.transport === 'mcp'
    if (remoteMcp && (!target.mcp || !ctx.nodes?.supportsMcpActions(op.nodeId)))
      throw new HttpError(409, 'team_mcp_action_node_required')
    const seal = (authentication: ScopedActionInput['authentication']) =>
      sealScopedInput(input.publicKey, scopedActionInput, {
        mode: input.mode,
        operationId: id,
        executionId: op.executionId,
        nodeId: op.nodeId,
        teamId: team,
        digest: op.digest,
        endpoint,
        ...(remoteMcp && target.mcp ? { mcp: target.mcp } : {}),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        authentication,
      })
    let sealed: string
    if (target.app.definition.authentication === 'none') sealed = await seal({ kind: 'none' })
    else if (target.app.definition.authentication === 'oauth') {
      const value = await ctx.applicationOAuth.access(
        owner,
        {
          team,
          app: target.application_id,
          connection: target.connection_id,
          identity: target.account_id,
        },
        endpoint,
      )
      sealed = await seal({ kind: 'bearer', value })
    } else {
      const secrets = [account.settings.secret, connection.settings.secret].filter(
        (s) => s.mode !== 'none',
      )
      const secret = remoteMcp ? mcpCredentialSource(target.app, account.settings) : secrets[0]
      if (
        !secret ||
        secret.mode === 'none' ||
        (!remoteMcp &&
          (target.app.definition.authentication !== 'bearer' ||
            new Set(secrets.map((v) => canonicalJson(v))).size !== 1))
      )
        throw new HttpError(409, 'action_credential_unavailable')
      sealed =
        secret.mode === 'environment'
          ? await seal({ kind: 'environment', variable: secret.variable })
          : await ctx.credentials.use(client, owner, team, secret.credentialId, (value) =>
              seal({ kind: 'bearer', value }),
            )
    }
    if (input.mode === 'write')
      await client.query('UPDATE work_action_calls SET write_claim=$2 WHERE operation_id=$1', [
        id,
        claim,
      ])
    return { sealed, proof: requestProof(key, target.token, 'RESPONSE', path, sha256(sealed)) }
  })
}
