import type { Context } from 'cordis'
import {
  parseDialogueCardCursor,
  type ReplyDraftCard,
  type ReplyDraftCardPage,
} from '@teloa/protocol'
import { messageRange, requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'

export function registerReplyDraftCards(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/draft-cards',
    async ({ request, params, url }): Promise<ReplyDraftCardPage> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      const id = params.id!
      const range = messageRange(url)
      const cursor = url.searchParams.get('after')
      const after = cursor === null ? null : parseDialogueCardCursor(cursor)
      if (cursor !== null && !after) throw new HttpError(400, 'invalid_draft_card_cursor')
      await requireConversation(ctx.database.pool, owner, id)
      const { rows } = await ctx.database.pool.query<ReplyDraftCard>(
        `SELECT DISTINCT ON (d.id,m.id) d.id,e.revision,e.title,d.target_team AS "targetTeamId",e.source
       FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id
       JOIN team_resource_draft_editions e ON e.source->>'kind'='assistant-message'
         AND e.source->>'conversationId'=c.id::text AND e.source->>'messageId'=m.id::text
       JOIN team_resource_drafts d ON d.id=e.draft_id AND d.owner_id=c.owner_id AND d.workspace_id=c.workspace_id
       WHERE c.id=$1 AND c.workspace_id=$2 AND c.owner_id=$3 AND m.role='assistant'
         AND m.sequence BETWEEN $4 AND $5 AND ($6::uuid IS NULL OR (d.id,m.id)>($6::uuid,$7::uuid))
         AND NOT EXISTS (SELECT 1 FROM employee_conversation_targets t WHERE t.conversation_id=c.id)
       ORDER BY d.id,m.id,e.revision DESC LIMIT 65`,
        [
          id,
          owner.workspace.id,
          owner.userId,
          range.from,
          range.through,
          after?.[0] ?? null,
          after?.[1] ?? null,
        ],
      )
      const items = rows.slice(0, 64)
      const last = items.at(-1)
      return {
        conversationId: id,
        items,
        next: rows.length > items.length && last ? last.id + '.' + last.source.messageId : null,
      }
    },
  )
}
