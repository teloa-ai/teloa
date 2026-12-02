import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  workFailureReasons,
  workDirectoryQuery,
  directoryCursor,
  type WorkDirectoryQuery,
  type TaskDirectoryRow,
  type TaskExecutionPage,
  type TaskExecutionRow,
  type PlanDirectoryRow,
  type ProjectTaskProgress,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { waitingWorkQuotas } from '../work-quotas/index.ts'
import { exposedDirectoryItem, plans, tasks } from './queries.ts'
import { mountTeamDirectory } from './team-directory.ts'
import { mountEmployeeActivity } from './employee-activity.ts'
import { mountConversationPlans } from './conversation-plans.ts'
import { mountConversationOverview } from './conversation-overview.ts'
import { taskRunConfigurationPlugin } from './run-configuration.ts'
import { readWorkHome } from './home.ts'

type Kind = 'tasks' | 'plans'
type Row = {
  id: string
  item: TaskDirectoryRow | PlanDirectoryRow
  rank: number
  total: number
  updatedAt: Date
}
type EmptyPage = { id: null; item: null; rank: null; total: number; updatedAt: null }
function decode(cursor: string | undefined, key: string) {
  if (!cursor) return null
  try {
    const parsed = directoryCursor.parse(
      JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
    )
    if (parsed.key === key) return parsed
  } catch {
    /* Invalid cursors cannot select other scopes. */
  }
  throw new HttpError(400, 'invalid_work_directory_cursor')
}
const relation = (kind: Kind) => '(' + (kind === 'tasks' ? tasks : plans) + ') AS item'
export async function readWorkDirectoryItem(
  client: Pick<PoolClient, 'query'>,
  owner: TeamScope,
  kind: Kind,
  id: string,
) {
  const result = await client.query<Row>(
    'SELECT ' +
      exposedDirectoryItem('item') +
      ' FROM ' +
      relation(kind) +
      ' WHERE workspace=$1 AND owner=$2 AND id::text=$3',
    [owner.workspace.id, owner.userId, id],
  )
  if (!result.rows[0]) throw new HttpError(404, 'work_item_not_found')
  return result.rows[0].item
}

