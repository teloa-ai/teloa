import type { Context } from 'cordis'
import {
  confirmPublication,
  previewPublication,
  publicationFilters,
  publicationReceiptLookup,
  withdrawPublication,
  type PublicationTarget,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { sendEvidence } from '../evidence/index.ts'
import { ArtifactPublications } from './store.ts'
import { mountPublicationRules } from './rule-routes.ts'
import { preparePublication } from './sources.ts'
export { availablePublishedArtifacts, ownedProjectArtifactCopies } from './visibility.ts'

declare module 'cordis' {
  interface Context {
    publicationReads: Pick<ArtifactPublications, 'detail' | 'file'>
  }
}

export const publicationsPlugin = {
  inject: [
    'http',
    'identity',
    'database',
    'files',
    'workDeliveries',
    'businessRecords',
    'recordVisibility',
    'evidence',
    'projectAssignments',
  ],
  apply(ctx: Context) {
    const publications = new ArtifactPublications(ctx)
    ctx.set('publicationReads', publications)
    mountPublicationRules(ctx, publications)
    const root = '/api/publications'
    async function ownerOf(request: Parameters<typeof ctx.identity.require>[0], url: URL) {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      return owner
    }
    ctx.http.route(
      ctx,
      'GET',
      root + '/receipts/:kind/:requestId',
      async ({ request, params, url }) => {
        const owner = await ownerOf(request, url)
        const lookup = publicationReceiptLookup.safeParse({
          ...Object.fromEntries(url.searchParams),
          kind: params.kind,
          requestId: params.requestId,
        })
        if (!lookup.success) throw new HttpError(422, 'invalid_publication_receipt_query')
        const { kind, requestId, proof } = lookup.data
        return ctx.database.transaction((c) =>
          publications.receipt(c, owner, kind, requestId, proof),
        )
      },
    )
    ctx.http.route(ctx, 'GET', root + '/targets', async ({ request, url }) => {
      const owner = await ownerOf(request, url)
      const { rows } = await ctx.database.pool.query<PublicationTarget & { name: string }>(
        `SELECT 'team' AS kind,t.id,t.name FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id WHERE w.id=$1 AND w.owner_id=$2 AND NOT t.is_example AND t.archived_at IS NULL
        UNION ALL SELECT 'project',p.id,p.title FROM projects p WHERE p.workspace_id=$1 AND p.owner_id=$2 AND p.state<>'archived' ORDER BY name,id`,
        [owner.workspace.id, owner.userId],
      )
      return { items: rows }
    })
    ctx.http.route(ctx, 'POST', root + '/preview', async ({ request, url }) => {
      const owner = await ownerOf(request, url),
        input = previewPublication.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_publication')
      return ctx.database.transaction(
        async (c) => (await preparePublication(ctx, c, owner, input.data)).preview,
      )
    })
    ctx.http.route(ctx, 'POST', root, async ({ request, url }) => {
      const owner = await ownerOf(request, url),
        input = confirmPublication.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_publication')
      return ctx.database.transaction((c) => publications.publish(c, owner, input.data))
    })
    ctx.http.route(ctx, 'GET', root, async ({ request, url }) => {
      const owner = await ctx.identity.require(request),
        filters = publicationFilters.safeParse(Object.fromEntries(url.searchParams))
      if (!filters.success || (filters.data.asEmployee && filters.data.origin))
        throw new HttpError(422, 'invalid_publication_filters')
      return ctx.database.transaction((c) => publications.list(c, owner, filters.data))
    })
    ctx.http.route(ctx, 'GET', root + '/:id', async ({ request, url, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        publications.detail(c, owner, params.id!, url.searchParams.get('asEmployee')),
      )
    })
    ctx.http.route(
      ctx,
      'GET',
      root + '/:id/files/:file',
      async ({ request, url, response, params }) => {
        const owner = await ctx.identity.require(request)
        const file = await ctx.database.transaction((c) =>
          publications.file(c, owner, params.id!, params.file!, url.searchParams.get('asEmployee')),
        )
        await sendEvidence(response, file)
      },
    )
    ctx.http.route(ctx, 'POST', root + '/:id/withdraw', async ({ request, params, url }) => {
      const owner = await ownerOf(request, url),
        input = withdrawPublication.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_publication_withdrawal')
      return ctx.database.transaction((c) =>
        publications.withdraw(
          c,
          owner,
          params.id!,
          input.data.requestId,
          input.data.digest,
          input.data.reason,
        ),
      )
    })
  },
}
