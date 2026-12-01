import type { Context } from 'cordis'
import { z } from 'zod'
import type { ProjectTaskReport, WorkDirectoryPage } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

const paging = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
})

/** Read projection for a project, workspace and owner in that order. Each task contributes its latest submitted edition. */
export const ownedProjectReports = `SELECT r.id,r.title,r.status,r.version,p.id AS "projectId",t.id AS "taskId",d.id AS "teamId",d.name AS "teamName",r.created_at
  FROM projects p JOIN work_briefs b ON b.project_id=p.id
  JOIN work_assignments a ON a.brief_id=b.id AND a.team_id=b.team_id
  JOIN work_tasks t ON t.id=a.task_id AND t.team_id=a.team_id
  JOIN visible_teams d ON d.id=t.team_id AND d.workspace_id=p.workspace_id
  JOIN conversations c ON c.id=t.conversation_id AND c.workspace_id=p.workspace_id AND c.owner_id=p.owner_id
  JOIN LATERAL (SELECT id,title,status,version,created_at FROM work_report_versions
    WHERE task_id=t.id ORDER BY version DESC LIMIT 1) r ON true
  WHERE p.id=$1::uuid AND p.workspace_id=$2 AND p.owner_id=$3`

export function mountProjectReports(ctx: Context) {
  ctx.http.route(ctx, 'GET', '/api/projects/:project/reports', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    if (!z.uuid().safeParse(params.project).success) throw new HttpError(404, 'project_not_found')
    const query = paging.safeParse(Object.fromEntries(url.searchParams))
    if (!query.success) throw new HttpError(400, 'invalid_project_report_query')
    const { cursor, limit } = query.data
    const result = await ctx.database.pool.query<{
      known: boolean
      valid: boolean
      total: number
      items: ProjectTaskReport[]
    }>(
      `WITH project AS (
        SELECT id FROM projects WHERE id=$1 AND workspace_id=$2 AND owner_id=$3
      ), reports AS (${ownedProjectReports}), anchor AS (SELECT created_at,id FROM reports WHERE id=$4), page AS (
        SELECT * FROM reports WHERE $4::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM anchor)
        ORDER BY created_at DESC,id DESC LIMIT $5
      )
      SELECT EXISTS(SELECT 1 FROM project) AS known,($4::uuid IS NULL OR EXISTS(SELECT 1 FROM anchor)) AS valid,
        (SELECT count(*)::int FROM reports) AS total,
        COALESCE((SELECT jsonb_agg(to_jsonb(page)-'created_at' ORDER BY created_at DESC,id DESC) FROM page),'[]'::jsonb) AS items`,
      [params.project, owner.workspace.id, owner.userId, cursor ?? null, limit + 1],
    )
    const row = result.rows[0]!
    if (!row.known) throw new HttpError(404, 'project_not_found')
    if (!row.valid) throw new HttpError(409, 'project_report_cursor_changed')
    const items = row.items.slice(0, limit)
    return {
      items,
      total: row.total,
      next: row.items.length > limit ? items.at(-1)!.id : null,
    } satisfies WorkDirectoryPage<ProjectTaskReport>
  })
}
