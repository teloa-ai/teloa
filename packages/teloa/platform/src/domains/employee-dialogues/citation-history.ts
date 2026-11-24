import type { Context } from 'cordis'
import type { DialogueCitation, WorkDirectoryPage } from '@teloa/protocol'
import { z } from 'zod'
import { requireConversation, messageSequence } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'

const query = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(40),
  cursor: z.string().optional(),
})
/** A fixed source edition appears once per reply; its original passages are checked again when opened. */
export function registerCitationHistory(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/material-history',
    async ({ request, params, url }): Promise<WorkDirectoryPage<DialogueCitation>> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = query.safeParse(Object.fromEntries(url.searchParams))
      if (!input.success) throw new HttpError(400, 'invalid_citation_history_query')
      const { cursor, limit } = input.data
      const before = cursor === undefined ? null : messageSequence(cursor)
      await requireConversation(ctx.database.pool, owner, params.id!)
      const { rows } = await ctx.database.pool.query<{
        total: number
        page: { item: DialogueCitation; position: string }[]
      }>(
        `WITH editions AS MATERIALIZED (
        SELECT DISTINCT ON (s.message_id,s.document_id,s.version) s.id,s.message_id,s.document_id,s.version,s.digest,s.title,s.position,m.created_at
        FROM visible_dialogue_material_sources s JOIN conversation_messages m ON m.id=s.message_id
        WHERE s.conversation_id=$1 AND s.owner_id=$2 AND s.workspace_id=$3 ORDER BY s.message_id,s.document_id,s.version,s.position
      ), page AS (SELECT * FROM editions WHERE $4::bigint IS NULL OR position<$4 ORDER BY position DESC LIMIT $5)
      SELECT (SELECT count(*)::int FROM editions) AS total,COALESCE((SELECT jsonb_agg(jsonb_build_object('position',position::text,'item',jsonb_build_object(
        'id',id,'messageId',message_id,'documentId',document_id,'version',version,'digest',digest,'title',title,'createdAt',created_at
      )) ORDER BY position DESC) FROM page),'[]'::jsonb) AS page`,
        [params.id, owner.userId, owner.workspace.id, before, limit + 1],
      )
      const result = rows[0]!,
        items = result.page.slice(0, limit)
      return {
        total: result.total,
        items: items.map((row) => row.item),
        next: result.page.length > limit ? items.at(-1)!.position : null,
      }
    },
  )
}
