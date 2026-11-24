import type { Context } from 'cordis'
import type { TeamPurgePreview } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam } from './index.ts'

/** The scoped counts use the same database snapshot. No native or external filesystem is read. */
export function mountTeamPurgePreview(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/api/teams/:id/purge-impact',
    async ({ request, params, url }): Promise<TeamPurgePreview> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'team_owner_required')
      return ctx.database.transaction(async (c) => {
        const team = await requireFormalTeam(c, owner, params.id!)
        if (team.isGeneral) throw new HttpError(409, 'general_team_is_permanent')
        if (!team.archivedAt) throw new HttpError(409, 'archived_team_required')
        const { rows } = await c.query<
          Omit<TeamPurgePreview, 'checkedAt' | 'archivedAt'> & { checkedAt: Date; archivedAt: Date }
        >(
          `WITH target AS (
           SELECT t.* FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id
           WHERE t.id=$1 AND w.id=$2 AND w.owner_id=$3 AND t.lifecycle_revision=$4 AND t.archived_at IS NOT NULL
         )
         SELECT t.id AS "teamId",t.name AS title,t.archived_at AS "archivedAt",t.lifecycle_revision AS "lifecycleRevision",statement_timestamp() AS "checkedAt",
         jsonb_build_object(
           'preparations',(SELECT count(*) FROM team_preparations p WHERE p.team_id=t.id),
           'employees',(SELECT count(*) FROM team_employees e WHERE e.team_id=t.id),
           'plans',(SELECT count(*) FROM team_resources r WHERE r.team_id=t.id AND r.kind='plan'),
           'tasks',(SELECT count(*) FROM work_tasks a WHERE a.team_id=t.id),
           'records',(SELECT count(*) FROM business_record_index r WHERE r.team_id=t.id),
           'reportVersions',(SELECT count(*) FROM work_report_versions v JOIN work_tasks a ON a.id=v.task_id WHERE a.team_id=t.id),
           'employeeMemories',(SELECT count(*) FROM memory_entries m JOIN team_employees e ON e.id=m.subject_id WHERE m.workspace_id=t.workspace_id AND m.kind='employee' AND e.team_id=t.id)
         ) AS team,
         jsonb_build_object(
           'sharedResourceVersions',(SELECT count(DISTINCT r.version_id) FROM team_resources r WHERE r.team_id=t.id AND EXISTS(
             SELECT 1 FROM team_resources other JOIN visible_teams sibling ON sibling.id=other.team_id
             WHERE sibling.workspace_id=t.workspace_id AND other.team_id<>t.id AND other.version_id=r.version_id)),
           'publishedCopies',(SELECT count(*) FROM artifact_publications p WHERE p.workspace_id=t.workspace_id AND p.owner_id=$3
             AND p.source->>'kind' IN('record','report') AND p.source->>'teamId'=t.id::text AND p.team_id IS DISTINCT FROM t.id)
         ) AS independent,
         jsonb_build_object(
           'openTasks',(SELECT count(*) FROM work_tasks a WHERE a.team_id=t.id AND a.state NOT IN ('completed','cancelled')),
           'pendingApprovals',(SELECT count(*) FROM work_approvals p JOIN work_operations o ON o.id=p.operation_id JOIN executions x ON x.id=o.execution_id
             JOIN work_tasks a ON a.id=x.task_id WHERE a.team_id=t.id AND p.owner_id=$3 AND p.state='pending')
         ) AS pending
         FROM target t`,
          [team.id, owner.workspace.id, owner.userId, team.lifecycleRevision],
        )
        const row = rows[0]
        if (!row) throw new HttpError(409, 'team_lifecycle_changed')
        return {
          ...row,
          checkedAt: row.checkedAt.toISOString(),
          archivedAt: row.archivedAt.toISOString(),
        }
      })
    },
  )
}
