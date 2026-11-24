import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  conversationFileUpload,
  type ConversationFileUpload,
  type ConversationUploadReceipt,
} from '@teloa/protocol'
import { filePartBytes, sha256, type FileRef } from '@teloa/protocol/node'
import { requireConversation, requireWritableConversation } from '../conversations/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { Database } from '../storage/index.ts'
import type { ContentFiles } from './content.ts'
import { chunkDigest, requestBytes, sizeOf } from './parts.ts'

type Upload = {
  id: string
  file_id: string
  name: string
  media_type: string
  bytes: number
  digest: string
  complete: boolean
  message_id: string | null
  expired: boolean
}
const fields =
  "id,file_id,name,media_type,bytes,digest,complete,message_id,touched_at<now()-interval '1 day' AND message_id IS NULL AS expired"
const fileRef = (row: Upload): FileRef => ({
  id: row.file_id,
  bytes: row.bytes,
  digest: row.digest,
})

async function writable(
  c: PoolClient,
  owner: { userId: string; workspace: { id: string } },
  conversation: string,
) {
  await requireConversation(c, owner, conversation)
  await requireWritableConversation(c, conversation)
}

async function parts(c: PoolClient, id: string) {
  return (
    await c.query<{ number: number; digest: string; bytes: number }>(
      'SELECT number,bytes,digest FROM conversation_attachment_parts WHERE upload_id=$1 ORDER BY number',
      [id],
    )
  ).rows
}

async function receipt(c: PoolClient, row: Upload): Promise<ConversationUploadReceipt> {
  return {
    id: row.id,
    partBytes: filePartBytes,
    received: (await parts(c, row.id)).map((p) => p.number),
    complete: row.complete,
  }
}

async function current(c: PoolClient, conversation: string, id: string) {
  const row = (
    await c.query<Upload>(
      'SELECT ' +
        fields +
        ' FROM conversation_attachment_uploads WHERE id::text=$1 AND conversation_id=$2 FOR UPDATE',
      [id, conversation],
    )
  ).rows[0]
  if (!row || row.expired) throw new HttpError(404, 'attachment_upload_not_found')
  return row
}

async function reserve(
  c: PoolClient,
  content: ContentFiles,
  workspace: string,
  conversation: string,
  input: ConversationFileUpload,
) {
  if (!content.root) throw new HttpError(503, 'content_storage_unavailable')
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    'conversation-uploads:' + workspace,
  ])
  const prior = (
    await c.query<Upload>(
      'SELECT ' +
        fields +
        ' FROM conversation_attachment_uploads WHERE conversation_id=$1 AND request_id=$2 FOR UPDATE',
      [conversation, input.requestId],
    )
  ).rows[0]
  if (prior) {
    if (
      prior.name !== input.name ||
      prior.media_type !== input.mediaType ||
      prior.bytes !== input.bytes ||
      prior.digest !== input.digest
    )
      throw new HttpError(409, 'request_conflict')
    if (!prior.expired) {
      await c.query('UPDATE conversation_attachment_uploads SET touched_at=now() WHERE id=$1', [
        prior.id,
      ])
      return receipt(c, prior)
    }
    await content.discard(prior.file_id)
    await c.query('DELETE FROM conversation_attachment_uploads WHERE id=$1', [prior.id])
  }
  const pending = (
    await c.query<{ count: number; bytes: string }>(
      'SELECT count(*)::int AS count,COALESCE(sum(u.bytes),0)::text AS bytes FROM conversation_attachment_uploads u JOIN conversations v ON v.id=u.conversation_id WHERE u.message_id IS NULL AND v.workspace_id=$1',
      [workspace],
    )
  ).rows[0]!
  if (pending.count >= 32 || Number(pending.bytes) + input.bytes > 512 * 1024 * 1024)
    throw new HttpError(429, 'pending_file_quota')
  const row = (
    await c.query<Upload>(
      'INSERT INTO conversation_attachment_uploads(id,file_id,conversation_id,request_id,name,media_type,bytes,digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ' +
        fields,
      [
        randomUUID(),
        randomUUID(),
        conversation,
        input.requestId,
        input.name,
        input.mediaType,
        input.bytes,
        input.digest,
      ],
    )
  ).rows[0]!
  return receipt(c, row)
}

