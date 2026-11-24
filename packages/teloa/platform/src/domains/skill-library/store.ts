import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  LocalSkillDetail,
  LocalSkillFile,
  LocalSkillSummary,
  SkillImportReceipt,
  SkillImportRequest,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { directoryReference } from './definition.ts'

type Edition = LocalSkillSummary & { files: LocalSkillFile[]; contentDigest: string | null }
const columns = 'id,metadata,digest,bytes,jsonb_array_length(files) AS "fileCount"'
type Reader = Pick<PoolClient, 'query'>

async function edition(client: Reader, workspace: string, id: string, lock = false) {
  const result = await client.query<Edition>(
    'SELECT ' +
      columns +
      ',files,content_digest AS "contentDigest" FROM local_skill_editions WHERE workspace_id=$1 AND id::text=$2' +
      (lock ? ' FOR UPDATE' : ''),
    [workspace, id],
  )
  const row = result.rows[0]
  if (!row) throw new HttpError(404, 'local_skill_missing')
  return row
}
function publishedVersion(
  client: Reader,
  workspace: string,
  metadata: SkillImportRequest['metadata'],
) {
  return client.query<{ id: string; digest: string }>(
    'SELECT id,digest FROM local_skill_editions WHERE workspace_id=$1 AND identity_key=$2 AND version=$3 AND saved_at IS NOT NULL',
    [workspace, metadata.id, metadata.version],
  )
}
export async function prepareImport(
  ctx: Context,
  client: PoolClient,
  workspace: string,
  input: SkillImportRequest,
): Promise<SkillImportReceipt> {
  const { metadata, files, requestId } = input
  const digest = sha256(canonicalJson({ metadata, files }))
  const published = (await publishedVersion(client, workspace, metadata)).rows[0]
  if (published && published.digest !== digest)
    throw new HttpError(409, 'local_skill_version_conflict')
  const bytes = files.reduce((sum, f) => sum + f.bytes, 0)
  const row = (
    await client.query<{ id: string; content_digest: string | null }>(
      `INSERT INTO local_skill_editions(id,workspace_id,identity_key,version,metadata,files,digest,bytes)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(workspace_id,digest) DO UPDATE SET digest=EXCLUDED.digest
     RETURNING id,content_digest`,
      [
        randomUUID(),
        workspace,
        metadata.id,
        metadata.version,
        metadata,
        JSON.stringify(files),
        digest,
        bytes,
      ],
    )
  ).rows[0]!
  const bound = (
    await client.query<{ edition_id: string }>(
      `INSERT INTO local_skill_import_requests(workspace_id,request_id,edition_id) VALUES($1,$2,$3)
     ON CONFLICT(workspace_id,request_id) DO UPDATE SET request_id=EXCLUDED.request_id RETURNING edition_id`,
      [workspace, requestId, row.id],
    )
  ).rows[0]!
  if (bound.edition_id !== row.id) throw new HttpError(409, 'skill_import_request_conflict')
  const ready =
    row.content_digest !== null && (await contentAvailable(ctx, row.id, bytes, row.content_digest))
  return { id: row.id, digest, ready }
}

async function contentAvailable(ctx: Context, id: string, bytes: number, digest: string) {
  try {
    await ctx.files.content.verify({ id, bytes, digest })
    return true
  } catch (error) {
    if (
      error instanceof HttpError &&
      ['stored_content_missing', 'stored_digest_mismatch'].includes(error.message)
    )
      return false
    throw error
  }
}

