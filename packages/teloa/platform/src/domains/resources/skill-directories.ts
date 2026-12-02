import type { PoolClient } from 'pg'
import type { ResourceRef } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

/** A locally saved edition becomes available to one team only through its owner's confirmed preparation. */
export async function bindSkillDirectory(
  client: PoolClient,
  workspace: string,
  team: string,
  id: string,
  digest: string,
  resource: Pick<ResourceRef, 'source' | 'key' | 'version'>,
) {
  const result = await client.query<{ bound: boolean | null }>(
    `WITH candidate AS (
      SELECT r.id AS resource_id,e.id AS edition_id FROM local_skill_editions e JOIN teams t ON t.id=$2 AND t.workspace_id=e.workspace_id
      JOIN team_resources r ON r.team_id=t.id AND r.kind='skill' AND r.skill_detached_at IS NULL AND r.source=$5 AND r.resource_key=$6
      JOIN team_versions v ON v.id=r.version_id AND v.version=$7 AND v.definition#>>'{definition,directory,digest}'=e.digest
      WHERE e.workspace_id=$1 AND e.id=$3 AND e.digest=$4 AND e.saved_at IS NOT NULL
    ), inserted AS (
      INSERT INTO team_skill_directories(resource_id,edition_id)
      SELECT resource_id,edition_id FROM candidate ON CONFLICT(resource_id) DO NOTHING RETURNING resource_id
    )
    SELECT CASE WHEN EXISTS(SELECT 1 FROM inserted) THEN true
                WHEN EXISTS(SELECT 1 FROM candidate JOIN team_skill_directories USING(resource_id,edition_id)) THEN false
           END AS bound`,
    [workspace, team, id, digest, resource.source, resource.key, resource.version],
  )
  const bound = result.rows[0]?.bound
  if (bound == null) throw new HttpError(409, 'skill_directory_changed')
  return bound
}
