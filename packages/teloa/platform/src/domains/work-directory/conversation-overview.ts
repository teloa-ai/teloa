import type { Context } from 'cordis'
import { z } from 'zod'
import type {
  ConversationOverviewReport,
  ConversationOverviewTask,
  ConversationTaskInspection,
  TaskDirectoryRow,
  WorkDirectoryPage,
} from '@teloa/protocol'
import { requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'
import { exposedDirectoryItem, tasks } from './queries.ts'

const pageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(40),
  cursor: z.uuid().optional(),
})

// A work conversation, a confirmed source message, and an execution are durable links to the task.
const visibleTasks = `WITH links AS (
  SELECT t.id FROM work_tasks t WHERE t.conversation_id=$1
  UNION SELECT s.task_id FROM conversation_task_sources s JOIN conversation_messages m ON m.id=s.message_id WHERE m.conversation_id=$1 AND s.workspace_id=$2
  UNION SELECT e.task_id FROM executions e WHERE e.conversation_id=$1 AND e.task_id IS NOT NULL
), visible_tasks AS (
  SELECT t.id,t.title,t.state,t.created_at,t.team_id,d.name AS team_name,a.plan_id,a.reviewer
  FROM links l JOIN work_tasks t ON t.id=l.id
  JOIN conversations c ON c.id=t.conversation_id AND c.workspace_id=$2 AND c.owner_id=$3
  JOIN visible_teams d ON d.id=t.team_id AND d.workspace_id=$2
  LEFT JOIN work_assignments a ON a.task_id=t.id
)`
const taskItems = `SELECT t.id,t.created_at,jsonb_build_object(
  'id',t.id,'teamId',t.team_id,'teamName',t.team_name,'title',t.title,'state',t.state,'planId',t.plan_id) AS item FROM visible_tasks t`
const reportItems = `SELECT r.id,r.created_at,jsonb_build_object('id',r.id,'taskId',t.id,'teamId',t.team_id,
  'title',r.title,'version',r.version,'status',r.status,'createdAt',r.created_at,'direct',COALESCE(t.reviewer->>'kind'='direct',false)) AS item
  FROM visible_tasks t JOIN work_report_versions r ON r.task_id=t.id`
const closed = "t.state IN ('completed','cancelled')"
const newer =
  'EXISTS (SELECT 1 FROM work_report_versions later WHERE later.task_id=r.task_id AND later.version>r.version)'
const sections = {
  active: taskItems + ' WHERE NOT (' + closed + ')',
  ended: taskItems + ' WHERE ' + closed,
  reports: reportItems + ' WHERE NOT ' + newer,
  history: reportItems + ' WHERE ' + newer,
}

export function mountConversationOverview(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/overview/tasks/:task',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const conversationId = params.id!
      return ctx.database.transaction(async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        await requireConversation(client, owner, conversationId)
        const { rows } = await client.query<{
          item: TaskDirectoryRow
          edition: ConversationTaskInspection['edition']
        }>(
          visibleTasks +
            ' SELECT ' +
            exposedDirectoryItem('item') +
            ", (SELECT jsonb_build_object('id',r.id,'version',r.version) FROM work_report_versions r WHERE r.task_id=t.id ORDER BY r.version DESC LIMIT 1) AS edition" +
            ' FROM (' +
            tasks +
            ') item JOIN visible_tasks t ON t.id=item.id' +
            ' WHERE item.id::text=$4 AND item.workspace=$2 AND item.owner=$3',
          [conversationId, owner.workspace.id, owner.userId, params.task],
        )
        if (!rows[0]) throw new HttpError(404, 'work_item_not_found')
        return {
          conversationId,
          task: rows[0].item,
          edition: rows[0].edition,
        } satisfies ConversationTaskInspection
      })
    },
  )
  for (const [section, selection] of Object.entries(sections)) {
    ctx.http.route(
      ctx,
      'GET',
      '/conversations/:id/overview/' + section,
      async ({
        request,
        params,
        url,
      }): Promise<WorkDirectoryPage<ConversationOverviewTask | ConversationOverviewReport>> => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        const query = pageQuery.safeParse(Object.fromEntries(url.searchParams))
        if (!query.success) throw new HttpError(400, 'invalid_overview_page')
        const id = params.id!,
          { limit, cursor } = query.data
        await requireConversation(ctx.database.pool, owner, id)
        const { rows } = await ctx.database.pool.query<{
          known: boolean
          total: number
          page: (ConversationOverviewTask | ConversationOverviewReport)[]
        }>(
          visibleTasks +
            `, matches AS MATERIALIZED (` +
            selection +
            `),
          boundary AS (SELECT created_at,id FROM matches WHERE id=$4::uuid),
          page AS (SELECT id,created_at,item FROM matches WHERE $4::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM boundary)
            ORDER BY created_at DESC,id DESC LIMIT $5)
          SELECT $4::uuid IS NULL OR EXISTS(SELECT 1 FROM boundary) AS known,(SELECT count(*)::int FROM matches) AS total,
            COALESCE((SELECT jsonb_agg(item ORDER BY created_at DESC,id DESC) FROM page),'[]'::jsonb) AS page`,
          [id, owner.workspace.id, owner.userId, cursor ?? null, limit + 1],
        )
        const result = rows[0]!
        if (!result.known) throw new HttpError(409, 'overview_page_changed')
        const items = result.page.slice(0, limit)
        return {
          items,
          total: result.total,
          next: result.page.length > limit ? items.at(-1)!.id : null,
        }
      },
    )
  }
}
