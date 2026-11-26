import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { buffer } from 'node:stream/consumers'
import type {
  SkillProgramDecision,
  SkillProgramPermissionRequest,
  TeamSkillProgram,
  TeamProgramManifest,
} from '@teloa/protocol'
import { readSkillArchive, type FileRef } from '@teloa/protocol/node'
import { publishResourceArtifact, resourceFileState } from '../files/index.ts'
import { HttpError } from '../http/index.ts'

type Reader = Pick<PoolClient, 'query'>
export type ProgramScope = { workspace: string; team: string; resource: string }
type Declaration = Omit<TeamSkillProgram, 'file' | 'isolation' | 'executionHost'> & {
  storedId: string | null
  bytes: number | null
  verified: boolean
}

export async function programDeclaration(client: Reader, scope: ProgramScope, lock = false) {
  const row = (
    await client.query<Declaration>(
      `SELECT t.id AS "teamId",t.name AS "teamName",r.id AS "resourceId",v.definition->>'title' AS title,v.source,
      v.resource_key AS key,v.version,v.id AS "versionId",v.definition#>>'{definition,program,artifact}' AS artifact,
      v.definition#>>'{definition,program,digest}' AS digest,a.id AS "storedId",a.bytes,a.verified_at IS NOT NULL AS verified,
      (SELECT jsonb_build_object('requestId',p.request_id,'granted',p.granted,'revision',p.revision)
        FROM team_skill_program_permissions p WHERE p.artifact_id=a.id ORDER BY p.revision DESC LIMIT 1) AS permission
      FROM team_resources r JOIN visible_teams t ON t.id=r.team_id JOIN team_versions v ON v.id=r.version_id
      LEFT JOIN team_resource_artifacts a ON a.resource_id=r.id AND a.version_id=v.id
      WHERE t.workspace_id=$1 AND t.id::text=$2 AND r.id::text=$3 AND NOT t.is_example
        AND r.kind='skill' AND v.definition->'definition' ? 'program'` +
        (lock ? ' FOR NO KEY UPDATE OF r' : ''),
      [scope.workspace, scope.team, scope.resource],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'team_skill_program_missing')
  return row
}
export function requireFixedProgram(row: Declaration, version: string, digest: string) {
  if (row.versionId !== version || row.digest !== digest)
    throw new HttpError(409, 'skill_program_version_changed')
}
function reference(row: Declaration): FileRef | null {
  return row.verified && row.storedId && row.bytes !== null
    ? { id: row.storedId, digest: row.digest, bytes: row.bytes }
    : null
}
function fileState(ctx: Context, row: Declaration) {
  return resourceFileState(ctx, reference(row))
}

async function executionHost(
  client: Reader,
  workspace: string,
  program: Declaration,
): Promise<TeamSkillProgram['executionHost']> {
  const binding = (
    await client.query<{ registered: boolean; receipt: Date | null }>(
      `SELECT h.executor_key IS NOT NULL AS registered,(
         SELECT i.confirmed_at FROM team_skill_invocations i
         WHERE i.source_artifact_id=$3 AND i.node_id=n.node_id AND i.host_revision=h.revision
           AND i.confirmed_at IS NOT NULL AND i.claim->>'executorKey'=h.executor_key
           AND i.claim->>'resourceId'=$4 AND i.claim->>'versionId'=$5 AND i.claim#>>'{artifact,digest}'=$6
         ORDER BY i.confirmed_at DESC LIMIT 1
       ) AS receipt FROM team_environments e
       JOIN node_bindings n ON n.environment_id=e.environment_id AND n.team_id=e.team_id AND n.revoked_at IS NULL
       JOIN workspaces w ON w.id=n.workspace_id AND w.owner_id=n.owner_id
       LEFT JOIN team_skill_hosts h ON h.node_id=n.node_id
       WHERE w.id=$1 AND e.team_id=$2`,
      [
        workspace,
        program.teamId,
        program.storedId,
        program.resourceId,
        program.versionId,
        program.digest,
      ],
    )
  ).rows[0]
  if (!binding) return { registration: 'unpaired', lastVerifiedReceiptAt: null }
  if (!binding.registered) return { registration: 'unregistered', lastVerifiedReceiptAt: null }
  return {
    registration: 'registered',
    lastVerifiedReceiptAt: binding.receipt?.toISOString() ?? null,
  }
}

export async function programDetail(ctx: Context, scope: ProgramScope): Promise<TeamSkillProgram> {
  const row = await programDeclaration(ctx.database.pool, scope)
  const [file, host] = await Promise.all([
    fileState(ctx, row),
    executionHost(ctx.database.pool, scope.workspace, row),
  ])
  const {
    teamId,
    teamName,
    resourceId,
    title,
    source,
    key,
    version,
    versionId,
    artifact,
    digest,
    permission,
  } = row
  return {
    teamId,
    teamName,
    resourceId,
    title,
    source,
    key,
    version,
    versionId,
    artifact,
    digest,
    permission,
    file,
    isolation: 'unverified',
    executionHost: host,
  }
}
export async function storeProgram(
  ctx: Context,
  scope: ProgramScope,
  version: string,
  digest: string,
  read: () => Promise<Buffer>,
) {
  requireFixedProgram(await programDeclaration(ctx.database.pool, scope), version, digest)
  const bytes = await read()
  await publishResourceArtifact(
    ctx,
    { resourceId: scope.resource, versionId: version, digest },
    bytes,
    'skill_program_digest_mismatch',
    async (client) =>
      requireFixedProgram(await programDeclaration(client, scope, true), version, digest),
  )
  return programDetail(ctx, scope)
}
export async function downloadProgram(
  ctx: Context,
  scope: ProgramScope,
  version: string,
  digest: string,
) {
  const row = await programDeclaration(ctx.database.pool, scope)
  requireFixedProgram(row, version, digest)
  const file = reference(row)
  if (!file) throw new HttpError(409, 'skill_program_file_required')
  return { file, name: row.artifact, stream: await ctx.files.content.verifiedStream(file) }
}

export async function readProgramManifest(bytes: Buffer, digest: string) {
  try {
    const { manifest } = await readSkillArchive(bytes, digest)
    return manifest
  } catch {
    // A verified opaque artifact can still be downloaded even when it declares no supported runtime.
    return null
  }
}

export async function programManifest(
  ctx: Context,
  scope: ProgramScope,
  versionId: string,
  digest: string,
): Promise<TeamProgramManifest> {
  const { stream } = await downloadProgram(ctx, scope, versionId, digest)
  return { versionId, digest, manifest: await readProgramManifest(await buffer(stream), digest) }
}

/** An owner can still check their original decision if the adopted resource has since disappeared. */
export async function programReceipt(client: Reader, scope: ProgramScope, requestId: string) {
  const result = (
    await client.query<{
      versionId: string
      digest: string
      receipt: SkillProgramDecision
      current: SkillProgramDecision | null
    }>(
      `SELECT a.version_id AS "versionId",a.digest,
      jsonb_build_object('requestId',p.request_id,'granted',p.granted,'revision',p.revision) AS receipt,
      CASE WHEN t.removed_at IS NULL AND r.version_id=a.version_id THEN
        (SELECT jsonb_build_object('requestId',q.request_id,'granted',q.granted,'revision',q.revision)
         FROM team_skill_program_permissions q WHERE q.artifact_id=a.id ORDER BY q.revision DESC LIMIT 1) END AS current
      FROM team_skill_program_permissions p JOIN team_resource_artifacts a ON a.id=p.artifact_id
      JOIN team_resources r ON r.id=a.resource_id JOIN teams t ON t.id=r.team_id
      WHERE p.workspace_id=$1 AND t.workspace_id=p.workspace_id AND t.id::text=$2 AND r.id::text=$3 AND p.request_id::text=$4`,
      [scope.workspace, scope.team, scope.resource, requestId],
    )
  ).rows[0]
  if (!result) throw new HttpError(404, 'skill_program_receipt_missing')
  return result
}

export async function decideProgramPermission(
  ctx: Context,
  scope: ProgramScope,
  input: SkillProgramPermissionRequest,
) {
  const row = await programDeclaration(ctx.database.pool, scope)
  requireFixedProgram(row, input.versionId, input.digest)
  // The same fixed file may be repaired. Check it outside the write transaction before a new grant.
  const available = input.granted && (await fileState(ctx, row)).state === 'verified'
  return ctx.database.transaction(async (c) => {
    // Separate statements ensure queued writers see the prior decision after acquiring the resource lock.
    await programDeclaration(c, scope, true)
    const current = await programDeclaration(c, scope)
    requireFixedProgram(current, input.versionId, input.digest)
    const prior = (
      await c.query<SkillProgramDecision & { artifactId: string }>(
        'SELECT artifact_id AS "artifactId",request_id AS "requestId",revision,granted FROM team_skill_program_permissions WHERE workspace_id=$1 AND request_id=$2',
        [scope.workspace, input.requestId],
      )
    ).rows[0]
    if (prior) {
      const { artifactId, ...receipt } = prior
      if (
        artifactId !== current.storedId ||
        receipt.granted !== input.granted ||
        receipt.revision !== input.previousRevision + 1
      )
        throw new HttpError(409, 'skill_program_request_conflict')
      return { receipt, current: current.permission }
    }
    const revision = current.permission?.revision ?? 0
    if (
      revision !== input.previousRevision ||
      (current.permission?.granted ?? false) === input.granted
    )
      throw new HttpError(409, 'skill_program_permission_changed')
    if (!current.storedId || (input.granted && (!available || !current.verified)))
      throw new HttpError(409, 'skill_program_file_required')
    const receipt = (
      await c.query<SkillProgramDecision>(
        `INSERT INTO team_skill_program_permissions(workspace_id,request_id,artifact_id,revision,granted) VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(workspace_id,request_id) DO NOTHING RETURNING request_id AS "requestId",revision,granted`,
        [scope.workspace, input.requestId, current.storedId, revision + 1, input.granted],
      )
    ).rows[0]
    if (!receipt) throw new HttpError(409, 'skill_program_request_conflict')
    return { receipt, current: receipt }
  })
}
