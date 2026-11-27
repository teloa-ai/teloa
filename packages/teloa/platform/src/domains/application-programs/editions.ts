import type { PoolClient } from 'pg'
import type { ManagedApplicationProgram, TeamResource } from '@teloa/protocol'
import type { ProgramPermissionSubject } from '../resources/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'

export type Declaration = ProgramPermissionSubject & {
  program: ManagedApplicationProgram
  resource: Extract<TeamResource, { kind: 'application' }>
}

export async function installedProgram(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  resource: string,
  lock = false,
) {
  await requireFormalTeam(client, owner, team)
  const { rows } = await client.query<Declaration>(
    `SELECT v.id AS "versionId",v.digest,v.definition AS resource,v.definition#>'{definition,program}' AS program,
       r.team_id AS "teamId",r.id AS "resourceId",e.environment_id AS "environmentId",n.node_id AS "nodeId",
       CASE WHEN a.verified_at IS NOT NULL THEN jsonb_build_object('id',a.id,'bytes',a.bytes,'digest',a.digest) END AS file
     FROM team_resources r JOIN team_versions v ON v.id=r.version_id
     LEFT JOIN team_resource_artifacts a ON a.resource_id=r.id AND a.version_id=v.id
     LEFT JOIN team_environments e ON e.team_id=r.team_id
     LEFT JOIN node_bindings n ON n.environment_id=e.environment_id AND n.team_id=r.team_id AND n.workspace_id=$3 AND n.owner_id=$4 AND n.revoked_at IS NULL
     WHERE r.team_id=$1 AND r.id::text=$2 AND r.kind='application' AND v.definition#>'{definition,program}' IS NOT NULL` +
      (lock ? ' FOR NO KEY UPDATE OF r' : ''),
    [team, resource, owner.workspace.id, owner.userId],
  )
  const row = rows[0]
  if (!row) throw new HttpError(404, 'managed_application_missing')
  return row
}
