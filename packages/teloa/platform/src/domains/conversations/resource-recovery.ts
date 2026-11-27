import type { Context } from 'cordis'
import type { ConversationResourceRecovery } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { requireConversation } from './index.ts'
import { messageSequence } from './message-range.ts'

export function registerConversationResourceRecovery(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/resource-recovery',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const id = params.id!
      await requireConversation(ctx.database.pool, owner, id)
      const before = url.searchParams.has('before')
        ? messageSequence(url.searchParams.get('before'))
        : null
      type Input = ConversationResourceRecovery['items'][number]
      const { rows } = await ctx.database.pool.query<Omit<Input, 'sentAt'> & { sentAt: Date }>(
        `WITH history AS (
         SELECT m.id AS "messageId",e.id AS "executionId",m.sequence,m.body AS text,m.created_at AS "sentAt",
           (SELECT count(*)::integer FROM conversation_attachment_uploads a
            WHERE a.conversation_id=d.id AND a.message_id=m.id AND a.complete) AS "attachmentCount"
         FROM directory_conversations d JOIN conversation_messages m ON m.conversation_id=d.id
         JOIN executions e ON e.id=m.execution_id AND e.input_id=m.id AND e.conversation_id=d.id
         WHERE d.id=$1 AND d.owner_id=$2 AND d.workspace_id=$3 AND m.role='user' AND e.task_id IS NULL
           AND e.state='failed' AND e.review_reason='message_attachments_unavailable'
           AND ($4::bigint IS NULL OR m.sequence<$4)
       )
       SELECT h."messageId",h."executionId",h.sequence::text AS cursor,h.text,h."sentAt",h."attachmentCount",
         (SELECT count(*)::integer FROM conversation_messages p
          WHERE p.conversation_id=$1 AND p.role='user' AND p.sequence<=h.sequence) AS turn
       FROM history h WHERE h."attachmentCount">0 ORDER BY h.sequence DESC LIMIT 11`,
        [id, owner.userId, owner.workspace.id, before],
      )
      const items = rows
        .slice(0, 10)
        .map(({ sentAt, ...item }) => ({ ...item, sentAt: sentAt.toISOString() }))
      return {
        conversationId: id,
        items,
        next: rows.length > items.length ? items.at(-1)!.cursor : null,
      } satisfies ConversationResourceRecovery
    },
  )
}
