import { randomUUID, type KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  applicationInputPrefix,
  canonicalJson,
  localMcpSessionLifetime,
  localMcpSessionPermit,
  matchesMcpSession,
  packApplicationInput,
  sameBinding,
  sha256,
  signLocalMcpSession,
  signMcpReadPermit,
  skillPermitLifetimeMs,
  smallMcpSchemaBytes,
  type Binding,
  type LocalMcpGrantPage,
  type LocalMcpPermitRequest,
  type LocalMcpSessionPermit,
  type McpReadClaim,
  type SkillAuthorityReply,
} from '@teloa/protocol/node'
import {
  employeeLocalProgram,
  employeeLocalRead,
  localGrantIds,
  type EmployeeLocalRead,
} from '../application-programs/index.ts'
import { findOwnedSkillHostPin } from '../nodes/index.ts'
import { HttpError } from '../http/index.ts'
import type { SchemaFileReader } from '../files/index.ts'
import { savedPermit, storeInvocation, type StoredPermit } from './program-invocations.ts'
import { pairedToolTurn } from './tool-access.ts'

const denied = () => new HttpError(403, 'employee_local_mcp_unavailable')
type Turn = { task_id: string; employee_id: string; execution_id: string }
export async function localEmployeePage(
  ctx: Context,
  c: PoolClient,
  b: Binding,
  employee: string,
  execution: string,
  after: string | null,
): Promise<LocalMcpGrantPage> {
  const ids = await localGrantIds(c, b, employee, after),
    items: LocalMcpGrantPage['items'] = []
  for (const id of ids.slice(0, 4)) {
    try {
      const r = await employeeLocalRead(ctx, c, b, employee, id),
        schema = r.observed.definition.input
      const bytes = Buffer.from(canonicalJson(schema))
      items.push({
        grantId: id,
        toolDigest: r.observed.digest,
        operation: r.tool,
        resourceId: r.resource_id,
        versionId: r.version_id,
        accountId: r.account_id,
        title: r.resource.title,
        operationTitle: r.observed.title,
        accountName: r.account_name,
        input:
          bytes.length <= smallMcpSchemaBytes
            ? { kind: 'inline', value: schema }
            : { kind: 'file', file: await ctx.files.attachMcpSchema(c, b, execution, id, bytes) },
      })
    } catch (error) {
      if (!(error instanceof HttpError) || ![403, 404, 409].includes(error.status)) throw error
    }
  }
  return { items, next: ids.length > 4 ? ids[3]! : null }
}
export function localSchemaReader(ctx: Context): SchemaFileReader {
  return async (c, scope, execution) => {
    const { row } = await pairedToolTurn(ctx, c, execution, scope.binding)
    const r = await employeeLocalRead(ctx, c, scope.binding, row.employee_id, scope.grantId)
    return Buffer.from(canonicalJson(r.observed.definition.input))
  }
}
async function sessionFor(
  c: PoolClient,
  key: KeyObject,
  b: Binding,
  turn: Turn,
  r: EmployeeLocalRead,
) {
  if (!b.teamId) throw denied()
  const pin = await findOwnedSkillHostPin(
    c,
    { userId: b.userId, workspace: { id: b.workspaceId } },
    b.teamId,
  )
  if (!pin || !sameBinding(b, pin.binding) || pin.revision !== r.host_revision) throw denied()
  const values = [
    turn.execution_id,
    b.nodeId,
    turn.employee_id,
    r.account_id,
    r.resource_id,
    r.version_id,
    r.host_revision,
    r.installation_revision,
  ]
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    'local-mcp-session:' + values.join(':'),
  ])
  const existing = (
    await c.query<{ permit: LocalMcpSessionPermit }>(
      'SELECT permit FROM team_local_mcp_sessions WHERE execution_id=$1 AND node_id=$2 AND employee_id=$3 AND account_id=$4 AND resource_id=$5 AND version_id=$6 AND host_revision=$7 AND installation_revision=$8 AND expires_at>clock_timestamp() ORDER BY expires_at DESC LIMIT 1',
      values,
    )
  ).rows[0]
  if (existing) return localMcpSessionPermit.parse(existing.permit)
  const now = Date.now(),
    expiresAt = now + localMcpSessionLifetime
  const permit = signLocalMcpSession(key, {
    sessionId: randomUUID(),
    pin,
    executionId: turn.execution_id,
    taskId: turn.task_id,
    employeeId: turn.employee_id,
    accountId: r.account_id,
    resourceId: r.resource_id,
    versionId: r.version_id,
    definitionDigest: r.definition_digest,
    installationRevision: r.installation_revision,
    issuedAt: now,
    expiresAt,
  })
  await c.query(
    'INSERT INTO team_local_mcp_sessions(execution_id,node_id,employee_id,account_id,resource_id,version_id,host_revision,installation_revision,id,permit,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [...values, permit.claim.sessionId, JSON.stringify(permit), new Date(expiresAt)],
  )
  return permit
}
async function findSession(c: PoolClient, b: Binding, id: string) {
  const { rows } = await c.query<{ permit: LocalMcpSessionPermit }>(
    'SELECT permit FROM team_local_mcp_sessions WHERE id=$1 AND node_id=$2',
    [id, b.nodeId],
  )
  if (!rows[0]) throw denied()
  const permit = localMcpSessionPermit.parse(rows[0].permit)
  if (!sameBinding(permit.claim.pin.binding, b)) throw denied()
  return permit
}
export async function currentMcpSession(ctx: Context, c: PoolClient, b: Binding, id: string) {
  const permit = await findSession(c, b, id),
    s = permit.claim
  const { row } = await pairedToolTurn(ctx, c, s.executionId, b)
  if (row.task_id !== s.taskId || row.employee_id !== s.employeeId || Date.now() >= s.expiresAt)
    throw denied()
  const [idGrant] = await localGrantIds(c, b, s.employeeId, null, s)
  if (!idGrant) throw denied()
  const r = await employeeLocalRead(ctx, c, b, s.employeeId, idGrant)
  if (
    s.versionId !== r.version_id ||
    s.pin.revision !== r.host_revision ||
    s.definitionDigest !== r.definition_digest ||
    s.installationRevision !== r.installation_revision
  )
    throw denied()
  return permit
}
export async function currentLocalRead(
  ctx: Context,
  c: PoolClient,
  b: Binding,
  saved: StoredPermit,
  claim: McpReadClaim,
  purpose: 'continue' | 'receipt',
) {
  if (!sameBinding(b, claim.binding)) throw denied()
  const { row } = await pairedToolTurn(ctx, c, claim.executionId, b)
  if (row.employee_id !== claim.employeeId || row.task_id !== claim.taskId) throw denied()
  const r = await employeeLocalRead(ctx, c, b, row.employee_id, claim.grantId)
  const { file, resource } = await employeeLocalProgram(c, b, r),
    session = await findSession(c, b, claim.sessionId)
  if (
    !matchesMcpSession(session.claim, claim) ||
    saved.host_revision !== r.host_revision ||
    r.installation_revision !== claim.installationRevision ||
    r.version_id !== claim.versionId ||
    r.definition_digest !== claim.definitionDigest ||
    r.account_id !== claim.accountId ||
    r.resource_id !== claim.resourceId ||
    r.tool !== claim.operation ||
    r.observed.digest !== claim.toolDigest ||
    file.id !== saved.source_artifact_id
  )
    throw denied()
  if (
    purpose === 'continue' &&
    (Date.now() < claim.issuedAt ||
      Date.now() >= Math.min(claim.expiresAt, session.claim.expiresAt))
  )
    throw denied()
  const prefix = applicationInputPrefix(resource)
  if (prefix.length + file.bytes !== claim.artifact.bytes) throw denied()
  return { ...file, prefix }
}
export async function issueLocalRead(
  ctx: Context,
  key: KeyObject,
  c: PoolClient,
  b: Binding,
  turn: Turn,
  call: LocalMcpPermitRequest,
): Promise<SkillAuthorityReply> {
  if (!b.teamId) throw denied()
  const r = await employeeLocalRead(ctx, c, b, turn.employee_id, call.grantId)
  if (r.observed.digest !== call.toolDigest) throw denied()
  const fingerprint = sha256(canonicalJson(call))
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    'skill-invocation:' + call.invocationId,
  ])
  const saved = await savedPermit(c, call.invocationId, b.nodeId)
  if (saved) {
    if (
      !('kind' in saved.claim) ||
      saved.claim.kind !== 'application-mcp-read' ||
      saved.request_digest !== fingerprint ||
      saved.claim.executionId !== call.executionId
    )
      throw denied()
    await currentLocalRead(ctx, c, b, saved, saved.claim, 'receipt')
    return {
      kind: 'localMcpRead',
      permit: signMcpReadPermit(key, saved.claim),
      session: await findSession(c, b, saved.claim.sessionId),
    }
  }
  const { file, resource } = await employeeLocalProgram(c, b, r),
    session = await sessionFor(c, key, b, turn, r)
  const bytes = packApplicationInput(resource, await ctx.files.content.read(file)),
    now = Date.now()
  const permit = signMcpReadPermit(key, {
    ...call,
    kind: 'application-mcp-read',
    binding: { ...b, teamId: b.teamId },
    executorKey: session.claim.pin.executorKey,
    receiptId: randomUUID(),
    taskId: turn.task_id,
    employeeId: turn.employee_id,
    resourceId: r.resource_id,
    versionId: r.version_id,
    definitionDigest: r.definition_digest,
    installationRevision: r.installation_revision,
    accountId: r.account_id,
    operation: r.tool,
    sessionId: session.claim.sessionId,
    artifact: { id: randomUUID(), bytes: bytes.length, digest: sha256(bytes) },
    issuedAt: now,
    expiresAt: Math.min(now + skillPermitLifetimeMs, session.claim.expiresAt),
  })
  await storeInvocation(ctx, c, b, r.host_revision, fingerprint, file.id, permit)
  return { kind: 'localMcpRead', permit, session }
}
