import type { Context } from 'cordis'
import { z } from 'zod'
import type { ReplyFile, ReplyFilePage } from '@teloa/protocol'
import { messageRange, requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'

export function registerReplyFiles(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/reply-files',
    async ({ request, params, url }): Promise<ReplyFilePage> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const { from, through } = messageRange(url)
      const after = url.searchParams.get('after')
      if (after !== null && !z.uuid().safeParse(after).success)
        throw new HttpError(400, 'invalid_cursor')
      const conversation = params.id!
      await requireConversation(ctx.database.pool, owner, conversation)
      // One query for the visible message range. Only the execution's actual closing reply owns its files.
      const { rows } = await ctx.database.pool.query<ReplyFile>(
        `SELECT f.id,f.purpose->>'name' AS title,f.bytes::float8 AS bytes,f.digest,
              f.execution_id AS "executionId",m.id AS "messageId",f.linked_at AS "linkedAt"
       FROM main_conversations c JOIN conversation_messages m ON m.conversation_id=c.id
       JOIN executions e ON e.reply_id=m.id AND e.id=m.execution_id AND e.conversation_id=m.conversation_id
       JOIN execution_files f ON f.execution_id=e.id
       WHERE c.id=$1 AND c.owner_id=$5 AND c.workspace_id=$6 AND m.role='assistant' AND m.sequence BETWEEN $2 AND $3
         AND f.complete AND f.linked_at IS NOT NULL AND f.purpose->>'kind'='attachment'
         AND ($4::uuid IS NULL OR f.id>$4) ORDER BY f.id LIMIT 65`,
        [conversation, from, through, after, owner.userId, owner.workspace.id],
      )
      const items = rows.slice(0, 64)
      return {
        conversationId: conversation,
        items,
        next: rows.length > 64 ? items.at(-1)!.id : null,
      }
    },
  )
}
