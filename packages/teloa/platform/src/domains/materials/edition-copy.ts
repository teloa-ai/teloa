import type { PoolClient } from 'pg'
import { materialCopyLookup, type CreateMaterial, type MaterialSource } from '@teloa/protocol'
import type { Context } from 'cordis'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { MaterialStore } from './store.ts'

type CopyOrigin = Extract<CreateMaterial['source'], { kind: 'edition-copy' }>

export async function originalEdition(
  c: PoolClient,
  store: MaterialStore,
  owner: TeamScope,
  source: CopyOrigin,
  format: CreateMaterial['format'],
): Promise<Extract<MaterialSource, { kind: 'edition-copy' }>> {
  const doc = await store.document(c, owner, source.documentId)
  const original = await store.version(c, doc.id, source.version)
  if (original.teamId) throw new HttpError(404, 'original_material_not_found')
  if (original.digest !== source.digest || original.format !== format)
    throw new HttpError(409, 'material_copy_origin_changed')
  await store.content(original)
  let location: string | undefined
  if (doc.source.kind === 'tracked-markdown') {
    const file = await c.query<{ path: string }>(
      'SELECT path FROM material_file_sources WHERE document_id=$1',
      [doc.id],
    )
    location = file.rows[0]?.path
  } else if (doc.source.kind === 'file-import') location = doc.source.name
  return {
    ...source,
    title: original.title,
    bytes: original.bytes,
    ...(location ? { location } : {}),
  }
}

export function registerCopyReceipt(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/api/materials/copies/:requestId',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = materialCopyLookup.safeParse({
        ...Object.fromEntries(url.searchParams),
        requestId: params.requestId,
      })
      if (!input.success) throw new HttpError(422, 'invalid_material_copy_receipt')
      const { requestId, proof } = input.data
      return ctx.database.transaction(async (c) => {
        const result = await c.query<{ proof: string; documentId: string; version: number | null }>(
          'SELECT input_digest AS proof,document_id AS "documentId",version FROM material_write_requests WHERE workspace_id=$1 AND request_id=$2 FOR SHARE',
          [owner.workspace.id, requestId],
        )
        const receipt = result.rows[0]
        if (!receipt) return { state: 'missing' }
        if (receipt.proof !== proof) throw new HttpError(409, 'material_request_changed')
        if (receipt.version === null) return { state: 'missing' }
        const saved = await c.query<{ digest: string }>(
          `SELECT v.digest FROM material_documents d JOIN material_versions v ON v.document_id=d.id
        WHERE d.id=$1 AND d.workspace_id=$2 AND d.owner_id=$3 AND d.source->>'kind'='edition-copy' AND v.version=1`,
          [receipt.documentId, owner.workspace.id, owner.userId],
        )
        if (!saved.rows[0] || receipt.version !== 1)
          throw new HttpError(404, 'material_copy_not_found')
        return {
          state: 'received',
          documentId: receipt.documentId,
          version: 1,
          digest: saved.rows[0].digest,
        }
      })
    },
  )
}
