import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { sha256, type FileRef } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

export async function readBinaryUpload(
  request: IncomingMessage,
  maxBytes: number,
  expected?: { bytes: number; mismatch: string },
) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/octet-stream')
    throw new HttpError(415, 'binary_content_required')
  const declared = request.headers['content-length']
  if (
    (declared !== undefined && Number(declared) > maxBytes) ||
    (expected && expected.bytes > maxBytes)
  )
    throw new HttpError(413, 'body_too_large')
  if (expected && declared !== undefined && Number(declared) !== expected.bytes)
    throw new HttpError(422, expected.mismatch)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > (expected?.bytes ?? maxBytes)) throw new HttpError(413, 'body_too_large')
    chunks.push(chunk)
  }
  if (expected && size !== expected.bytes) throw new HttpError(422, expected.mismatch)
  return Buffer.concat(chunks, size)
}

export async function resourceFileState(ctx: Context, file: FileRef | null) {
  if (!file) return { state: 'required' as const, bytes: null }
  try {
    await ctx.files.content.verify(file)
    return { state: 'verified' as const, bytes: file.bytes }
  } catch (error) {
    if (
      error instanceof HttpError &&
      ['stored_content_missing', 'stored_digest_mismatch'].includes(error.message)
    )
      return { state: 'damaged' as const, bytes: file.bytes }
    throw error
  }
}

export async function publishResourceArtifact(
  ctx: Context,
  edition: { resourceId: string; versionId: string; digest: string },
  bytes: Buffer,
  digestError: string,
  lockEdition: (client: PoolClient) => Promise<void>,
  firstVerified?: (client: PoolClient) => Promise<void>,
) {
  if (!bytes.length || sha256(bytes) !== edition.digest) throw new HttpError(422, digestError)
  const file = await ctx.database.transaction(async (client) => {
    await lockEdition(client)
    const { rows } = await client.query<FileRef>(
      `INSERT INTO team_resource_artifacts(resource_id,version_id,digest,bytes) VALUES($1,$2,$3,$4)
       ON CONFLICT(resource_id,version_id) DO UPDATE SET digest=team_resource_artifacts.digest
       RETURNING id,digest,bytes`,
      [edition.resourceId, edition.versionId, edition.digest, bytes.length],
    )
    const ticket = rows[0]!
    if (ticket.digest !== edition.digest || ticket.bytes !== bytes.length)
      throw new HttpError(409, 'resource_artifact_conflict')
    return ticket
  })
  await ctx.files.content.publish(file, bytes)
  await ctx.files.content.verify(file)
  await ctx.database.transaction(async (client) => {
    await lockEdition(client)
    const result = await client.query(
      'UPDATE team_resource_artifacts SET verified_at=clock_timestamp() WHERE id=$1 AND verified_at IS NULL',
      [file.id],
    )
    if (result.rowCount) await firstVerified?.(client)
  })
}
