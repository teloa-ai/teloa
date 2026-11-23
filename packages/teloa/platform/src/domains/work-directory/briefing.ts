import type { PoolClient } from 'pg'
import type { TeamScope } from '../teams/index.ts'
import { tasks } from './queries.ts'

/** The recipient is the logged-in owner. A single count and a bounded sample cover all explicitly selected teams. */
export async function readBriefingFacts(
  c: PoolClient,
  owner: TeamScope,
  teams: string[],
  at: Date,
  ownTask: string,
) {
  const params = [owner.workspace.id, owner.userId, teams, at, ownTask]
  const rows = (
    await c.query(
      `WITH visible AS (${tasks})
    SELECT id,title,state,"teamId",attention,"attentionId" FROM visible WHERE workspace=$1 AND owner=$2 AND "teamId"=ANY($3) AND id<>$5 AND "createdAt"<=$4
       AND (attention IS NOT NULL OR "updatedAt">=$4::timestamptz-interval '1 day') ORDER BY rank,"updatedAt" DESC,id LIMIT 32`,
      params,
    )
  ).rows
  const decisions = (
    await c.query<{ reviewer: string; count: number; samples: string[] }>(
      `WITH actual AS(SELECT DISTINCT ON (r.id) r.id,a.team_id,r.title,d.actor->>'kind' AS reviewer,d.created_at FROM work_report_decisions d
    JOIN work_report_versions r ON r.id=d.report_id AND r.status='accepted' JOIN work_assignments a ON a.task_id=r.task_id JOIN visible_teams t ON t.id=a.team_id
    JOIN workspaces w ON w.id=t.workspace_id WHERE w.id=$1 AND w.owner_id=$2 AND a.team_id=ANY($3) AND a.task_id<>$5 AND d.decision='accept'
    AND d.created_at BETWEEN $4::timestamptz-interval '1 day' AND $4 ORDER BY r.id,d.created_at DESC)
    SELECT reviewer,count(*)::int AS count,(array_agg(id ORDER BY created_at DESC,id))[1:3] AS samples FROM actual GROUP BY reviewer ORDER BY reviewer`,
      params,
    )
  ).rows
  return { tasks: rows, acceptedReports: decisions }
}
