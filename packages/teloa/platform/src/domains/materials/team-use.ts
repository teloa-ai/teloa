import type { PoolClient } from 'pg'
import type { MaterialTeamUse, MaterialUse, MaterialVersion } from '@teloa/protocol'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import type { MaterialStore } from './store.ts'

const usage = 'team_id AS "teamId",version,active,searchable,revision'
export async function teamUse(
  client: PoolClient,
  owner: TeamScope,
  store: MaterialStore,
  document: string,
  team: string,
  input?: MaterialTeamUse,
): Promise<MaterialUse> {
  await requireFormalTeam(client, owner, team)
  await store.document(client, owner, document, !!input)
  const current = (
    await client.query<MaterialUse>(
      'SELECT ' + usage + ' FROM material_team_uses WHERE document_id=$1 AND team_id=$2',
      [document, team],
    )
  ).rows[0] ?? { teamId: team, version: null, active: false, searchable: false, revision: 0 }
  if (!input) return current
  const active = input.use.mode !== 'remove',
    version = input.use.mode === 'fixed' ? input.use.version : null,
    searchable = input.use.mode === 'remove' ? false : input.use.searchable
  if (input.expectedRevision !== current.revision) {
    if (
      current.revision === input.expectedRevision + 1 &&
      current.active === active &&
      current.version === version &&
      current.searchable === searchable
    )
      return current
    throw new HttpError(409, 'material_team_use_changed')
  }
  if (version !== null) await store.version(client, document, version)
  const updated = await client.query<MaterialUse>(
    'INSERT INTO material_team_uses(document_id,team_id,version,active,searchable,revision)VALUES($1,$2,$3,$4,$5,1) ON CONFLICT(document_id,team_id) DO UPDATE SET version=EXCLUDED.version,active=EXCLUDED.active,searchable=EXCLUDED.searchable,revision=material_team_uses.revision+1 RETURNING ' +
      usage,
    [document, team, version, active, searchable],
  )
  return updated.rows[0]!
}
export async function teamMaterials(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  before: string | null,
) {
  await requireFormalTeam(client, owner, team)
  const rows = await client.query<MaterialVersion & { following: boolean; searchable: boolean }>(
    `SELECT d.id AS "documentId",v.version,v.title,v.format,v.digest,v.bytes,v.created_at AS "createdAt",
     v.distributable,v.distribution_revision AS "distributionRevision",u.version IS NULL AS following,u.searchable
     FROM material_team_uses u JOIN material_documents d ON d.id=u.document_id JOIN material_versions v ON v.document_id=d.id AND v.version=COALESCE(u.version,d.head)
     WHERE u.team_id=$1 AND u.active AND d.workspace_id=$2 AND d.owner_id=$3 AND ($4::text IS NULL OR d.id::text>$4) ORDER BY d.id LIMIT 101`,
    [team, owner.workspace.id, owner.userId, before],
  )
  const items = rows.rows.slice(0, 100)
  return { items, next: rows.rows.length > 100 ? items.at(-1)!.documentId : null }
}
export async function teamMaterialVersion(
  store: MaterialStore,
  client: PoolClient,
  owner: TeamScope,
  team: string,
  document: string,
  version: number,
) {
  const grant = await teamUse(client, owner, store, document, team)
  if (!grant.active || (grant.version !== null && grant.version !== version))
    throw new HttpError(404, 'team_material_not_found')
  return store.version(client, document, version)
}
