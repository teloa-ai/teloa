import type { PoolClient } from 'pg'
import {
  exportMaterialEdition,
  type ExportMaterialEdition,
  type ExportMaterialOption,
  type TeamResource,
} from '@teloa/protocol'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import type { MaterialStore } from './store.ts'
import { teamMaterialVersion } from './team-use.ts'

export async function exportOptions(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  after: string | null,
) {
  await requireFormalTeam(client, owner, team)
  let cursor: ExportMaterialEdition | undefined
  if (after !== null) {
    const [documentId, version, extra] = after.split(':')
    const parsed = exportMaterialEdition.safeParse({ documentId, version: Number(version) })
    if (extra !== undefined || !parsed.success) throw new HttpError(400, 'invalid_export_cursor')
    cursor = parsed.data
  }
  const rows = await client.query<ExportMaterialOption>(
    `SELECT d.id AS "documentId",v.version,v.title,v.digest
    FROM material_team_uses u JOIN material_documents d ON d.id=u.document_id JOIN material_versions v ON v.document_id=d.id
    WHERE u.team_id=$1 AND d.workspace_id=$2 AND d.owner_id=$3 AND u.active AND v.distributable AND ((v.team_id IS NULL AND (u.version IS NULL OR u.version=v.version)) OR (v.team_id=u.team_id AND u.local_version=v.version))
      AND ($4::uuid IS NULL OR d.id>$4 OR (d.id=$4 AND v.version<$5))
    ORDER BY d.id,v.version DESC LIMIT 101`,
    [team, owner.workspace.id, owner.userId, cursor?.documentId ?? null, cursor?.version ?? null],
  )
  const items = rows.rows.slice(0, 100),
    last = items.at(-1)
  return {
    items,
    next: rows.rows.length > 100 && last ? last.documentId + ':' + last.version : null,
  }
}

export async function readDistributable(
  store: MaterialStore,
  client: PoolClient,
  owner: TeamScope,
  team: string,
  edition: ExportMaterialEdition,
) {
  const row = await teamMaterialVersion(
    store,
    client,
    owner,
    team,
    edition.documentId,
    edition.version,
  )
  if (!row.distributable) throw new HttpError(403, 'material_distribution_denied')
  if (row.packageVersion !== null) {
    const packaged = await client.query<{
      definition: Extract<TeamResource, { kind: 'material' }>
    }>(
      'SELECT p.definition FROM material_versions v JOIN team_versions p ON p.id=v.package_version_id WHERE v.document_id=$1 AND v.version=$2',
      [edition.documentId, edition.version],
    )
    if (packaged.rows[0]) {
      await store.content(row)
      return packaged.rows[0].definition
    }
  }
  const { publicKey } = await store.document(client, owner, edition.documentId)
  const { title, format, body, digest } = await store.content(row)
  return {
    kind: 'material' as const,
    source: 'community-materials',
    key: 'material-' + publicKey,
    version: edition.version + '.0.0',
    title,
    description: title,
    dependencies: [],
    definition: { format, body, digest },
  }
}
