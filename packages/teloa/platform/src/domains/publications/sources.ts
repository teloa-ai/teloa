import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  BusinessEvidence,
  PublicationContent,
  PublicationFile,
  PublicationPreview,
  PublicationSelection,
  PublicationTarget,
} from '@teloa/protocol'
import { canonicalJson, sha256, type FileRef } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

export async function destination(c: PoolClient, owner: TeamScope, target: PublicationTarget) {
  if (target.kind === 'team') {
    await requireFormalTeam(c, owner, target.id)
    const team = await c.query<{ name: string }>(
      'SELECT name FROM teams WHERE id=$1 AND workspace_id=$2 AND removed_at IS NULL AND archived_at IS NULL AND NOT is_example FOR SHARE',
      [target.id, owner.workspace.id],
    )
    if (team.rows[0]) return team.rows[0].name
  } else {
    const project = await c.query<{ title: string }>(
      "SELECT title FROM projects WHERE id=$1 AND owner_id=$2 AND workspace_id=$3 AND state<>'archived' FOR SHARE",
      [target.id, owner.userId, owner.workspace.id],
    )
    if (project.rows[0]) return project.rows[0].title
  }
  throw new HttpError(404, 'publication_target_unavailable')
}
type StoredFile = PublicationFile & { storedId: string }
async function selectedEvidence(
  c: PoolClient,
  files: BusinessEvidence[],
  selected: string[],
): Promise<StoredFile[]> {
  const candidates = new Map(files.map((f) => [f.id, f]))
  const output: StoredFile[] = []
  for (const id of [...selected].sort()) {
    const file = candidates.get(id)
    if (!file) throw new HttpError(422, 'publication_attachment_not_in_version')
    const stored = await c.query<{ stored_id: string }>(
      'SELECT stored_id FROM business_evidence WHERE id=$1 AND digest=$2 AND bytes=$3 AND complete FOR SHARE',
      [id, file.digest, file.bytes],
    )
    if (!stored.rows[0]) throw new HttpError(409, 'publication_attachment_changed')
    output.push({
      id,
      title: file.title,
      bytes: file.bytes,
      digest: file.digest,
      storedId: stored.rows[0].stored_id,
    })
  }
  return output
}
interface SourceContents {
  origin: string
  title: string
  version: number
  body: string | null
  fields: PublicationContent['fields']
  files: StoredFile[]
}
async function loadSource(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  input: PublicationSelection,
): Promise<SourceContents> {
  const { source, attachments, fields } = input
  if (source.kind !== 'record' && fields.length)
    throw new HttpError(422, 'publication_fields_require_record')
  if (source.kind === 'report') {
    const task = await ctx.workDeliveries.task(c, owner, source.teamId, source.taskId, null, true)
    const report = await ctx.workDeliveries.detail(c, owner, task, null, source.version)
    return {
      origin: source.taskId,
      title: report.title,
      version: report.version,
      body: report.report.body,
      fields: {},
      files: await selectedEvidence(c, report.files, attachments),
    }
  }
  if (source.kind === 'file') {
    if (attachments.length) throw new HttpError(422, 'publication_file_already_selected')
    const file = await ctx.files.attachment(owner, source.fileId, c)
    if (file.executionId !== source.executionId) throw new HttpError(404, 'attachment_not_found')
    return {
      origin: source.fileId,
      title: file.name,
      version: 1,
      body: null,
      fields: {},
      files: [{ ...file.file, title: file.name, storedId: file.file.id }],
    }
  }
  const fact = await ctx.businessRecords.fact(c, owner, source.teamId, source.factId)
  if (fact.recordId !== source.recordId) throw new HttpError(404, 'record_version_missing')
  await ctx.recordVisibility.require(
    c,
    owner,
    source.teamId,
    null,
    fact.recordTypeId,
    fact.sourceId,
    true,
  )
  if (!fields.length || fields.some((k) => !Object.hasOwn(fact.fields, k)))
    throw new HttpError(422, 'publication_fields_unavailable')
  const evidence: BusinessEvidence[] = []
  for (const id of attachments) {
    const ref = (
      await c.query<{ digest: string }>(
        'SELECT digest FROM business_evidence WHERE id=$1 AND record_version_id=$2 AND complete',
        [id, fact.recordVersionId],
      )
    ).rows[0]
    if (!ref) throw new HttpError(422, 'publication_attachment_not_in_version')
    evidence.push(
      await ctx.evidence.verifyReference(
        c,
        owner,
        source.teamId,
        fact.recordId,
        { id, recordVersionId: fact.recordVersionId, digest: ref.digest },
        null,
      ),
    )
  }
  const recordType = (
    await c.query<{ title: string }>(
      "SELECT definition->>'title' AS title FROM team_versions WHERE id=$1",
      [fact.recordTypeVersionId],
    )
  ).rows[0]
  if (!recordType) throw new HttpError(409, 'record_type_version_missing')
  const title =
    fields.includes('title') && typeof fact.fields.title === 'string' && fact.fields.title.trim()
      ? fact.fields.title.slice(0, 240)
      : recordType.title
  return {
    origin: fact.recordId,
    title,
    version: fact.version,
    body: null,
    fields: Object.fromEntries(fields.map((k) => [k, fact.fields[k]])),
    files: await selectedEvidence(c, evidence, attachments),
  }
}
export async function preparePublication(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  input: PublicationSelection,
) {
  const targetName = await destination(c, owner, input.target)
  const source = await loadSource(ctx, c, owner, input)
  const content: PublicationContent = {
    body: source.body,
    fields: source.fields,
    files: source.files.map(({ id, title, bytes, digest }) => ({ id, title, bytes, digest })),
  }
  const digest = sha256(
    canonicalJson({
      source: input.source,
      target: input.target,
      targetName,
      title: source.title,
      version: source.version,
      content,
    }),
  )
  const preview: PublicationPreview = {
    title: source.title,
    version: source.version,
    targetName,
    digest,
    content,
  }
  return {
    preview,
    origin: source.origin,
    objects: source.files.map((f): FileRef => ({
      id: f.storedId,
      bytes: f.bytes,
      digest: f.digest,
    })),
  }
}
