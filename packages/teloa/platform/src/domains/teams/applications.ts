import type { Pool } from 'pg'
import { z } from 'zod'
import type { TeamApplicationEntry } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from './index.ts'

/** Adoption records describe what a team owns, including applications awaiting configuration. */
export async function listAdoptedApplications(
  pool: Pool,
  owner: TeamScope,
  params: URLSearchParams,
) {
  const after = params.get('after'),
    query = (params.get('q') ?? '').trim()
  if ((after !== null && !z.uuid().safeParse(after).success) || query.length > 240)
    throw new HttpError(400, 'invalid_application_directory_filter')
  const { rows } = await pool.query<TeamApplicationEntry>(
    `SELECT r.id,t.id AS "teamId",t.name AS "teamName",v.definition->>'title' AS title,v.version,
       v.definition->'definition'->>'transport' AS transport,v.definition->'definition'->>'mcpTransport' AS "mcpTransport"
     FROM team_resources r JOIN visible_teams t ON t.id=r.team_id
     JOIN workspaces w ON w.id=t.workspace_id JOIN team_versions v ON v.id=r.version_id
     WHERE t.workspace_id=$1 AND w.owner_id=$2 AND NOT t.is_example AND r.kind='application'
       AND ($3::uuid IS NULL OR r.id>$3)
       AND strpos(lower(concat_ws(' ',t.name,v.definition->>'title',v.resource_key,v.source,v.version)),lower($4))>0
     ORDER BY r.id LIMIT 51`,
    [owner.workspace.id, owner.userId, after, query],
  )
  return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.id : null }
}
