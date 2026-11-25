import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { GroupFileReceipt, NewGroupFile } from '@teloa/protocol'
import { sha256 } from '@teloa/protocol/node'
import { readRequestBytes } from '../files/index.ts'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { groupRecord } from './access.ts'
import { prepareGroupFile } from './file-images.ts'

interface Ticket {
  id: string
  name: string
  source_type: string
  source_bytes: number
  source_digest: string
  complete: boolean
  expired: boolean
  withdrawn: boolean
}
const fields = `id,name,source_type,source_bytes,source_digest,completed_at IS NOT NULL AS complete,
  withdrawn_at IS NOT NULL AS withdrawn,completed_at IS NULL AND created_at<now()-interval '1 day' AS expired`
const quota = 512 * 1024 * 1024

async function lockQuota(client: PoolClient, owner: TeamScope) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    'discussion-file-quota:' + owner.workspace.id + ':' + owner.userId,
  ])
}
async function usedBytes(client: PoolClient, owner: TeamScope, exclude: string | null) {
  const { rows } = await client.query<{ total: number }>(
    `SELECT COALESCE(sum(COALESCE(f.bytes,f.source_bytes)),0)::float8 AS total FROM discussion_files f
     JOIN discussion_groups g ON g.id=f.group_id WHERE g.workspace_id=$1 AND g.owner_id=$2
     AND f.withdrawn_at IS NULL AND (f.completed_at IS NOT NULL OR f.created_at>=now()-interval '1 day')
     AND f.id IS DISTINCT FROM $3::uuid`,
    [owner.workspace.id, owner.userId, exclude],
  )
  return rows[0]!.total
}
export async function reserveGroupFile(
  ctx: Context,
  owner: TeamScope,
  groupId: string,
  input: NewGroupFile,
): Promise<GroupFileReceipt> {
  if (!ctx.files.content.root) throw new HttpError(503, 'content_storage_unavailable')
  return ctx.database.transaction(async (client) => {
    const group = await groupRecord(client, owner, groupId, true)
    await lockQuota(client, owner)
    const prior = (
      await client.query<Ticket>(
        'SELECT ' +
          fields +
          ' FROM discussion_files WHERE group_id=$1 AND request_id=$2 FOR UPDATE',
        [groupId, input.requestId],
      )
    ).rows[0]
    if (prior) {
      if (
        prior.name !== input.name ||
        prior.source_type !== input.mediaType ||
        prior.source_bytes !== input.bytes ||
        prior.source_digest !== input.digest
      )
        throw new HttpError(409, 'group_file_request_changed')
      if (prior.withdrawn) throw new HttpError(410, 'group_file_withdrawn')
      if (!prior.expired) return { id: prior.id, complete: prior.complete }
    }
    if (input.expectedRevision !== group.revision) throw new HttpError(409, 'group_changed')
    // Only unfinished tickets expire. Files the owner has withdrawn keep their immutable bytes.
    const expired = await client.query<{ id: string }>(
      `DELETE FROM discussion_files f USING discussion_groups g WHERE f.group_id=g.id
       AND g.workspace_id=$1 AND g.owner_id=$2 AND f.completed_at IS NULL AND f.created_at<now()-interval '1 day'
       RETURNING f.id`,
      [owner.workspace.id, owner.userId],
    )
    for (const row of expired.rows) await ctx.files.content.discard(row.id)
    if ((await usedBytes(client, owner, null)) + input.bytes > quota)
      throw new HttpError(413, 'group_file_quota')
    const id = randomUUID()
    await client.query(
      'INSERT INTO discussion_files(id,group_id,request_id,name,source_type,source_bytes,source_digest) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [id, groupId, input.requestId, input.name, input.mediaType, input.bytes, input.digest],
    )
    return { id, complete: false }
  })
}
async function ticket(client: PoolClient, group: string, id: string, write: boolean) {
  const row = (
    await client.query<Ticket>(
      'SELECT ' +
        fields +
        ' FROM discussion_files WHERE group_id=$1 AND id::text=$2' +
        (write ? ' FOR UPDATE' : ''),
      [group, id],
    )
  ).rows[0]
  if (!row || row.withdrawn || row.expired) throw new HttpError(404, 'group_file_not_found')
  return row
}
// Leave unread HTTP bodies on the socket until a slot opens. A burst of image uploads
// must not buffer or decode every file at once.
export function groupUploadQueue() {
  let active = 0
  const waiting: Array<() => void> = []
  return async function enqueue<T>(run: () => Promise<T>) {
    if (active < 2) active++
    else await new Promise<void>((resolve) => waiting.push(resolve))
    try {
      return await run()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
}

export async function receiveGroupFile(
  ctx: Context,
  owner: TeamScope,
  group: string,
  id: string,
  request: IncomingMessage,
): Promise<GroupFileReceipt> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/octet-stream')
    throw new HttpError(415, 'binary_required')
  const file = await ctx.database.transaction(async (client) => {
    await groupRecord(client, owner, group)
    return ticket(client, group, id, false)
  })
  const bytes = await readRequestBytes(request, file.source_bytes)
  if (sha256(bytes) !== file.source_digest) throw new HttpError(422, 'group_file_digest_mismatch')
  const prepared = file.complete ? null : await prepareGroupFile(bytes, file.source_type)
  return ctx.database.transaction(async (client) => {
    await groupRecord(client, owner, group, true)
    await lockQuota(client, owner)
    const current = await ticket(client, group, id, true)
    if (prepared && !current.complete) {
      const ref = { id, bytes: prepared.data.length, digest: sha256(prepared.data) }
      if (
        ref.bytes > current.source_bytes &&
        (await usedBytes(client, owner, id)) + ref.bytes > quota
      )
        throw new HttpError(413, 'group_file_quota')
      await ctx.files.content.publish(ref, prepared.data)
      await client.query(
        'UPDATE discussion_files SET media_type=$2,bytes=$3,digest=$4,completed_at=clock_timestamp() WHERE id=$1',
        [id, prepared.mediaType, ref.bytes, ref.digest],
      )
      await appendWorkbenchChange(client, owner.workspace.id, {
        kind: 'groupChanged',
        groupId: group,
      })
    }
    return { id, complete: true }
  })
}
