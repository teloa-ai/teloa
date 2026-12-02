import type { Context } from 'cordis'
import type { DialoguePlanCard, DialoguePlanPage } from '@teloa/protocol'
import { z } from 'zod'
import { messageSequence, requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'

const paging = z.strictObject({
  after: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(64),
})

export function mountConversationPlans(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/plan-cards',
    async ({ request, params, url }): Promise<DialoguePlanPage> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = paging.safeParse(Object.fromEntries(url.searchParams))
      if (!input.success) throw new HttpError(400, 'invalid_conversation_plan_query')
      const { after, limit } = input.data
      const cursor = after === undefined ? null : messageSequence(after)
      const id = params.id!
      await requireConversation(ctx.database.pool, owner, id)
      const { rows } = await ctx.database.pool.query<{
        known: boolean
        page: { position: string; card: DialoguePlanCard }[]
      }>(
        `WITH links AS MATERIALIZED (
        SELECT s.position,s.message_id,s.plan_id,r.team_id AS team,w.background_paused FROM conversations c JOIN workspaces w ON w.id=c.workspace_id
        JOIN conversation_messages m ON m.conversation_id=c.id JOIN conversation_plan_sources s ON s.message_id=m.id
        JOIN team_resources r ON r.id=s.plan_id AND r.kind='plan' JOIN visible_teams t ON t.id=r.team_id AND t.workspace_id=c.workspace_id
        WHERE c.id=$1 AND c.workspace_id=$2 AND c.owner_id=$3
      ), picked AS (
        SELECT * FROM links WHERE $4::bigint IS NULL OR position>$4 ORDER BY position LIMIT $5
      ), cards AS (
        SELECT p.position,jsonb_build_object('messageId',p.message_id,'id',r.id,'teamId',t.id,'teamName',t.name,'teamArchived',t.archived_at IS NOT NULL,'backgroundPaused',p.background_paused,
          'archivedAt',r.plan_archived_at,
          'timezone',sc.timezone,'title',v.definition->>'title','trigger',v.definition->'definition'->>'trigger','schedule',COALESCE(sc.expression,v.definition->'definition'->>'schedule'),
          'latestAction',latest.receipt,
          'state',CASE WHEN r.enabled THEN 'active' ELSE 'paused' END,'employeeName',assignee.name) AS card
        FROM picked p JOIN team_resources r ON r.id=p.plan_id JOIN team_versions v ON v.id=r.version_id JOIN visible_teams t ON t.id=p.team
        LEFT JOIN work_plan_schedules sc ON sc.plan_id=r.id
        LEFT JOIN team_plan_assignees assignee ON assignee.plan_id=r.id AND assignee.team_id=t.id
        LEFT JOIN LATERAL(SELECT receipt FROM conversation_plan_actions a WHERE a.message_id=p.message_id AND a.plan_id=r.id ORDER BY a.position DESC LIMIT 1) latest ON true
      ) SELECT ($4::bigint IS NULL OR EXISTS(SELECT 1 FROM links WHERE position=$4)) AS known,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('position',position::text,'card',card) ORDER BY position) FROM cards),'[]'::jsonb) AS page`,
        [id, owner.workspace.id, owner.userId, cursor, limit + 1],
      )
      const result = rows[0]!
      if (!result.known) throw new HttpError(409, 'conversation_plan_page_changed')
      const shown = result.page.slice(0, limit)
      return {
        conversationId: id,
        items: shown.map((row) => row.card),
        next: result.page.length > limit ? shown.at(-1)!.position : null,
      }
    },
  )
}