function skillText(bytes: Uint8Array) {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new HttpError(422, 'invalid_skill_entry')
  }
  if (!text.trim()) throw new HttpError(422, 'invalid_skill_entry')
  return text
}
function bounds(files: LocalSkillFile[], index: number) {
  const file = files[index]
  if (!file) throw new HttpError(404, 'local_skill_file_missing')
  const offset = files.slice(0, index).reduce((sum, f) => sum + f.bytes, 0)
  return { file, offset }
}
export async function uploadContent(
  ctx: Context,
  workspace: string,
  id: string,
  read: (length: number) => Promise<Buffer>,
): Promise<SkillImportReceipt> {
  const draft = await edition(ctx.database.pool, workspace, id)
  const bytes = await read(draft.bytes)
  let offset = 0
  for (const f of draft.files) {
    const part = bytes.subarray(offset, offset + f.bytes)
    if (part.length !== f.bytes || sha256(part) !== f.digest)
      throw new HttpError(422, 'skill_file_digest_mismatch')
    if (f.path === 'SKILL.md') skillText(part)
    offset += f.bytes
  }
  if (offset !== bytes.length) throw new HttpError(422, 'skill_upload_length_mismatch')
  const contentDigest = sha256(bytes)
  return ctx.database.transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      JSON.stringify(['skill-edition', workspace, draft.metadata.id, draft.metadata.version]),
    ])
    const current = await edition(client, workspace, id, true)
    const used = (await publishedVersion(client, workspace, current.metadata)).rows[0]
    if (used && used.id !== id) throw new HttpError(409, 'local_skill_version_conflict')
    if (
      !current.contentDigest ||
      !(await contentAvailable(ctx, id, bytes.length, current.contentDigest))
    ) {
      // The upload ticket commits before file I/O. The same ticket can finish after a process or DB interruption.
      await ctx.files.content.publish({ id, bytes: bytes.length, digest: contentDigest }, bytes)
      await client.query(
        'UPDATE local_skill_editions SET content_digest=$2,saved_at=COALESCE(saved_at,clock_timestamp()) WHERE id=$1',
        [id, contentDigest],
      )
    }
    return { id, digest: current.digest, ready: true }
  })
}
export async function listEditions(client: Reader, workspace: string) {
  return (
    await client.query<LocalSkillSummary>(
      'SELECT ' +
        columns +
        " FROM local_skill_editions WHERE workspace_id=$1 AND saved_at IS NOT NULL ORDER BY metadata->>'title',identity_key,version,id",
      [workspace],
    )
  ).rows
}
export async function confirmedEdition(
  client: Reader,
  workspace: string,
  id: string,
  digest: string,
) {
  const result = await client.query<LocalSkillSummary>(
    'SELECT ' +
      columns +
      ' FROM local_skill_editions WHERE workspace_id=$1 AND id::text=$2 AND digest=$3 AND saved_at IS NOT NULL',
    [workspace, id, digest],
  )
  if (!result.rows[0]) throw new HttpError(404, 'local_skill_missing')
  return result.rows[0]
}
async function readyEdition(ctx: Context, workspace: string, id: string) {
  const row = await edition(ctx.database.pool, workspace, id)
  if (!row.contentDigest) throw new HttpError(404, 'local_skill_missing')
  return row
}
export async function readEditionFile(
  ctx: Context,
  id: string,
  files: LocalSkillFile[],
  index: number,
) {
  const { file, offset } = bounds(files, index)
  const bytes = await ctx.files.content.readVerifiedSlice(id, offset, file.bytes, file.digest)
  return { file, bytes }
}
export async function detail(
  ctx: Context,
  workspace: string,
  id: string,
): Promise<LocalSkillDetail> {
  const row = await readyEdition(ctx, workspace, id)
  const { bytes } = await readEditionFile(
    ctx,
    id,
    row.files,
    row.files.findIndex((f) => f.path === 'SKILL.md'),
  )
  const { metadata, digest, files, fileCount } = row
  return {
    id,
    metadata,
    resource: directoryReference(metadata),
    digest,
    files,
    fileCount,
    bytes: row.bytes,
    text: skillText(bytes),
  }
}
export async function fileBytes(ctx: Context, workspace: string, id: string, index: number) {
  const row = await readyEdition(ctx, workspace, id)
  return readEditionFile(ctx, id, row.files, index)
}
