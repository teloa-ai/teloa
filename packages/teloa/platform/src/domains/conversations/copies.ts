import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { copyConversationInput, type ConversationCopyReceipt } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

async function branchTitle(c: PoolClient, workspace: string, owner: string, title: string) {
  // Two sources can share a title. Allocate their suffixes in one workspace order.
  await c.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('conversation-branch:' || $1::text,0))",
    [workspace],
  )
  const suffix = /(?:\((\d{1,12})\)|（(\d{1,12})）)$/u.exec(title)
  const base = suffix ? title.slice(0, suffix.index) : title + ' '
  let number = Number(suffix?.[1] ?? suffix?.[2] ?? 0)
  const { rows } = await c.query<{ title: string }>(
    'SELECT title FROM conversation_directory_titles WHERE workspace_id=$1 AND owner_id=$2 AND starts_with(title,left($3,64))',
    [workspace, owner, base],
  )
  const taken = new Set(rows.map((row) => row.title))
  let candidate: string
  do {
    number++
    const label = suffix?.[2] ? '（' + number + '）' : '(' + number + ')'
    candidate = base.slice(0, 200 - label.length).replace(/[\uD800-\uDBFF]$/u, '') + label
  } while (taken.has(candidate))
  return candidate
}

export function registerConversationCopies(ctx: Context) {
  const root = '/api/work/conversations/:id/copies'
  ctx.http.route(ctx, 'POST', root, async ({ request, params, url }) => {
    const scope = await ctx.identity.requireOwnerView(request, url)
    const input = copyConversationInput.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_conversation_copy')
    const requestId = input.data.requestId.toLowerCase()
    const before = input.data.beforeMessageId?.toLowerCase() ?? null
    const through = input.data.throughMessageId?.toLowerCase() ?? null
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
        await c.query<{
          conversation_id: string
          before_message_id: string | null
          through_message_id: string | null
        }>(
          'SELECT conversation_id,before_message_id,through_message_id FROM conversation_copy_requests WHERE source_conversation_id=$1 AND request_id=$2',
          [source.id, requestId],
        )
      ).rows[0]
      if (saved) {
        if (saved.before_message_id !== before || saved.through_message_id !== through)
          throw new HttpError(409, 'request_conflict')
        return { requestId, sourceConversationId: source.id, conversationId: saved.conversation_id }
      }
      const anchor = through ?? before
      const cut =
        anchor &&
        (
          await c.query<{ sequence: string }>(
            'SELECT sequence FROM conversation_messages WHERE conversation_id=$1 AND id=$2 AND role=$3',
            [source.id, anchor, through ? 'assistant' : 'user'],
          )
        ).rows[0]
      if (anchor && !cut)
        throw new HttpError(
          404,
          through ? 'branch_message_unavailable' : 'rewind_message_unavailable',
        )
      const conversationId = randomUUID()
      const title =
        through && source.title
          ? await branchTitle(c, scope.workspace.id, scope.userId, source.title)
          : source.title
      await c.query(
        `INSERT INTO conversations(id,owner_id,workspace_id,owner_title,assistant_mode,initial_assistant_mode)
         SELECT $1,owner_id,id,$4,private_assistant_default_mode,private_assistant_default_mode
         FROM workspaces WHERE id=$2 AND owner_id=$3`,
        [conversationId, scope.workspace.id, scope.userId, title],
      )
      await c.query(
        `INSERT INTO conversation_messages(id,conversation_id,role,body,created_at,copied_from)
         SELECT gen_random_uuid(),$1,role,body,created_at,COALESCE(copied_from,id)
         FROM conversation_messages WHERE conversation_id=$2 AND ($3::bigint IS NULL OR sequence<$3 OR ($4 AND sequence=$3)) ORDER BY sequence`,
        [conversationId, source.id, cut ? cut.sequence : null, through !== null],
      )
      await c.query(
        'INSERT INTO conversation_copy_requests(source_conversation_id,request_id,conversation_id,before_message_id,through_message_id) VALUES($1,$2,$3,$4,$5)',
        [source.id, requestId, conversationId, before, through],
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
          `SELECT id FROM directory_conversations WHERE id::text=$1 AND owner_id=$2 AND workspace_id=$3 FOR SHARE`,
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
