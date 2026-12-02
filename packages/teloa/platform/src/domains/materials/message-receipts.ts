import type { Context } from 'cordis'
import { parseDialogueCardCursor, type SavedMessageMaterial } from '@teloa/protocol'
import { messageRange, requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'

export function registerSavedMessageMaterials(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/saved-materials',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      if (url.searchParams.has('team') || url.searchParams.has('employee'))
        throw new HttpError(403, 'owner_required')
      const id = params.id!
      const range = messageRange(url)
      const cursor = url.searchParams.get('after')
      const after = cursor === null ? null : parseDialogueCardCursor(cursor)
      if (cursor !== null && !after) throw new HttpError(400, 'invalid_saved_material_cursor')
      return ctx.database.transaction(async (c) => {
        await requireConversation(c, owner, id)
        const { rows } = await c.query<SavedMessageMaterial>(
          `SELECT d.id AS "documentId",m.id AS "messageId",v.title,v.version,v.digest
           FROM material_documents d JOIN material_versions v ON v.document_id=d.id AND v.version=1
           JOIN conversation_messages m ON m.conversation_id=$1 AND m.id::text=d.source->'message'->>'messageId'
           WHERE d.workspace_id=$2 AND d.owner_id=$3 AND d.source->>'kind'='authored'
             AND d.source->'message'->>'kind'='conversation' AND d.source->'message'->>'parentId'=$1::uuid::text
             AND m.sequence BETWEEN $4 AND $5 AND ($6::uuid IS NULL OR (d.id,m.id)>($6::uuid,$7::uuid))
           ORDER BY d.id,m.id LIMIT 65`,
          [id, owner.workspace.id, owner.userId, range.from, range.through, after?.[0], after?.[1]],
        )
        const items = rows.slice(0, 64)
        const last = items.at(-1)
        return {
          conversationId: id,
          items,
          next: rows.length > items.length && last ? last.documentId + '.' + last.messageId : null,
        }
      })
    },
  )
}
