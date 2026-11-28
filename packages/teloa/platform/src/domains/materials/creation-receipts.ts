import type { Context } from 'cordis'
import { materialCreationLookup } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

export function registerMaterialCreationReceipts(ctx: Context) {
  const paths = {
    copy: '/api/materials/copies/:requestId',
    message: '/api/material-library/from-message/requests/:requestId',
  } as const
  for (const kind of ['copy', 'message'] as const) {
    ctx.http.route(ctx, 'GET', paths[kind], async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (
        url.searchParams.has('asEmployee') ||
        (kind === 'message' && (url.searchParams.has('employee') || url.searchParams.has('team')))
      )
        throw new HttpError(403, 'owner_required')
      const input = materialCreationLookup.safeParse({
        ...Object.fromEntries(url.searchParams),
        requestId: params.requestId,
      })
      if (!input.success) throw new HttpError(422, 'invalid_material_' + kind + '_receipt')
      const { requestId, proof } = input.data
      const identity = kind === 'message' ? { requestId, proof } : {}
      return ctx.database.transaction(async (c) => {
        const result = await c.query<{ proof: string; documentId: string; version: number | null }>(
          'SELECT input_digest AS proof, document_id AS "documentId", version FROM material_write_requests WHERE workspace_id=$1 AND request_id=$2 FOR SHARE',
          [owner.workspace.id, requestId],
        )
        const receipt = result.rows[0]
        if (receipt && receipt.proof !== proof) throw new HttpError(409, 'material_request_changed')
        if (!receipt || receipt.version === null) return { state: 'missing', ...identity }
        const saved = await c.query<{ digest: string }>(
          `SELECT v.digest FROM material_documents d JOIN material_versions v ON v.document_id=d.id
           WHERE d.id=$1 AND d.workspace_id=$2 AND d.owner_id=$3 AND v.version=1
             AND d.source->>'kind'=$4 AND ($4 <> 'authored' OR d.source ? 'message')`,
          [
            receipt.documentId,
            owner.workspace.id,
            owner.userId,
            kind === 'copy' ? 'edition-copy' : 'authored',
          ],
        )
        if (!saved.rows[0] || receipt.version !== 1)
          throw new HttpError(404, 'material_' + kind + '_not_found')
        return {
          state: 'received',
          ...identity,
          documentId: receipt.documentId,
          version: 1,
          digest: saved.rows[0].digest,
        }
      })
    })
  }
}