async function list(client: PoolClient, owner: TeamScope, kind: Kind, input: WorkDirectoryQuery) {
  const { cursor, limit, ...filters } = input
  const key = sha256(canonicalJson({ workspace: owner.workspace.id, kind, filters })),
    after = decode(cursor, key)
  if (
    input.state &&
    ((kind === 'plans' && !['active', 'paused'].includes(input.state)) ||
      (kind === 'tasks' && input.state === 'active'))
  )
    throw new HttpError(400, 'invalid_directory_state')
  if (input.record && (kind !== 'tasks' || !input.team))
    throw new HttpError(400, 'invalid_work_directory_query')
  if (kind === 'plans' && (input.project || input.group || input.attention))
    throw new HttpError(400, 'invalid_work_directory_query')
  if (kind === 'tasks' && input.archived) throw new HttpError(400, 'invalid_work_directory_query')
  const archiveFilter =
    kind === 'plans' ? 'AND ("archivedAt" IS NOT NULL)=$15::boolean' : 'AND NOT $15::boolean'
  if (input.assignment && (kind !== 'tasks' || !input.team || !input.employee))
    throw new HttpError(400, 'invalid_work_directory_query')
  const assignedWork = input.assignment
    ? `AND NOT "ownerHandles" AND state NOT IN ('completed','cancelled')`
    : ''
  const needsAttention = input.attention ? 'AND attention IS NOT NULL' : ''
  const taskFilters =
    kind === 'tasks'
      ? '($12::uuid IS NULL OR "projectId"=$12) AND ($13::uuid IS NULL OR "recordId"=$13) AND ($14::uuid IS NULL OR "sourceGroupId"=$14)'
      : '$12::uuid IS NULL AND $13::uuid IS NULL AND $14::uuid IS NULL'
  const result = await client.query<Row | EmptyPage>(
    `WITH visible AS (SELECT item.* FROM ` +
      relation(kind) +
      `
     WHERE workspace=$1 AND owner=$2 AND ${taskFilters} ${assignedWork} ${needsAttention} ${archiveFilter} AND ($3::uuid IS NULL OR "teamId"=$3) AND ($4::uuid IS NULL OR "employeeId"=$4)
     AND ($5::text IS NULL OR state=$5) AND ($6::uuid IS NULL OR "planId"=$6)
     AND ($7::text='' OR position(lower($7) IN lower(concat_ws(' ',title,"teamName","employeeName",id::text,` +
      (kind === 'tasks' ? 'goal' : 'description') +
      `)))>0)), page AS (
       SELECT * FROM visible WHERE $8::int IS NULL OR rank>$8 OR (rank=$8 AND ("updatedAt"<$9 OR ("updatedAt"=$9 AND id>$10)))
       ORDER BY rank,"updatedAt" DESC,id LIMIT $11)
     SELECT ` +
      exposedDirectoryItem('page') +
      `,page.id,page.rank,page."updatedAt",counts.total
       FROM (SELECT count(*)::int AS total FROM visible) counts LEFT JOIN page ON true
       ORDER BY page.rank,page."updatedAt" DESC,page.id`,
    [
      owner.workspace.id,
      owner.userId,
      input.team ?? null,
      input.employee ?? null,
      input.state ?? null,
      input.plan ?? null,
      input.query,
      after?.rank ?? null,
      after?.updated ?? null,
      after?.id ?? null,
      limit + 1,
      input.project ?? null,
      input.record ?? null,
      input.group ?? null,
      input.archived === 'yes',
    ],
  )
  const rows = result.rows.filter((row): row is Row => row.id !== null)
  const page = rows.slice(0, limit),
    last = page.at(-1)
  return {
    ...(input.group && { sourceGroupId: input.group }),
    items: page.map((row) => row.item),
    total: result.rows[0]!.total,
    next:
      rows.length > limit && last
        ? Buffer.from(
            JSON.stringify({
              key,
              rank: last.rank,
              updated: last.updatedAt.toISOString(),
              id: last.id,
            }),
          ).toString('base64url')
        : null,
  }
}
export const workDirectoryPlugin = {
  inject: ['database', 'identity', 'http'],
  apply(ctx: Context) {
    mountTeamDirectory(ctx)
    mountConversationOverview(ctx)
    mountConversationPlans(ctx)
    mountEmployeeActivity(ctx)
    ctx.plugin(taskRunConfigurationPlugin)
    ctx.http.route(
      ctx,
      'GET',
      '/api/work/tasks/:id/executions/:execution/team',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        const row = (
          await ctx.database.pool.query(
            `SELECT e.id AS "executionId", e.team_snapshot AS view FROM executions e
         JOIN work_tasks t ON t.id=e.task_id JOIN visible_teams d ON d.id=t.team_id
         JOIN conversations c ON c.id=t.conversation_id AND c.id=e.conversation_id
         WHERE t.id::text=$1 AND e.id::text=$2 AND d.workspace_id=$3 AND c.workspace_id=$3 AND c.owner_id=$4`,
            [params.id, params.execution, owner.workspace.id, owner.userId],
          )
        ).rows[0]
        if (!row) throw new HttpError(404, 'execution_not_found')
        return row
      },
    )
    ctx.http.route(ctx, 'GET', '/api/work/home', async ({ request }) =>
      readWorkHome(ctx.database, await ctx.identity.require(request)),
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/work/tasks/:id/executions',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request),
          id = params.id!,
          before = url.searchParams.get('before'),
          execution = url.searchParams.get('execution')
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        if (execution !== null && before !== null)
          throw new HttpError(400, 'invalid_work_directory_query')
        const visible = await ctx.database.pool.query(
          'SELECT 1 FROM work_tasks t JOIN visible_teams d ON d.id=t.team_id JOIN conversations c ON c.id=t.conversation_id WHERE t.id::text=$1 AND d.workspace_id=$2 AND c.workspace_id=$2 AND c.owner_id=$3',
          [id, owner.workspace.id, owner.userId],
        )
        if (!visible.rowCount) throw new HttpError(404, 'work_item_not_found')
        const result = await ctx.database.pool.query<
          Omit<TaskExecutionRow, 'createdAt' | 'quotaWait' | 'hasExecutionTeam'> & {
            createdAt: Date
            quotaWait: TaskExecutionRow['quotaWait'] | null
            hasExecutionTeam: boolean
          }
        >(
          `SELECT e.id,e.state,CASE WHEN e.state<>'failed' OR e.review_reason=ANY($3::text[]) THEN e.review_reason END AS reason,
       e.node_id AS "nodeId",u.purpose,m.created_at AS "createdAt",e.workflow_id AS "workflowId",e.workflow_run_id AS "workflowRunId",
       qwait.notice AS "quotaWait",e.team_snapshot IS NOT NULL AS "hasExecutionTeam", rv.version AS "reportVersion",rv.id AS "reportId",p.id AS "approvalId",
       CASE WHEN u.status='done' AND u.reason='waiting_for_evidence' THEN jsonb_build_object(
         'reason',u.answer->>'reason','gaps',(SELECT jsonb_agg(jsonb_build_object('id',g.id,'title',g.title) ORDER BY a.ordinal)
           FROM jsonb_array_elements_text(u.answer->'gaps') WITH ORDINALITY a(id,ordinal)
           JOIN work_report_gaps g ON g.id=a.id::uuid AND g.child_task=u.task_id)) END AS "waitingForEvidence"
       FROM executions e JOIN conversation_messages m ON m.id=e.input_id LEFT JOIN work_turns u ON u.execution_id=e.id
       LEFT JOIN (${waitingWorkQuotas}) qwait ON qwait.id=u.id AND qwait.task_id=e.task_id
       LEFT JOIN work_delivery_requests q ON q.task_id=e.task_id AND q.request_id=u.id
       LEFT JOIN work_report_versions rv ON rv.task_id=e.task_id AND (rv.id=u.report_id OR (u.purpose='submit' AND rv.id::text=q.receipt->>'reportId'))
       LEFT JOIN work_operations o ON o.execution_id=e.id LEFT JOIN work_approvals p ON p.operation_id=o.id
       WHERE e.task_id=$1 AND ($2::text IS NULL OR (m.sequence,e.id)<(SELECT cm.sequence,re.id FROM executions re JOIN conversation_messages cm ON cm.id=re.input_id WHERE re.task_id=$1 AND re.id::text=$2))
       AND ($4::text IS NULL OR e.id::text=$4)
       ORDER BY m.sequence DESC,e.id DESC LIMIT 51`,
          [id, before, workFailureReasons, execution],
        )
        if (execution !== null && !result.rows.length)
          throw new HttpError(404, 'execution_not_found')
        const items = result.rows
          .slice(0, 50)
          .map(({ createdAt, quotaWait, hasExecutionTeam, ...row }) => ({
            ...row,
            createdAt: createdAt.toISOString(),
            ...(quotaWait && { quotaWait }),
            ...(hasExecutionTeam && { hasExecutionTeam: true as const }),
          }))
        return {
          taskId: id,
          items,
          next: result.rows.length > 50 ? items.at(-1)!.id : null,
        } satisfies TaskExecutionPage
      },
    )
    for (const kind of ['tasks', 'plans'] as const) {
      const path = '/api/work/' + kind
      ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        const input = workDirectoryQuery.safeParse(Object.fromEntries(url.searchParams))
        if (!input.success) throw new HttpError(400, 'invalid_work_directory_query')
        return ctx.database.transaction((c) => list(c, owner, kind, input.data))
      })
      ctx.http.route(ctx, 'GET', path + '/:id', async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        return readWorkDirectoryItem(ctx.database.pool, owner, kind, params.id!)
      })
    }
  },
}
export { readBriefingFacts } from './briefing.ts'
export { workspaceSearchPlugin } from './search/index.ts'

/** Count the caller's visible tasks with the same attention projection as the task directory. */
export async function projectTaskProgress(
  client: PoolClient,
  owner: TeamScope,
  projects: string[],
) {
  const result = new Map<string, ProjectTaskProgress>()
  if (!projects.length) return result
  const { rows } = await client.query<ProjectTaskProgress & { projectId: string }>(
    `SELECT "projectId",count(*) FILTER (WHERE state='completed')::int AS completed,
       count(*) FILTER (WHERE state<>'cancelled')::int AS total,
       count(*) FILTER (WHERE attention IS NOT NULL)::int AS attention
       FROM (${tasks}) item
      WHERE workspace=$1 AND owner=$2 AND "projectId"=ANY($3::uuid[]) GROUP BY "projectId"`,
    [owner.workspace.id, owner.userId, projects],
  )
  for (const { projectId, completed, total, attention } of rows)
    result.set(projectId, { completed, total, attention })
  return result
}
