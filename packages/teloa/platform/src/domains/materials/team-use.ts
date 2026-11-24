import type { PoolClient } from 'pg'
import type {
  MaterialIndexEntry,
  MaterialTeamUse,
  MaterialUse,
  TeamLibraryMaterial,
} from '@teloa/protocol'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { requireMaterialAccess, requireMaterialEmployee } from './employee-access.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { MaterialStore } from './store.ts'

const usage =
  'team_id AS "teamId",version,active,searchable,revision,local_version AS "localVersion",base_version AS "baseVersion"'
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
  ).rows[0] ?? {
    teamId: team,
    version: null,
    localVersion: null,
    baseVersion: null,
    active: false,
    searchable: false,
    revision: 0,
  }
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
  if (version !== null && (await store.version(client, document, version)).teamId)
    throw new HttpError(409, 'original_material_required')
  const updated = await client.query<MaterialUse>(
    'INSERT INTO material_team_uses(document_id,team_id,version,active,searchable,revision)VALUES($1,$2,$3,$4,$5,1) ON CONFLICT(document_id,team_id) DO UPDATE SET version=EXCLUDED.version,active=EXCLUDED.active,searchable=EXCLUDED.searchable,revision=material_team_uses.revision+1,local_version=CASE WHEN EXCLUDED.active THEN material_team_uses.local_version END,base_version=CASE WHEN EXCLUDED.active THEN material_team_uses.base_version END RETURNING ' +
      usage,
    [document, team, version, active, searchable],
  )
  if (!active)
    await client.query(
      "UPDATE material_employee_grants SET access='none',revision=revision+1 WHERE team_id=$1 AND document_id=$2 AND access<>'none'",
      [team, document],
    )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
  return updated.rows[0]!
}
type DirectoryScope = [
  client: PoolClient,
  owner: TeamScope,
  team: string,
  before: string | null,
  employee?: string | null,
]
async function teamMaterialPage<Row extends { documentId: string }>(
  columns: string,
  [client, owner, team, before, employee = null]: DirectoryScope,
) {
  await requireFormalTeam(client, owner, team)
  if (employee !== null) await requireMaterialEmployee(client, owner, team, employee)
  const rows = await client.query<Row>(
    `SELECT d.id AS "documentId",v.version,v.title,v.digest,${columns}
     FROM material_team_uses u JOIN material_documents d ON d.id=u.document_id JOIN material_versions v ON v.document_id=d.id AND v.version=COALESCE(u.local_version,u.version,d.head)
     WHERE u.team_id=$1 AND u.active AND d.workspace_id=$2 AND d.owner_id=$3 AND ($4::text IS NULL OR d.id::text>$4) AND ($5::uuid IS NULL OR EXISTS(SELECT 1 FROM material_employee_grants g WHERE g.team_id=u.team_id AND g.document_id=u.document_id AND g.employee_id=$5 AND g.access IN ('read','edit'))) ORDER BY d.id LIMIT 101`,
    [team, owner.workspace.id, owner.userId, before, employee],
  )
  const items = rows.rows.slice(0, 100)
  return { items, next: rows.rows.length > 100 ? items.at(-1)!.documentId : null }
}
export function teamMaterials(...scope: DirectoryScope) {
  return teamMaterialPage<TeamLibraryMaterial>(
    `v.format,v.bytes,v.created_at AS "createdAt",
     v.distributable,v.distribution_revision AS "distributionRevision",u.version IS NULL AS following,u.searchable,u.revision AS "useRevision"`,
    scope,
  )
}
export function teamMaterialIndex(...scope: DirectoryScope) {
  return teamMaterialPage<MaterialIndexEntry>(
    `u.revision AS "useRevision", CASE WHEN u.searchable THEN
      (SELECT count(*)::int FROM material_search_passages p WHERE p.document_id=v.document_id AND p.version=v.version)
    END AS passages`,
    scope,
  )
}
export async function teamMaterialVersion(
  store: MaterialStore,
  client: PoolClient,
  owner: TeamScope,
  team: string,
  document: string,
  version: number,
  employee: string | null = null,
  { taskId, searchable }: { taskId?: string | null; searchable?: boolean } = {},
) {
  const grant = await teamUse(client, owner, store, document, team)
  if (!grant.active || (searchable && !grant.searchable))
    throw new HttpError(404, 'team_material_not_found')
  if (employee !== null) await requireMaterialAccess(client, owner, team, employee, document)
  const row = await store.version(client, document, version).catch((e) => {
    if (e instanceof HttpError && e.status === 404)
      throw new HttpError(404, 'team_material_not_found')
    throw e
  })
  if (row.teamId && row.teamId !== team) throw new HttpError(404, 'team_material_not_found')
  const visible = row.teamId
    ? grant.localVersion === version
    : grant.version === null || grant.version === version
  if (!visible) {
    const pinned =
      taskId &&
      (await client.query(
        'SELECT 1 FROM work_material_references WHERE task_id=$1 AND document_id=$2 AND version=$3 AND active',
        [taskId, document, version],
      ))
    if (!pinned || !pinned.rowCount) throw new HttpError(404, 'team_material_not_found')
  }
  return row
}
