import { randomUUID, type KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  canonicalJson,
  packApplicationInput,
  sha256,
  signCliRunPermit,
  skillPermitLifetimeMs,
  type Binding,
  type CliPermitRequest,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { permittedCliOperation } from '../application-programs/index.ts'
import { pinnedHost, savedPermit, storeInvocation } from './program-invocations.ts'

type Edition = Pick<CliPermitRequest, 'versionId' | 'definitionDigest' | 'installationRevision'>
const unavailable = () => new HttpError(403, 'team_skill_permit_unavailable')
export async function issueCliRun(
  ctx: Context,
  key: KeyObject,
  client: PoolClient,
  binding: Binding & { teamId: string },
  row: { employee_id: string; task_id: string; execution_id: string },
  call: Omit<CliPermitRequest, keyof Edition>,
  environmentCredentials: boolean,
  edition?: Edition,
) {
  const team = binding.teamId
  const host = await pinnedHost(client, binding.nodeId)
  const grants = await permittedCliOperation(
    ctx,
    client,
    binding,
    row.employee_id,
    call,
    environmentCredentials,
  )
  if (
    edition &&
    (grants.versionId !== edition.versionId ||
      grants.definitionDigest !== edition.definitionDigest ||
      grants.installationRevision !== edition.installationRevision)
  )
    throw unavailable()
  const fixedCall = {
    ...call,
    versionId: grants.versionId,
    definitionDigest: grants.definitionDigest,
    installationRevision: grants.installationRevision,
  }
  const fingerprint = sha256(canonicalJson(fixedCall))
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    'skill-invocation:' + call.invocationId,
  ])
  const saved = await savedPermit(client, call.invocationId, binding.nodeId)
  if (saved) {
    if (
      !('kind' in saved.claim) ||
      saved.claim.kind !== 'application-cli' ||
      saved.claim.credentialVariable !== grants.credentialVariable ||
      saved.request_digest !== fingerprint ||
      saved.host_revision !== host.revision ||
      saved.claim.executorKey !== host.executor_key ||
      saved.claim.employeeId !== row.employee_id ||
      saved.claim.taskId !== row.task_id ||
      saved.source_artifact_id !== grants.file.id
    )
      throw unavailable()
    return signCliRunPermit(key, saved.claim)
  }
  const bytes = packApplicationInput(grants.resource, await ctx.files.content.read(grants.file))
  const now = Date.now()
  const permit = signCliRunPermit(key, {
    ...fixedCall,
    executionId: row.execution_id,
    kind: 'application-cli',
    ...(grants.credentialVariable ? { credentialVariable: grants.credentialVariable } : {}),
    binding: { ...binding, teamId: team },
    executorKey: host.executor_key,
    receiptId: randomUUID(),
    taskId: row.task_id,
    employeeId: row.employee_id,
    artifact: { id: randomUUID(), bytes: bytes.length, digest: sha256(bytes) },
    issuedAt: now,
    expiresAt: now + skillPermitLifetimeMs,
  })
  await storeInvocation(ctx, client, binding, host.revision, fingerprint, grants.file.id, permit)
  return permit
}
