import type { Context } from 'cordis'
import {
  parseDialogueCardCursor,
  type DialogueMilestoneDeliveryCard,
  type DialogueMilestoneDeliveryPage,
} from '@teloa/protocol'
import { messageRange, requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'

export function registerDialogueMilestoneCards(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/milestone-deliveries',
    async ({ request, params, url }): Promise<DialogueMilestoneDeliveryPage> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      const id = params.id!
      const { from, through } = messageRange(url)
      const cursor = url.searchParams.get('after')
      const after = cursor === null ? null : parseDialogueCardCursor(cursor)
      if (cursor !== null && !after) throw new HttpError(400, 'invalid_milestone_card_cursor')
      await requireConversation(ctx.database.pool, owner, id)
      const { rows } = await ctx.database.pool.query<DialogueMilestoneDeliveryCard>(
        `SELECT d.id,c.id AS "conversationId",m.id AS "messageId",e.id AS "executionId",
                p.id AS "projectId",a.employee_id AS "employeeId",d.version,d.title,d.status
         FROM conversations c JOIN employee_dialogues a ON a.conversation_id=c.id
         JOIN projects p ON p.id=a.project_id AND p.owner_id=c.owner_id AND p.workspace_id=c.workspace_id
         JOIN conversation_messages m ON m.conversation_id=c.id AND m.role='assistant'
         JOIN executions e ON e.id=m.execution_id AND e.conversation_id=c.id AND e.reply_id=m.id
         JOIN project_milestone_deliveries d ON d.dialogue_execution_id=e.id AND d.project_id=p.id
             AND d.author->>'kind'='employee' AND d.author->>'id'=a.employee_id::text
         WHERE c.id=$1 AND c.workspace_id=$2 AND c.owner_id=$3 AND NOT c.is_side
           AND m.sequence BETWEEN $4 AND $5
           AND ($6::uuid IS NULL OR (d.id,m.id)>($6::uuid,$7::uuid))
         ORDER BY d.id,m.id LIMIT 65`,
        [
          id,
          owner.workspace.id,
          owner.userId,
          from,
          through,
          after?.[0] ?? null,
          after?.[1] ?? null,
        ],
      )
      const items = rows.slice(0, 64)
      const last = items.at(-1)
      return {
        conversationId: id,
        items,
        next: rows.length > 64 && last ? last.id + '.' + last.messageId : null,
      }
    },
  )
}
