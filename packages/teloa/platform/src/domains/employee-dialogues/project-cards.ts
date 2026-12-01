import type { Context } from 'cordis'
import {
  parseDialogueCardCursor,
  type DialogueMilestoneDeliveryCard,
  type DialogueProjectReceiptCard,
} from '@teloa/protocol'
import { messageRange, requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'

export function registerDialogueProjectCards(ctx: Context) {
  for (const path of ['project-receipts', 'milestone-deliveries'])
    ctx.http.route(ctx, 'GET', '/conversations/:id/' + path, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      const id = params.id!
      const { from, through } = messageRange(url)
      const cursor = url.searchParams.get('after')
      const after = cursor === null ? null : parseDialogueCardCursor(cursor)
      if (cursor !== null && !after) throw new HttpError(400, 'invalid_milestone_card_cursor')
      await requireConversation(ctx.database.pool, owner, id)
      const includeProjectKinds = path === 'project-receipts'
      const { rows } = await ctx.database.pool.query<{
        id: string
        messageId: string
        card: DialogueProjectReceiptCard | DialogueMilestoneDeliveryCard
      }>(
        `SELECT r.id,m.id AS "messageId",jsonb_build_object(
           'id',r.id,'conversationId',c.id,'messageId',m.id,'executionId',e.id,
           'projectId',p.id,'employeeId',a.employee_id) || r.details ||
           CASE WHEN $8 THEN jsonb_build_object('kind',r.kind) ELSE '{}'::jsonb END ||
           CASE WHEN $9 THEN jsonb_build_object('toolPosition',(
             SELECT min(tc.position) FROM conversation_tool_calls tc
             WHERE tc.execution_id=e.id AND tc.state='succeeded'
               AND tc.project_receipt=jsonb_build_object('kind',r.kind,'id',r.id)
             HAVING count(*)=1)) ELSE '{}'::jsonb END AS card
         FROM conversations c JOIN employee_dialogues a ON a.conversation_id=c.id
         JOIN projects p ON p.id=a.project_id AND p.owner_id=c.owner_id AND p.workspace_id=c.workspace_id
         JOIN conversation_messages m ON m.conversation_id=c.id AND m.role='assistant'
         JOIN executions e ON e.id=m.execution_id AND e.conversation_id=c.id AND e.reply_id=m.id
         JOIN LATERAL (
           SELECT id,'milestone' AS kind,jsonb_build_object('version',version,'title',title,'status',status) AS details
           FROM project_milestone_deliveries WHERE dialogue_execution_id=e.id AND project_id=p.id
             AND author->>'kind'='employee' AND author->>'id'=a.employee_id::text
           UNION ALL
           SELECT id,'adjustment',jsonb_build_object('reason',reason,'status',status)
           FROM project_adjustments WHERE $8 AND dialogue_execution_id=e.id AND project_id=p.id
             AND author_id=a.employee_id
           UNION ALL
           SELECT id,'retrospective',jsonb_build_object('version',version)
           FROM project_retrospectives WHERE $8 AND dialogue_execution_id=e.id AND project_id=p.id
             AND author->>'kind'='employee' AND author->>'id'=a.employee_id::text
         ) r ON true
         WHERE c.id=$1 AND c.workspace_id=$2 AND c.owner_id=$3 AND NOT c.is_side
           AND m.sequence BETWEEN $4 AND $5
           AND ($6::uuid IS NULL OR (r.id,m.id)>($6::uuid,$7::uuid))
         ORDER BY r.id,m.id LIMIT 65`,
        [
          id,
          owner.workspace.id,
          owner.userId,
          from,
          through,
          after?.[0] ?? null,
          after?.[1] ?? null,
          includeProjectKinds,
          includeProjectKinds && url.searchParams.get('toolPositions') === '1',
        ],
      )
      const items = rows.slice(0, 64)
      const last = items.at(-1)
      return {
        conversationId: id,
        items: items.map(({ card }) => card),
        next: rows.length > 64 && last ? last.id + '.' + last.messageId : null,
      }
    })
}
