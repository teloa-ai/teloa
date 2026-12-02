import type { Context } from 'cordis'
import {
  conversationFailureReasons,
  type ConversationTurnOutcome,
  type ConversationTurnOutcomePage,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { requireConversation } from './index.ts'
import { messageRange, messageSequence } from './message-range.ts'

export function registerTurnOutcomes(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/turn-outcomes',
    async ({ request, params, url }) => {
      const scope = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const id = params.id!
      await requireConversation(ctx.database.pool, scope, id)
      const { from, through } = messageRange(url)
      const after = url.searchParams.has('after')
        ? messageSequence(url.searchParams.get('after'))
        : '0'
      const { rows } = await ctx.database.pool.query<ConversationTurnOutcome & { cursor: string }>(
        `SELECT m.id AS "messageId", e.id AS "executionId", e.state, m.sequence::text AS cursor,
              CASE WHEN e.state='failed' AND e.review_reason=ANY($7::text[]) THEN e.review_reason END AS reason,
              CASE WHEN resumed.id IS NOT NULL THEN jsonb_build_object(
                'executionId',resumed.id,'replyMessageId',resumed.reply_id,'state',resumed.state,'reason',
                CASE WHEN resumed.state='failed' AND resumed.review_reason=ANY($7::text[]) THEN resumed.review_reason END
              ) END AS continuation
       FROM directory_conversations d JOIN conversation_messages m ON m.conversation_id=d.id
       JOIN executions e ON e.id=m.execution_id AND e.conversation_id=m.conversation_id AND e.input_id=m.id
       LEFT JOIN executions resumed ON resumed.continuation_of=e.id AND resumed.conversation_id=e.conversation_id
       WHERE d.id=$1 AND d.owner_id=$2 AND d.workspace_id=$3 AND m.role='user' AND e.task_id IS NULL
         AND m.sequence BETWEEN $4 AND $5 AND m.sequence>$6
         AND e.state IN ('failed','cancelled','needs-review')
       ORDER BY m.sequence LIMIT 65`,
        [id, scope.userId, scope.workspace.id, from, through, after, conversationFailureReasons],
      )
      const page = rows.slice(0, 64)
      return {
        conversationId: id,
        items: page.map(({ messageId, executionId, state, reason, continuation }) => ({
          messageId,
          executionId,
          state,
          reason,
          ...(continuation && { continuation }),
        })),
        next: rows.length > page.length ? page.at(-1)!.cursor : null,
      } satisfies ConversationTurnOutcomePage
    },
  )
}
