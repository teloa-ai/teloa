import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  PublicationCommand,
  PublicationDetail,
  PublicationFile,
  PublicationFilters,
  PublicationPage,
  PublicationReceipt,
  PublicationRow,
  PublicationSource,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { preparePublication } from './sources.ts'

const columns = `p.id,p.title,p.version,p.source->>'kind' AS "sourceKind",
 jsonb_build_object('kind',CASE WHEN p.team_id IS NULL THEN 'project' ELSE 'team' END,'id',coalesce(p.team_id,p.project_id)) AS target,
 p.target_name AS "targetName",p.digest,p.published_at AS "publishedAt",p.withdrawn_at AS "withdrawnAt"`
const fileColumns = 'id,title,bytes::float8 AS bytes,digest'
const signature = (value: unknown) => sha256(canonicalJson(value))
type Operation = 'publish' | 'withdraw'
async function lockPublicationRequest(
  c: PoolClient,
  owner: TeamScope,
  requestId: string,
  kind: Operation,
) {
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,$2))', [
    owner.workspace.id + requestId,
    kind === 'publish' ? 914 : 915,
  ])
}
export class ArtifactPublications {
  constructor(private readonly ctx: Context) {}
  async receipt(
    c: PoolClient,
    owner: TeamScope,
    kind: Operation,
    requestId: string,
    proof: string,
  ): Promise<PublicationReceipt> {
    // A lookup that races a committing command must read the result after the writer releases the same lock.
    await lockPublicationRequest(c, owner, requestId, kind)
    const query =
      kind === 'publish'
        ? 'SELECT id,digest,signature FROM artifact_publications WHERE workspace_id=$1 AND owner_id=$2 AND request_id=$3'
        : `SELECT p.id,p.digest,w.signature FROM artifact_withdrawals w JOIN artifact_publications p ON p.id=w.id AND p.workspace_id=w.workspace_id
           WHERE w.workspace_id=$1 AND p.owner_id=$2 AND w.request_id=$3`
    const row = (
      await c.query<{ id: string; digest: string; signature: string }>(query, [
        owner.workspace.id,
        owner.userId,
        requestId,
      ])
    ).rows[0]
    if (!row) return { state: 'missing' }
    if (row.signature !== proof) throw new HttpError(409, 'publication_request_changed')
    return { state: 'received', id: row.id, digest: row.digest }
  }
  async publish(c: PoolClient, owner: TeamScope, input: PublicationCommand) {
    const { requestId, digest, ...selection } = input
    const proof = signature({ ...selection, digest })
    await lockPublicationRequest(c, owner, requestId, 'publish')
    const existing = (
      await c.query<{ id: string; signature: string }>(
        'SELECT id,signature FROM artifact_publications WHERE workspace_id=$1 AND owner_id=$2 AND request_id=$3',
        [owner.workspace.id, owner.userId, requestId],
      )
    ).rows[0]
    if (existing) {
      if (existing.signature !== proof) throw new HttpError(409, 'publication_request_changed')
      return { id: existing.id, digest }
    }
    const { preview, origin, objects } = await preparePublication(this.ctx, c, owner, selection)
    if (preview.digest !== digest) throw new HttpError(409, 'publication_preview_changed')
    const id = randomUUID(),
      target = selection.target
    await c.query(
      `INSERT INTO artifact_publications(id,workspace_id,owner_id,request_id,signature,source,source_key,version,title,
      team_id,project_id,target_name,digest,body,fields) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        id,
        owner.workspace.id,
        owner.userId,
        requestId,
        proof,
        selection.source,
        origin,
        preview.version,
        preview.title,
        target.kind === 'team' ? target.id : null,
        target.kind === 'project' ? target.id : null,
        preview.targetName,
        digest,
        preview.content.body,
        preview.content.fields,
      ],
    )
    for (const [order, file] of preview.content.files.entries()) {
      const ref = objects[order]!
      await this.ctx.files.content.verify(ref)
      await c.query(
        'INSERT INTO artifact_publication_files(id,publication_id,ordinal,stored_id,title,bytes,digest) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [randomUUID(), id, order, ref.id, file.title, file.bytes, file.digest],
      )
    }
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
    return { id, digest }
  }
  async list(
    c: PoolClient,
    owner: TeamScope,
    filters: PublicationFilters,
  ): Promise<PublicationPage> {
    const { query, state, kind, target, source, origin, before, asEmployee } = filters
    const result = await c.query<PublicationRow>(
      `SELECT ` +
        columns +
        ` FROM artifact_publications p
      WHERE p.workspace_id=$1 AND p.owner_id=$2 AND ($3::uuid IS NULL OR (p.withdrawn_at IS NULL AND EXISTS(
        SELECT 1 FROM team_employees e JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=p.workspace_id WHERE e.id=$3 AND e.status='active'
        AND (t.id=p.team_id OR EXISTS(SELECT 1 FROM project_members m WHERE m.project_id=p.project_id AND m.employee_id=e.id)))))
      AND ($4::text IS NULL OR position(lower($4) in lower(p.title))>0)
      AND ($5::text IS NULL OR (p.withdrawn_at IS NULL)=($5='available'))
      AND ($6::text IS NULL OR (p.team_id IS NOT NULL)=($6='team'))
      AND ($7::uuid IS NULL OR coalesce(p.team_id,p.project_id)=$7)
      AND ($8::text IS NULL OR p.source->>'kind'=$8 OR ($8='artifact' AND p.source->>'kind' IN ('report','file'))) AND ($9::uuid IS NULL OR p.source_key=$9)
      AND ($10::uuid IS NULL OR (p.published_at,p.id)<(SELECT q.published_at,q.id FROM artifact_publications q WHERE q.id=$10 AND q.workspace_id=$1 AND q.owner_id=$2))
      ORDER BY p.published_at DESC,p.id DESC LIMIT 51`,
      [
        owner.workspace.id,
        owner.userId,
        asEmployee ?? null,
        query ?? null,
        state ?? null,
        kind ?? null,
        target ?? null,
        source ?? null,
        origin ?? null,
        before ?? null,
      ],
    )
    const items = result.rows.slice(0, 50)
    return { items, next: result.rows.length > 50 ? items.at(-1)!.id : null }
  }
  private async scope(
    c: PoolClient,
    owner: TeamScope,
    id: string,
    employee: string | null,
    write = false,
  ) {
    const row = (
      await c.query<
        PublicationRow & {
          source: PublicationSource
          body: string | null
          fields: Record<string, unknown>
          withdrawalReason: string | null
        }
      >(
        'SELECT ' +
          columns +
          ',p.body,p.fields,p.source,p.withdrawal_reason AS "withdrawalReason" FROM artifact_publications p WHERE p.id::text=$1 AND p.workspace_id=$2 AND p.owner_id=$3 FOR ' +
          (write ? 'UPDATE' : 'SHARE'),
        [id, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'publication_not_found')
    if (employee !== null) {
      if (row.target.kind === 'project')
        await this.ctx.projectAssignments.requireMember(c, owner, row.target.id, employee)
      else {
        const active = await c.query(
          "SELECT 1 FROM team_employees e JOIN visible_teams t ON t.id=e.team_id WHERE t.id=$1 AND t.workspace_id=$2 AND e.id::text=$3 AND e.status='active' FOR SHARE OF e,t",
          [row.target.id, owner.workspace.id, employee],
        )
        if (!active.rowCount) throw new HttpError(404, 'publication_not_found')
      }
      if (row.withdrawnAt) throw new HttpError(410, 'publication_withdrawn')
    }
    return row
  }
  async detail(
    c: PoolClient,
    owner: TeamScope,
    id: string,
    employee: string | null,
  ): Promise<PublicationDetail> {
    const { body, fields, source, ...row } = await this.scope(c, owner, id, employee)
    const content = row.withdrawnAt
      ? null
      : {
          body,
          fields,
          files: (
            await c.query<PublicationFile>(
              'SELECT ' +
                fileColumns +
                ' FROM artifact_publication_files WHERE publication_id=$1 ORDER BY ordinal',
              [row.id],
            )
          ).rows,
        }
    return { ...row, source: employee ? null : source, content }
  }
  async file(c: PoolClient, owner: TeamScope, id: string, file: string, employee: string | null) {
    const row = await this.scope(c, owner, id, employee)
    if (row.withdrawnAt) throw new HttpError(410, 'publication_withdrawn')
    const ref = (
      await c.query<{ id: string; bytes: number; digest: string; title: string }>(
        'SELECT stored_id AS id,bytes::float8 AS bytes,digest,title FROM artifact_publication_files WHERE id::text=$1 AND publication_id=$2',
        [file, row.id],
      )
    ).rows[0]
    if (!ref) throw new HttpError(404, 'publication_file_not_found')
    return { ...ref, stream: await this.ctx.files.content.verifiedStream(ref) }
  }
  async withdraw(
    c: PoolClient,
    owner: TeamScope,
    id: string,
    request: string,
    digest: string,
    reason: string,
  ) {
    await lockPublicationRequest(c, owner, request, 'withdraw')
    const row = await this.scope(c, owner, id, null, true)
    const proof = signature({ id, digest, reason })
    const prior = (
      await c.query<{ signature: string }>(
        'SELECT signature FROM artifact_withdrawals WHERE workspace_id=$1 AND request_id=$2',
        [owner.workspace.id, request],
      )
    ).rows[0]
    if (prior) {
      if (prior.signature !== proof) throw new HttpError(409, 'publication_request_changed')
      return { id, digest }
    }
    if (row.digest !== digest || row.withdrawnAt)
      throw new HttpError(409, 'publication_withdrawal_changed')
    await c.query(
      "UPDATE artifact_publications SET withdrawn_at=clock_timestamp(),withdrawal_reason=NULLIF($2,'') WHERE id=$1",
      [id, reason],
    )
    await c.query(
      'INSERT INTO artifact_withdrawals(workspace_id,request_id,id,signature)VALUES($1,$2,$3,$4)',
      [owner.workspace.id, request, id, proof],
    )
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
    return { id, digest }
  }
}
