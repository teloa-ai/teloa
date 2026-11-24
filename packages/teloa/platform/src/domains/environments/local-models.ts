import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  defaultOllamaOrigin,
  installedModelName,
  modelSourceEdit,
  ollamaOrigin,
  type LocalModelSource,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { workspaceTarget } from './selection.ts'

const query = z.strictObject({
  revision: z
    .string()
    .regex(/^(?:0|[1-9][0-9]{0,9})$/u)
    .transform(Number),
  after: installedModelName.optional(),
})
async function sourceFor(client: PoolClient, owner: TeamScope, environment: string, edit = false) {
  const { nodeId } = await workspaceTarget(
    client,
    owner,
    environment,
    false,
    edit ? 'update' : 'share',
  )
  const row = (
    await client.query<{ origin: string | null; revision: number }>(
      'SELECT local_model_origin AS origin,local_model_revision AS revision FROM node_bindings WHERE node_id=$1',
      [nodeId],
    )
  ).rows[0]!
  const source: LocalModelSource = {
    address: row.origin ?? defaultOllamaOrigin,
    custom: row.origin !== null,
    revision: row.revision,
  }
  return { nodeId, source }
}
export function mountLocalModels(ctx: Context) {
  const path = '/api/environments/:id/local-model-source'
  ctx.http.route(ctx, 'GET', path, async ({ request, params }) => {
    const owner = await ctx.identity.require(request)
    return ctx.database.transaction(async (c) => (await sourceFor(c, owner, params.id!)).source)
  })
  ctx.http.route(ctx, 'PUT', path, async ({ request, params }) => {
    const owner = await ctx.identity.require(request)
    const input = modelSourceEdit.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_model_address')
    const { expectedRevision, address } = input.data
    const normalized = address === null ? null : ollamaOrigin(address)
    return ctx.database.transaction(async (c) => {
      const { nodeId, source } = await sourceFor(c, owner, params.id!, true)
      const same =
        source.address === (normalized ?? defaultOllamaOrigin) &&
        source.custom === (normalized !== null)
      if (
        same &&
        (source.revision === expectedRevision || source.revision === expectedRevision + 1)
      )
        return source
      if (source.revision !== expectedRevision) throw new HttpError(409, 'model_source_changed')
      await c.query(
        'UPDATE node_bindings SET local_model_origin=$2,local_model_revision=local_model_revision+1 WHERE node_id=$1',
        [nodeId, normalized],
      )
      return {
        address: normalized ?? defaultOllamaOrigin,
        custom: normalized !== null,
        revision: expectedRevision + 1,
      } satisfies LocalModelSource
    })
  })
  ctx.http.route(
    ctx,
    'GET',
    '/api/environments/:id/local-models',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        input = query.safeParse(Object.fromEntries(url.searchParams))
      if (!input.success) throw new HttpError(422, 'invalid_model_query')
      const current = () => ctx.database.transaction((c) => sourceFor(c, owner, params.id!))
      const { nodeId, source } = await current()
      if (input.data.revision !== source.revision) throw new HttpError(409, 'model_source_changed')
      const page = await ctx.nodes.readLocalModels(nodeId, {
        address: source.address,
        after: input.data.after ?? null,
      })
      const latest = await current()
      if (latest.nodeId !== nodeId || latest.source.revision !== source.revision)
        throw new HttpError(409, 'model_source_changed')
      return page
    },
  )
}