/** Upload tickets and their content IDs are independent. Only confirmed messages disclose content IDs. */
export function registerConversationUploads(ctx: Context, content: ContentFiles) {
  const root = '/conversations/:id/attachment-uploads'
  ctx.http.route(ctx, 'POST', root, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request),
      conversation = params.id!
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const input = conversationFileUpload.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_attachment_upload')
    return ctx.database.transaction(async (c) => {
      await writable(c, owner, conversation)
      return reserve(c, content, owner.workspace.id, conversation, input.data)
    })
  })
  ctx.http.route(ctx, 'PUT', root + '/:upload/parts/:number', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request),
      conversation = params.id!
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    if (request.headers['content-type']?.split(';')[0] !== 'application/octet-stream')
      throw new HttpError(415, 'binary_content_required')
    if (!/^(0|[1-9][0-9]{0,5})$/u.test(params.number!)) throw new HttpError(416, 'invalid_chunk')
    const number = Number(params.number),
      digest = chunkDigest(request)
    return ctx.database.transaction(async (c) => {
      await writable(c, owner, conversation)
      const row = await current(c, conversation, params.upload!),
        file = fileRef(row)
      const bytes = await requestBytes(request, sizeOf(file, number))
      if (sha256(bytes) !== digest) throw new HttpError(422, 'chunk_digest_mismatch')
      const prior = (
        await c.query<{ digest: string }>(
          'SELECT digest FROM conversation_attachment_parts WHERE upload_id=$1 AND number=$2',
          [row.id, number],
        )
      ).rows[0]
      if (prior && prior.digest !== digest) throw new HttpError(409, 'chunk_conflict')
      if (!prior) {
        if (row.complete) throw new HttpError(409, 'file_sealed')
        await content.writePart(file, number, bytes)
        await c.query(
          'INSERT INTO conversation_attachment_parts(upload_id,number,bytes,digest) VALUES($1,$2,$3,$4)',
          [row.id, number, bytes.length, digest],
        )
      }
      await c.query('UPDATE conversation_attachment_uploads SET touched_at=now() WHERE id=$1', [
        row.id,
      ])
      return { number, digest }
    })
  })
  ctx.http.route(ctx, 'POST', root + '/:upload/complete', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request),
      conversation = params.id!
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return ctx.database.transaction(async (c) => {
      await writable(c, owner, conversation)
      const row = await current(c, conversation, params.upload!),
        file = fileRef(row)
      if (!row.complete) {
        const found = await parts(c, row.id)
        if (
          found.length !== Math.ceil(file.bytes / filePartBytes) ||
          found.some((p, n) => p.number !== n)
        )
          throw new HttpError(409, 'file_incomplete')
        await content.assemble(file, found)
      }
      await c.query(
        'UPDATE conversation_attachment_uploads SET complete=true,touched_at=now() WHERE id=$1',
        [row.id],
      )
      return { id: row.id, complete: true }
    })
  })
}

/** A crash during deletion leaves an expired ticket. It cannot be used or renewed without re-uploading. */
export async function discardExpiredConversationUploads(db: Database, content: ContentFiles) {
  await db.transaction(async (c) => {
    const { rows } = await c.query<{ id: string; file_id: string }>(
      "SELECT id,file_id FROM conversation_attachment_uploads WHERE message_id IS NULL AND touched_at<now()-interval '1 day' ORDER BY touched_at LIMIT 32 FOR UPDATE SKIP LOCKED",
    )
    for (const row of rows) await content.discard(row.file_id)
    await c.query('DELETE FROM conversation_attachment_uploads WHERE id=ANY($1::uuid[])', [
      rows.map((row) => row.id),
    ])
  })
  await db.transaction(async (c) => {
    // The sealed file commits before deleting its part bytes. Digests remain for duplicate PUT receipts.
    const { rows } = await c.query<{ id: string; file_id: string }>(
      'SELECT id,file_id FROM conversation_attachment_uploads WHERE complete AND NOT parts_clean ORDER BY touched_at LIMIT 32 FOR UPDATE SKIP LOCKED',
    )
    for (const row of rows)
      await content.discardParts(
        row.file_id,
        (await parts(c, row.id)).map((part) => part.number),
      )
    await c.query(
      'UPDATE conversation_attachment_uploads SET parts_clean=true WHERE id=ANY($1::uuid[])',
      [rows.map((row) => row.id)],
    )
  })
}
