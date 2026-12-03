import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  conversationManagementChange,
  type AssistantMode,
  type ConversationManagementChange,
  type ConversationPresentation,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'

const presentation = `SELECT d.id,d.title,d.is_primary_assistant AS "isPrimary",d.management_revision AS revision,
  d.archived_at IS NOT NULL AS archived,v.directory_pinned AS pinned
  FROM conversation_directory_titles d JOIN conversations v ON v.id=d.id`

/** Hold the conversation row through admission so archiving and a new turn have one order. */
export async function requireWritableConversation(c: PoolClient, id: string) {
  const row = await c.query<{ archived: boolean; mode: AssistantMode }>(
    'SELECT archived_at IS NOT NULL AS archived, assistant_mode AS mode FROM conversations WHERE id=$1 AND deleted_at IS NULL FOR SHARE',
    [id],
  )
  if (!row.rowCount) throw new HttpError(404, 'conversation_not_found')
  if (row.rows[0]!.archived) throw new HttpError(409, 'conversation_archived')
  return row.rows[0]!.mode
}

async function manage(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  input: ConversationManagementChange,
) {
  const current = (
    await c.query<{ revision: number; archived: boolean; deleted: boolean }>(
      `SELECT v.management_revision AS revision,v.archived_at IS NOT NULL AS archived,v.deleted_at IS NOT NULL AS deleted
       FROM conversations v WHERE v.id::text=$1 AND v.owner_id=$2 AND v.workspace_id=$3
       AND (v.deleted_at IS NOT NULL OR EXISTS(SELECT 1 FROM directory_conversations d WHERE d.id=v.id))
       FOR UPDATE OF v`,
      [id, owner.userId, owner.workspace.id],
    )
  ).rows[0]
  if (!current) throw new HttpError(404, 'conversation_not_found')
  const { requestId, expectedRevision, change } = input,
    digest = sha256(canonicalJson(change))
  const saved = (
    await c.query<{ digest: string; receipt: ConversationPresentation }>(
      'SELECT digest,receipt FROM conversation_management_requests WHERE conversation_id=$1 AND request_id=$2',
      [id, requestId],
    )
  ).rows[0]
  if (current.deleted && !(change.kind === 'delete' && saved?.receipt.deleted))
    throw new HttpError(404, 'conversation_not_found')
  if (saved) {
    if (saved.digest !== digest) throw new HttpError(409, 'conversation_request_changed')
    return saved.receipt
  }
  if (current.revision !== expectedRevision)
    throw new HttpError(409, 'conversation_revision_changed')
  if (current.archived !== (change.kind === 'restore' || change.kind === 'delete'))
    throw new HttpError(
      409,
      current.archived ? 'conversation_archived' : 'conversation_not_archived',
    )
  if (change.kind === 'archive') {
    const active = await c.query(
      "SELECT 1 FROM executions WHERE conversation_id=$1 AND state NOT IN ('completed','failed','cancelled') LIMIT 1",
      [id],
    )
    if (active.rowCount) throw new HttpError(409, 'conversation_running')
  }
  let receipt: ConversationPresentation
  if (change.kind === 'delete') {
    // Keep foreign keys for independent tasks, material copies and accounting.
    await c.query(
      'UPDATE conversations SET deleted_at=clock_timestamp(), owner_title=NULL, management_revision=management_revision+1 WHERE id=$1',
      [id],
    )
    await c.query(
      "UPDATE conversation_messages SET body='',working_files=NULL WHERE conversation_id=$1",
      [id],
    )
    await c.query('DELETE FROM conversation_assistance WHERE conversation_id=$1', [id])
    await c.query('DELETE FROM dialogue_folder_entries WHERE conversation_id=$1', [id])
    receipt = {
      id,
      title: null,
      isPrimary: false,
      archived: true,
      deleted: true,
      revision: current.revision + 1,
    }
  } else {
    await c.query(
      `UPDATE conversations SET owner_title=CASE WHEN $2='rename' THEN $3 ELSE owner_title END,
      archived_at=CASE WHEN $2='archive' THEN clock_timestamp() WHEN $2='restore' THEN NULL ELSE archived_at END,
      directory_pinned=CASE WHEN $2='pin' THEN true WHEN $2 IN ('archive','unpin') THEN false ELSE directory_pinned END,
      is_primary_assistant=(is_primary_assistant AND $2<>'archive'), management_revision=management_revision+1
      WHERE id=$1`,
      [id, change.kind, change.kind === 'rename' ? change.title : null],
    )
    receipt = (await c.query<ConversationPresentation>(presentation + ' WHERE d.id=$1', [id]))
      .rows[0]!
  }
  await c.query(
    'INSERT INTO conversation_management_requests(conversation_id,request_id,digest,receipt)VALUES($1,$2,$3,$4)',
    [id, requestId, digest, receipt],
  )
  await appendWorkbenchChange(c, owner.workspace.id, {
    kind: 'conversationDirectoryChanged',
    editedConversationId: id,
  })
  return receipt
}
export function registerConversationManagement(ctx: Context) {
  const path = '/api/work/conversations/:id/presentation'
  ctx.http.route(ctx, 'GET', path, async ({ request, url, params }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const item = (
      await ctx.database.pool.query<ConversationPresentation>(
        presentation + ' WHERE d.id::text=$1 AND d.workspace_id=$2 AND d.owner_id=$3',
        [params.id!, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!item) throw new HttpError(404, 'conversation_not_found')
    return item
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, url, params }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const input = conversationManagementChange.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_conversation_change')
    return ctx.database.transaction((c) => manage(c, owner, params.id!, input.data))
  })
}
