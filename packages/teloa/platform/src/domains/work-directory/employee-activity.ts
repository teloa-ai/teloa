import type { Context } from 'cordis'
import { z } from 'zod'
import {
  employeeActivityQuery,
  type EmployeeActivityItem,
  type EmployeeActivitySection,
  type WorkDirectoryPage,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

// Only people who were assigned the task or actually worked on it contribute to the collaboration history.
const participation = `SELECT a.task_id,a.employee_id FROM work_assignments a
  UNION SELECT u.task_id,u.employee_id FROM work_turns u WHERE u.issued_at IS NOT NULL
  UNION SELECT r.task_id,(r.author->>'id')::uuid FROM work_report_versions r WHERE r.author->>'kind'='employee'
  UNION SELECT r.task_id,(d.actor->>'id')::uuid FROM work_report_decisions d JOIN work_report_versions r ON r.id=d.report_id WHERE d.actor->>'kind'='employee'`
const history = `WITH actors AS NOT MATERIALIZED (${participation}), mine AS (
  SELECT a.task_id FROM actors a JOIN staff ON staff.id=a.employee_id
)`
function taskRows(running: boolean) {
  return (
    history +
    ` SELECT t.id,t.title,(-(extract(epoch FROM t.updated_at)*1000000))::bigint AS rank,
    jsonb_build_object('kind','task','id',t.id,'title',t.title,'state',t.state,'ownerHandles',a.owner_handles,'updatedAt',t.updated_at) AS item
    FROM mine JOIN work_tasks t ON t.id=mine.task_id JOIN work_assignments a ON a.task_id=t.id
    JOIN visible_teams team ON team.id=t.team_id AND team.workspace_id=$1
    WHERE ${
      running
        ? `t.state='running' AND NOT a.owner_handles AND (a.employee_id=$4 OR EXISTS (
      SELECT 1 FROM work_turns u WHERE u.task_id=t.id AND u.employee_id=$4 AND u.issued_at IS NOT NULL AND u.finished_at IS NULL AND u.status='running'))`
        : 'true'
    }`
  )
}
function groupRows(invitable: boolean) {
  return `SELECT g.id,g.name AS title,0::bigint AS rank,jsonb_build_object('kind','group','id',g.id,'title',g.name,
    'coordinator',g.coordinator_id IS NOT DISTINCT FROM staff.id,'revision',g.revision) AS item
    FROM staff JOIN discussion_groups g ON g.workspace_id=$1 AND g.owner_id=$2
    WHERE ${invitable ? "NOT staff.is_example AND staff.archived_at IS NULL AND staff.status<>'retired' AND NOT" : ''} EXISTS
      (SELECT 1 FROM discussion_members m WHERE m.group_id=g.id AND m.employee_id=staff.id AND m.active)`
}
const sections: Record<EmployeeActivitySection, string> = {
  tasks: taskRows(false),
  running: taskRows(true),
  groups: groupRows(false),
  invitations: groupRows(true),
  reports: `SELECT r.id,r.title,(-(extract(epoch FROM r.created_at)*1000000))::bigint AS rank,
    jsonb_build_object('kind','report','id',r.id,'title',r.title,'taskId',r.task_id,'version',r.version,'status',r.status,'createdAt',r.created_at) AS item
    FROM staff JOIN work_report_versions r ON r.author->>'kind'='employee' AND r.author->>'id'=staff.id::text
    JOIN work_tasks t ON t.id=r.task_id JOIN visible_teams team ON team.id=t.team_id AND team.workspace_id=$1`,
  coworkers:
    history +
    `, shared AS (
    SELECT a.employee_id,count(*)::int AS n FROM mine JOIN actors a ON a.task_id=mine.task_id
    JOIN work_tasks t ON t.id=mine.task_id JOIN visible_teams context ON context.id=t.team_id AND context.workspace_id=$1
    WHERE a.employee_id<>$4 GROUP BY a.employee_id
  ) SELECT e.id,e.name AS title,-shared.n::bigint AS rank,
    jsonb_build_object('kind','employee','id',e.id,'title',e.name,'teamId',d.id,'teamName',d.name,'sharedTasks',shared.n) AS item
    FROM shared JOIN current_employee_profiles e ON e.id=shared.employee_id JOIN visible_teams d ON d.id=e.team_id AND d.workspace_id=$1`,
}
const cursor = z.tuple([
  z.hash('sha256'),
  z.string().regex(/^(?:0|-[0-9]{1,18})$/),
  z.string().max(480),
  z.uuid(),
])
function decode(input: string, scope: string) {
  try {
    const value = cursor.parse(JSON.parse(Buffer.from(input, 'base64url').toString('utf8')))
    if (value[0] === scope) return value
  } catch {
    /* An invalid cursor never selects a different employee or section. */
  }
  throw new HttpError(400, 'invalid_employee_activity_cursor')
}

export function mountEmployeeActivity(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/api/teams/:team/employees/:employee/profile/activity',
    async ({ request, url, params }): Promise<WorkDirectoryPage<EmployeeActivityItem>> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const query = employeeActivityQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!query.success) throw new HttpError(400, 'invalid_employee_activity_query')
      const { section, limit, q } = query.data
      const scope = sha256(
        canonicalJson([owner.workspace.id, owner.userId, params.team, params.employee, section, q]),
      )
      const after = query.data.cursor ? decode(query.data.cursor, scope) : null
      if (!z.uuid().safeParse(params.team).success || !z.uuid().safeParse(params.employee).success)
        throw new HttpError(404, 'employee_not_found')
      type Row = { id: string; title: string; rank: string; item: EmployeeActivityItem }
      const { rows } = await ctx.database.pool.query<{
        known: boolean
        total: number
        page: Row[]
      }>(
        `WITH staff AS MATERIALIZED (SELECT e.id,e.status,d.is_example,d.archived_at FROM team_employees e
        JOIN visible_teams d ON d.id=e.team_id JOIN workspaces w ON w.id=d.workspace_id
        WHERE w.id=$1 AND w.owner_id=$2 AND d.id=$3 AND e.id=$4), entries AS (${sections[section]}),
       matches AS MATERIALIZED (SELECT * FROM entries WHERE strpos(lower(title),lower($9))>0),
       page AS (SELECT id,title,rank,item FROM matches WHERE $5::bigint IS NULL OR (rank,lower(title) COLLATE "C",id)>($5,lower($6) COLLATE "C",$7::uuid)
        ORDER BY rank,lower(title) COLLATE "C",id LIMIT $8)
       SELECT EXISTS(SELECT 1 FROM staff) AS known,(SELECT count(*)::int FROM matches) AS total,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'title',title,'rank',rank::text,'item',item) ORDER BY rank,lower(title) COLLATE "C",id) FROM page),'[]'::jsonb) AS page`,
        [
          owner.workspace.id,
          owner.userId,
          params.team,
          params.employee,
          after?.[1] ?? null,
          after?.[2] ?? null,
          after?.[3] ?? null,
          limit + 1,
          q,
        ],
      )
      const result = rows[0]!
      if (!result.known) throw new HttpError(404, 'employee_not_found')
      const page = result.page.slice(0, limit),
        last = page.at(-1)
      return {
        items: page.map((row) => row.item),
        total: result.total,
        next:
          result.page.length > limit && last
            ? Buffer.from(JSON.stringify([scope, last.rank, last.title, last.id])).toString(
                'base64url',
              )
            : null,
      }
    },
  )
}
