import type { Context } from 'cordis'
import {
  captureRetrievalPreparation,
  canonicalJson,
  embeddingProviderIds,
  type EmbeddingProviderId,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../../http/index.ts'
import type { EmbeddingLibrary } from './library.ts'

const path = '/api/settings/retrieval-model'
function providerId(raw: unknown): EmbeddingProviderId {
  const id = embeddingProviderIds.find((value) => value === raw)
  if (!id) throw new HttpError(422, 'invalid_embedding_provider')
  return id
}

export function registerRetrievalModels(ctx: Context, library: EmbeddingLibrary) {
  ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return library.status(
      owner.workspace.id,
      url.searchParams.has('provider') ? providerId(url.searchParams.get('provider')) : undefined,
    )
  })
  ctx.http.route(ctx, 'POST', path + '/prepare', async ({ request, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url),
      body = await jsonBody(request, 32_768)
    const id = providerId(body.provider),
      model = library.provider(id),
      row = model.snapshotRow()
    if (
      !row.preparationDetails ||
      !body.expected ||
      canonicalJson(body.expected) !== canonicalJson(captureRetrievalPreparation(row))
    )
      throw new HttpError(409, 'retrieval_model_changed')
    const source = body.source ?? 'official'
    if (
      (source !== 'official' && source !== 'hf-mirror') ||
      !row.preparationDetails.downloadSources?.some((s) => s.id === source)
    )
      throw new HttpError(422, 'invalid_embedding_source')
    if (
      !['checking', 'downloading', 'loading', 'cancelling', 'ready', 'standby'].includes(
        row.preparation.phase,
      )
    )
      model.prepare({ source })
    return library.status(owner.workspace.id, id)
  })
  ctx.http.route(ctx, 'POST', path + '/cancel', async ({ request, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url),
      body = await jsonBody(request)
    const id = providerId(body.provider)
    await library.provider(id).cancelPreparation()
    return library.status(owner.workspace.id, id)
  })
  ctx.http.route(ctx, 'PUT', path + '/selection', async ({ request, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url),
      body = await jsonBody(request),
      id = providerId(body.provider)
    const row = library.provider(id).snapshotRow()
    if (body.profileHash !== row.profileHash) throw new HttpError(409, 'retrieval_model_changed')
    if (body.keywords === true) {
      await ctx.database.pool.query(
        'DELETE FROM workspace_embedding_models WHERE workspace_id=$1 AND provider=$2 AND profile_hash=$3',
        [owner.workspace.id, id, row.profileHash],
      )
    } else {
      if (body.keywords !== undefined || !['ready', 'standby'].includes(row.preparation.phase))
        throw new HttpError(409, 'retrieval_model_changed')
      await ctx.database.pool.query(
        `INSERT INTO workspace_embedding_models(workspace_id,provider,profile_hash) VALUES($1,$2,$3)
        ON CONFLICT(workspace_id) DO UPDATE SET provider=excluded.provider,profile_hash=excluded.profile_hash`,
        [owner.workspace.id, id, row.profileHash],
      )
      library.schedule(owner.workspace.id, { id, profile: row.profileHash }, true)
    }
    return library.status(owner.workspace.id, id)
  })
}
