import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { copyConversationInput, type ConversationCopyReceipt } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

export function registerConversationCopies(ctx: Context) {
  const root = '/api/work/conversations/:id/copies'
  ctx.http.route(ctx, 'POST', root, async ({ request, params, url }) => {
    const scope = await ctx.identity.requireOwnerView(request, url)
    const input = copyConversationInput.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_conversation_copy')
    const requestId = input.data.requestId.toLowerCase()
    const before = input.data.beforeMessageId?.toLowerCase() ?? null
    return ctx.database.transaction(async (c): Promise<ConversationCopyReceipt> => {
      const source = (
        await c.query<{ id: string; title: string | null }>(
          `SELECT v.id,d.title FROM conversations v JOIN conversation_directory_titles d ON d.id=v.id
           WHERE v.id::text=$1 AND v.owner_id=$2 AND v.workspace_id=$3
             AND NOT v.is_side AND NOT EXISTS(SELECT 1 FROM employee_dialogues e WHERE e.conversation_id=v.id)
           FOR UPDATE OF v`,
          [params.id, scope.userId, scope.workspace.id],
        )
      ).rows[0]
      if (!source) throw new HttpError(404, 'conversation_not_found')
      const saved = (
        await c.query<{ conversation_id: string; before_message_id: string | null }>(
          'SELECT conversation_id,before_message_id FROM conversation_copy_requests WHERE source_conversation_id=$1 AND request_id=$2',
          [source.id, requestId],
        )
      ).rows[0]
      if (saved?.before_message_id !== undefined && saved.before_message_id !== before)
        throw new HttpError(409, 'request_conflict')
      if (saved)
        return { requestId, sourceConversationId: source.id, conversationId: saved.conversation_id }
      const cut =
        before &&
        (
          await c.query<{ sequence: string }>(
            "SELECT sequence FROM conversation_messages WHERE conversation_id=$1 AND id=$2 AND role='user'",
            [source.id, before],
          )
        ).rows[0]
      if (before && !cut) throw new HttpError(404, 'rewind_message_unavailable')
      const conversationId = randomUUID()
      await c.query(
        `INSERT INTO conversations(id,owner_id,workspace_id,owner_title,assistant_mode,initial_assistant_mode)
         SELECT $1,owner_id,id,$4,private_assistant_default_mode,private_assistant_default_mode
         FROM workspaces WHERE id=$2 AND owner_id=$3`,
        [conversationId, scope.workspace.id, scope.userId, source.title],
      )
      await c.query(
        `INSERT INTO conversation_messages(id,conversation_id,role,body,created_at,copied_from)
         SELECT gen_random_uuid(),$1,role,body,created_at,COALESCE(copied_from,id)
         FROM conversation_messages WHERE conversation_id=$2 AND ($3::bigint IS NULL OR sequence<$3) ORDER BY sequence`,
        [conversationId, source.id, cut ? cut.sequence : null],
      )
      await c.query(
        'INSERT INTO conversation_copy_requests(source_conversation_id,request_id,conversation_id,before_message_id) VALUES($1,$2,$3,$4)',
        [source.id, requestId, conversationId, before],
      )
      await appendWorkbenchChange(c, scope.workspace.id, { kind: 'conversationDirectoryChanged' })
      return { requestId, sourceConversationId: source.id, conversationId }
    })
  })
  ctx.http.route(ctx, 'GET', root + '/:requestId', async ({ request, params, url }) => {
    const scope = await ctx.identity.requireOwnerView(request, url)
    const input = copyConversationInput.safeParse({ requestId: params.requestId })
    if (!input.success) throw new HttpError(400, 'invalid_conversation_copy')
    const requestId = input.data.requestId.toLowerCase()
    return ctx.database.transaction(async (c): Promise<ConversationCopyReceipt> => {
      const source = (
        await c.query<{ id: string }>(
          `SELECT id FROM conversations WHERE id::text=$1 AND owner_id=$2 AND workspace_id=$3 FOR SHARE`,
          [params.id, scope.userId, scope.workspace.id],
        )
      ).rows[0]
      if (!source) throw new HttpError(404, 'conversation_copy_not_found')
      const { rows } = await c.query<{ conversation_id: string }>(
        'SELECT conversation_id FROM conversation_copy_requests WHERE source_conversation_id=$1 AND request_id=$2',
        [source.id, requestId],
      )
      if (!rows[0]) throw new HttpError(404, 'conversation_copy_not_found')
      return { requestId, sourceConversationId: source.id, conversationId: rows[0].conversation_id }
    })
  })
}
