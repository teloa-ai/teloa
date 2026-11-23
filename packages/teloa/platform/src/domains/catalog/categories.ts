import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  applyMarketCategoryChanges,
  defaultMarketCategoryConfiguration,
  marketCategoryMutation,
  type MarketCategoryConfiguration,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

async function read(client: PoolClient, owner: TeamScope) {
  const result = await client.query<{ configuration: MarketCategoryConfiguration | null }>(
    `SELECT c.configuration FROM workspaces w LEFT JOIN workspace_market_categories c ON w.id=c.workspace_id
      WHERE w.id=$1 AND w.owner_id=$2`,
    [owner.workspace.id, owner.userId],
  )
  if (!result.rowCount) throw new HttpError(404, 'workspace_missing')
  return result.rows[0]!.configuration ?? defaultMarketCategoryConfiguration()
}

export function registerMarketCategories(ctx: Context) {
  const path = '/api/settings/market-categories'
  ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
    return ctx.database.transaction((client) => read(client, owner))
  })
  ctx.http.route(ctx, 'PUT', path, async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
    const parsed = marketCategoryMutation.safeParse(await jsonBody(request))
    if (!parsed.success) throw new HttpError(422, 'invalid_market_categories')
    const { requestId, expectedRevision, changes } = parsed.data,
      workspace = owner.workspace.id
    const signature = sha256(canonicalJson({ expectedRevision, changes }))
    return ctx.database.transaction(async (client) => {
      const locked = await client.query(
        'SELECT id FROM workspaces WHERE id=$1 AND owner_id=$2 FOR NO KEY UPDATE',
        [workspace, owner.userId],
      )
      if (!locked.rowCount) throw new HttpError(404, 'workspace_missing')
      const prior = (
        await client.query<{ signature: string; revision: number }>(
          'SELECT signature,revision FROM market_category_changes WHERE workspace_id=$1 AND request_id=$2',
          [workspace, requestId],
        )
      ).rows[0]
      if (prior) {
        if (prior.signature !== signature)
          throw new HttpError(409, 'market_category_request_changed')
        return { revision: prior.revision }
      }
      const current = await read(client, owner)
      if (current.revision !== expectedRevision)
        throw new HttpError(409, 'market_categories_changed')
      const next = applyMarketCategoryChanges(current, changes)
      if (!next.success) throw new HttpError(422, 'invalid_market_categories')
      await client.query(
        `INSERT INTO workspace_market_categories(workspace_id,configuration) VALUES($1,$2)
        ON CONFLICT(workspace_id) DO UPDATE SET configuration=EXCLUDED.configuration`,
        [workspace, next.data],
      )
      const { revision } = next.data
      await client.query(
        'INSERT INTO market_category_changes(workspace_id,request_id,signature,revision) VALUES($1,$2,$3,$4)',
        [workspace, requestId, signature, revision],
      )
      await appendWorkbenchChange(client, workspace, { kind: 'marketCategoriesChanged' })
      return { revision }
    })
  })
}
