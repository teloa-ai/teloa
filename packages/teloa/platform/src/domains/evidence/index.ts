import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  evidenceSubmission,
  type BusinessEvidence,
  type EvidenceSubmission,
  type RecordEvidencePage,
} from '@teloa/protocol'
import { canonicalJson, contentDigest, sha256, type FileRef } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireTeam, type TeamScope } from '../teams/index.ts'

const columns =
  'e.id,e.team_id AS "teamId",e.record_id AS "recordId",e.record_version_id AS "recordVersionId",e.title,e.bytes::int,e.digest,e.created_at AS "createdAt"'
type Evidence = {
  id: string
  teamId: string
  recordId: string
  recordVersionId: string
  title: string
  bytes: number
  digest: string
  createdAt: Date
}
export class EvidenceStore {
  private readonly ctx: Context
  constructor(ctx: Context) {
    this.ctx = ctx
  }
  private async scope(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    record: string,
    version: string,
    audience: string | null,
  ) {
    await requireTeam(client, owner, team)
    const row = (
      await client.query<{ source_id: string | null; record_type_id: string }>(
        'SELECT r.source_id,r.record_type_id FROM business_record_index r JOIN business_record_versions v ON v.record_id=r.id WHERE r.id::text=$1 AND v.id::text=$2 AND r.team_id=$3',
        [record, version, team],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'record_version_missing')
    await this.ctx.recordVisibility.require(
      client,
      owner,
      team,
      audience,
      row.record_type_id,
      row.source_id,
      true,
    )
  }
  async list(
    owner: TeamScope,
    team: string,
    record: string,
    version: string,
    employee: string | null,
  ): Promise<RecordEvidencePage> {
    return this.ctx.database.transaction(async (client) => {
      await this.scope(client, owner, team, record, version, employee)
      const { rows } = await client.query<Evidence>(
        'SELECT ' +
          columns +
          ' FROM business_evidence e WHERE e.record_version_id=$1 AND e.complete ORDER BY e.created_at,e.id',
        [version],
      )
      return {
        teamId: team,
        recordId: record,
        recordVersionId: version,
        employeeId: employee,
        evidence: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
      }
    })
  }
  async verifyReference(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    record: string | null,
    ref: { id: string; recordVersionId: string; digest: string },
    employee: string | null,
  ) {
    if (record === null) {
      const target = await client.query<{ record_id: string }>(
        'SELECT record_id FROM business_evidence WHERE team_id=$1 AND id=$2 AND record_version_id=$3 AND complete',
        [team, ref.id, ref.recordVersionId],
      )
      if (!target.rows[0]) throw new HttpError(404, 'report_evidence_missing')
      record = target.rows[0].record_id
    }
    await this.scope(client, owner, team, record, ref.recordVersionId, employee)
    const result = await client.query<Evidence>(
      'SELECT ' +
        columns +
        ' FROM business_evidence e WHERE e.id=$1 AND e.team_id=$2 AND e.record_id=$3 AND e.record_version_id=$4 AND e.digest=$5 AND e.complete FOR SHARE',
      [ref.id, team, record, ref.recordVersionId, ref.digest],
    )
    const item = result.rows[0]
    if (!item) throw new HttpError(404, 'report_evidence_missing')
    return { ...item, createdAt: item.createdAt.toISOString() } satisfies BusinessEvidence
  }
  async forEmployeeTurn(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    record: string,
    version: string,
    employee: string,
  ) {
    await this.scope(client, owner, team, record, version, employee)
    const rows = await client.query<Evidence & { stored_id: string; is_excerpt: boolean }>(
      'SELECT ' +
        columns +
        ',e.stored_id,(e.attachment_id IS NULL) AS is_excerpt FROM business_evidence e WHERE e.team_id=$1 AND e.record_id=$2 AND e.record_version_id=$3 AND e.complete ORDER BY e.created_at,e.id LIMIT 64',
      [team, record, version],
    )
    // Include verified short excerpts. An attachment or a larger item stays identifiable as a reference.
    let remaining = 64 * 1024
    const result = []
    for (const item of rows.rows) {
      const ref = {
        id: item.id,
        recordVersionId: item.recordVersionId,
        digest: item.digest,
        title: item.title,
      }
      if (item.is_excerpt && item.bytes <= Math.min(remaining, 16 * 1024)) {
        const bytes = await this.ctx.files.content.read({
          id: item.stored_id,
          bytes: item.bytes,
          digest: item.digest,
        })
        remaining -= bytes.length
        result.push({ ...ref, excerpt: bytes.toString('utf8') })
      } else result.push(ref)
    }
    return result
  }
  async pin(
    owner: TeamScope,
    team: string,
    record: string,
    version: string,
    input: EvidenceSubmission,
  ) {
    const requestDigest = sha256(canonicalJson({ record, version, input }))
    const excerpt = input.content.kind === 'excerpt' ? Buffer.from(input.content.text) : undefined
    if (excerpt && sha256(excerpt) !== input.digest)
      throw new HttpError(409, 'evidence_digest_mismatch')
    const ctx = this.ctx
    const reserved = await ctx.database.transaction(async (client) => {
      await this.scope(client, owner, team, record, version, null)
      const id = randomUUID()
      let ref: FileRef = { id, bytes: excerpt?.length ?? 0, digest: input.digest }
      if (input.content.kind === 'attachment') {
        ref = (await ctx.files.attachment(owner, input.content.fileId, client)).file
        if (ref.digest !== input.digest) throw new HttpError(409, 'evidence_digest_mismatch')
      }
      const { rows } = await client.query<{ id: string; stored_id: string; input_digest: string }>(
        `INSERT INTO business_evidence(id,team_id,record_id,record_version_id,owner_id,request_id,input_digest,title,stored_id,attachment_id,bytes,digest)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT(team_id,request_id) DO UPDATE SET request_id=EXCLUDED.request_id RETURNING id,stored_id,input_digest`,
        [
          id,
          team,
          record,
          version,
          owner.userId,
          input.requestId,
          requestDigest,
          input.title,
          ref.id,
          input.content.kind === 'attachment' ? ref.id : null,
          ref.bytes,
          ref.digest,
        ],
      )
      const row = rows[0]!
      if (row.input_digest !== requestDigest) throw new HttpError(409, 'evidence_request_changed')
      return { id: row.id, file: { ...ref, id: row.stored_id } }
    })
    // Keep the reservation if writing or verifying fails so the same request can resume.
    return ctx.database.transaction(async (client) => {
      const entry = (
        await client.query<Evidence & { complete: boolean }>(
          'SELECT ' + columns + ',e.complete FROM business_evidence e WHERE e.id=$1 FOR UPDATE',
          [reserved.id],
        )
      ).rows[0]!
      if (!entry.complete) {
        if (excerpt) await ctx.files.content.publish(reserved.file, excerpt)
        await ctx.files.content.verify(reserved.file)
        await client.query('UPDATE business_evidence SET complete=true WHERE id=$1', [entry.id])
      }
      return {
        id: entry.id,
        teamId: entry.teamId,
        recordId: entry.recordId,
        recordVersionId: entry.recordVersionId,
        title: entry.title,
        bytes: entry.bytes,
        digest: entry.digest,
        createdAt: entry.createdAt,
      }
    })
  }
  async open(owner: TeamScope, team: string, id: string, employee: string | null) {
    return this.ctx.database.transaction((client) => this.openIn(client, owner, team, id, employee))
  }
  async openIn(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    id: string,
    employee: string | null,
  ) {
    const file = await this.sourceIn(client, owner, team, id, employee)
    const stream = await this.ctx.files.content.verifiedStream(file)
    return { title: file.title, bytes: file.bytes, digest: file.digest, stream }
  }
  async sourceIn(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    id: string,
    employee: string | null,
  ) {
    await requireTeam(client, owner, team)
    const row = (
      await client.query<Evidence & { stored_id: string }>(
        'SELECT ' +
          columns +
          ',e.stored_id FROM business_evidence e WHERE e.team_id=$1 AND e.id::text=$2 AND e.complete',
        [team, id],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'evidence_missing')
    await this.scope(client, owner, team, row.recordId, row.recordVersionId, employee)
    return { title: row.title, id: row.stored_id, bytes: row.bytes, digest: row.digest }
  }
}
export async function sendEvidence(
  response: ServerResponse,
  result: { title: string; digest: string; bytes: number; stream: Readable },
) {
  try {
    if (response.destroyed) return
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': result.bytes,
      'content-digest': contentDigest(result.digest),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition':
        "attachment; filename*=UTF-8''" + encodeURIComponent(result.title).replace(/'/g, '%27'),
    })
    await pipeline(result.stream, response)
  } finally {
    // The preview can close after the file was verified and before the pipeline owns it.
    result.stream.destroy()
  }
}
declare module 'cordis' {
  interface Context {
    evidence: EvidenceStore
  }
}
export const evidencePlugin = {
  inject: ['database', 'files', 'recordVisibility', 'identity', 'http'],
  apply(ctx: Context) {
    const evidence = new EvidenceStore(ctx)
    ctx.set('evidence', evidence)
    const route = '/api/teams/:team/records/:record/versions/:version/evidence'
    ctx.http.route(ctx, 'GET', route, async ({ request, params, url }) =>
      evidence.list(
        await ctx.identity.require(request),
        params.team!,
        params.record!,
        params.version!,
        url.searchParams.get('asEmployee'),
      ),
    )
    ctx.http.route(ctx, 'POST', route, async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = evidenceSubmission.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_evidence_submission')
      return evidence.pin(owner, params.team!, params.record!, params.version!, input.data)
    })
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/evidence/:evidence/content',
      async ({ request, response, params, url }) => {
        const result = await evidence.open(
          await ctx.identity.require(request),
          params.team!,
          params.evidence!,
          url.searchParams.get('asEmployee'),
        )
        await sendEvidence(response, result)
      },
    )
  },
}
