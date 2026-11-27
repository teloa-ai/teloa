import type { Context } from 'cordis'
import { z } from 'zod'
import type { ProjectRosterMember, WorkDirectoryPage } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { memberColumns, projectRecord } from './store.ts'

const cursorParts = z.tuple([z.uuid(), z.int().nonnegative(), z.uuid()])
const querySchema = z.strictObject({
  revision: z.coerce.number().int().nonnegative(),
  cursor: z.string().min(1).max(180).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
})

function after(cursor: string, project: string, revision: number) {
  try {
    const [original, at, employee] = cursorParts.parse(
      JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
    )
    if (original === project && at === revision) return employee
  } catch {
    // A cursor from another view cannot be used as a starting row.
  }
  throw new HttpError(400, 'invalid_project_roster_cursor')
}

export function mountProjectRoster(ctx: Context) {
  ctx.http.route(ctx, 'GET', '/api/projects/:project/roster', async ({ request, url, params }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams))
    if (!parsed.success) throw new HttpError(400, 'invalid_project_roster_query')
    const { revision, cursor, limit } = parsed.data
    return ctx.database.transaction(async (c): Promise<WorkDirectoryPage<ProjectRosterMember>> => {
      const project = await projectRecord(c, owner, params.project!)
      if (project.revision !== revision) throw new HttpError(409, 'project_changed')
      const last = cursor ? after(cursor, project.id, revision) : null
      // Removed rows are visible only to the owner here. Execution and material grants still require a current membership.
      const result = await c.query<{ total: number; items: ProjectRosterMember[] }>(
        `WITH roster AS (
          SELECT employee_id,true AS joined FROM project_members WHERE project_id=$1
          UNION ALL
          SELECT r.employee_id,false FROM project_removed_members r WHERE r.project_id=$1
            AND NOT EXISTS (SELECT 1 FROM project_members m WHERE m.project_id=r.project_id AND m.employee_id=r.employee_id)
        ), members AS (SELECT ` +
          memberColumns +
          `,CASE WHEN r.joined THEN 'current' ELSE 'removed' END AS membership,
          (NOT r.joined AND e.retirement_request IS NULL AND e.status<>'retired' AND NOT t.is_example AND $5) AS "canRejoin"
          FROM roster r JOIN team_employees e ON e.id=r.employee_id JOIN visible_teams t ON t.id=e.team_id
          WHERE t.workspace_id=$2), page AS (
          SELECT * FROM members WHERE $3::uuid IS NULL OR id>$3 ORDER BY id LIMIT $4
        ) SELECT (SELECT count(*)::int FROM members) AS total,
          coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY id) FROM page),'[]'::jsonb) AS items`,
        [project.id, owner.workspace.id, last, limit + 1, project.state !== 'archived'],
      )
      const { items, total } = result.rows[0]!
      const visible = items
        .slice(0, limit)
        .map((member) =>
          member.membership === 'removed' ? { ...member, canReceiveWork: false } : member,
        )
      const next =
        items.length > limit
          ? Buffer.from(JSON.stringify([project.id, revision, visible.at(-1)!.id])).toString(
              'base64url',
            )
          : null
      return { items: visible, total, next }
    })
  })
}
