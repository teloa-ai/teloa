import type { PoolClient } from 'pg'
import type { TeamScope } from '../teams/index.ts'
import { workspaceTarget } from '../environments/index.ts'
import { HttpError } from '../http/index.ts'

export type MaterialFileWrite = { environmentId: string; path: string; version: string } & (
  { mode: 'register'; registrationProof: string } | { mode: 'refresh'; previous: string }
)
export async function guardMaterialFileWrite(
  c: PoolClient,
  owner: TeamScope,
  id: string | null,
  file?: MaterialFileWrite,
) {
  if (file) await workspaceTarget(c, owner, file.environmentId, true)
  if (file?.mode === 'register') {
    const key = [owner.workspace.id, file.environmentId, file.path]
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(key)])
    const exists = await c.query(
      'SELECT 1 FROM material_file_sources WHERE workspace_id=$1 AND environment_id=$2 AND path=$3 AND active',
      key,
    )
    if (exists.rowCount) throw new HttpError(409, 'material_file_already_tracked')
    return
  }
  const row = (
    await c.query<{ active: boolean; version: string }>(
      'SELECT active,observed_version AS version FROM material_file_sources WHERE document_id=$1 FOR UPDATE',
      [id],
    )
  ).rows[0]
  if (file && (!row?.active || row.version !== file.previous))
    throw new HttpError(409, 'material_source_changed')
  if (!file && row?.active) throw new HttpError(409, 'material_file_source_managed')
}
export async function recordMaterialFileRead(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  requestId: string,
  digest: string,
  file: MaterialFileWrite,
) {
  if (file.mode === 'register') {
    await c.query(
      `INSERT INTO material_file_sources(document_id,workspace_id,environment_id,path,request_id,registration_proof,first_digest,observed_version,status)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'current')`,
      [
        id,
        owner.workspace.id,
        file.environmentId,
        file.path,
        requestId,
        file.registrationProof,
        digest,
        file.version,
      ],
    )
  } else {
    await c.query(
      "UPDATE material_file_sources SET observed_version=$2,status='current',checked_at=clock_timestamp(),next_check=clock_timestamp()+interval '1 minute' WHERE document_id=$1",
      [id, file.version],
    )
  }
}
