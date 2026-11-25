import type { PoolClient } from 'pg'
import type { FileRef } from '@teloa/protocol/node'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'

export type ExtensionRow = {
  id: string
  team_id: string
  team_name: string
  source: string
  resource_key: string
  version: string
  digest: string
  title: string
  description: string
  artifact: string
  artifact_version: string
  artifact_digest: string
  version_id: string
  file: FileRef | null
  environment_id: string | null
  node_id: string | null
  origin: 'file' | 'official'
  package_source: string
  package_key: string
  package_version: string
}
export const selectExtensions = `SELECT r.id,t.id AS team_id,t.name AS team_name,v.source,v.resource_key,v.version,v.digest,
  v.definition->>'title' AS title,v.definition->>'description' AS description,
  v.definition->'definition'->>'artifact' AS artifact,v.definition->'definition'->>'artifactVersion' AS artifact_version,
  v.definition->'definition'->>'digest' AS artifact_digest,p.origin,p.source AS package_source,p.package_key,p.version AS package_version,
  e.environment_id,n.node_id,v.id AS version_id,
  CASE WHEN a.verified_at IS NOT NULL THEN jsonb_build_object('id',a.id,'digest',a.digest,'bytes',a.bytes) END AS file
  FROM team_resources r JOIN visible_teams t ON t.id=r.team_id JOIN workspaces w ON w.id=t.workspace_id
  JOIN team_versions v ON v.id=r.version_id JOIN team_preparations p ON p.id=r.preparation_id
  LEFT JOIN team_resource_artifacts a ON a.resource_id=r.id AND a.version_id=v.id
  LEFT JOIN team_environments e ON e.team_id=t.id LEFT JOIN node_bindings n
    ON n.environment_id=e.environment_id AND n.team_id=t.id AND n.workspace_id=w.id AND n.owner_id=w.owner_id AND n.revoked_at IS NULL
  WHERE t.workspace_id=$1 AND w.owner_id=$2 AND NOT t.is_example AND r.kind='extension'`

export async function installedExtension(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  id: string,
  lock = false,
) {
  await requireFormalTeam(c, owner, team)
  const row = (
    await c.query<ExtensionRow>(
      selectExtensions +
        ' AND t.id::text=$3 AND r.id::text=$4' +
        (lock ? ' FOR NO KEY UPDATE OF r' : ''),
      [owner.workspace.id, owner.userId, team, id],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'team_extension_missing')
  return row
}
