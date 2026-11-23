import type { Context } from 'cordis'
import { z } from 'zod'
import {
  workspaceSearchKinds,
  workspaceSearchQuery,
  type WorkspaceSearchKind,
  type WorkspaceSearchObject,
  type WorkspaceSearchPage,
  type WorkspaceSearchQuery,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../../http/index.ts'
import type { TeamScope } from '../../teams/index.ts'
import { catalogObjects } from './catalog.ts'
import { objects } from './objects.ts'

const bookmark = z.strictObject({
  scope: z.hash('sha256'),
  rank: z.int().positive(),
  title: z.string(),
  key: z.string(),
})
type Hit = WorkspaceSearchPage['items'][number]
type Ranked = { item: Hit; sortTitle: string; rank: number }

async function search(
  ctx: Context,
  owner: TeamScope,
  input: WorkspaceSearchQuery,
): Promise<WorkspaceSearchPage> {
  const scope = sha256(
    canonicalJson([owner.workspace.id, owner.userId, input.q, input.category, input.locale]),
  )
  let after: z.infer<typeof bookmark> | undefined
  if (input.cursor) {
    try {
      after = bookmark.parse(JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')))
    } catch {
      throw new HttpError(400, 'invalid_workspace_search_cursor')
    }
    if (after.scope !== scope) throw new HttpError(400, 'invalid_workspace_search_cursor')
  }
  const unavailable: WorkspaceSearchPage['unavailable'] = []
  const [market, applications] = await Promise.allSettled([
    ctx.teamCatalog
      ? catalogObjects(ctx.teamCatalog, input.locale)
      : Promise.reject(Error('catalog_unavailable')),
    ctx.teamAccess
      ? ctx.teamAccess.searchableApplications(owner, input.q)
      : Promise.reject(Error('applications_unavailable')),
  ])
  const attached: WorkspaceSearchObject[] = []
  if (market.status === 'fulfilled') attached.push(...market.value)
  else unavailable.push('market')
  if (applications.status === 'fulfilled') {
    for (const app of applications.value)
      attached.push({
        kind: 'capability',
        id: app.id,
        title: app.title,
        description: app.teamName,
        teamId: app.teamId,
        version: null,
        source: null,
        variant: 'application',
      })
  } else unavailable.push('capability')
  const result = await ctx.database.pool.query<{
    counts: Partial<Record<WorkspaceSearchKind, number>>
    rows: Ranked[]
  }>(
    objects +
      `, matched AS MATERIALIZED (
      SELECT kind,id,title,left(description,180) AS description,"teamId",version,source,variant,
        jsonb_build_array(kind,id,"teamId",source,version)::text AS key, lower(title) COLLATE "C" AS "sortTitle",
        array_position($5::text[],kind) + CASE WHEN $4<>'' AND lower($4) IN(lower(title),lower(id)) THEN 0 ELSE 10 END AS rank
      FROM objects WHERE $4='' OR strpos(lower(concat_ws(' ',title,id,description,extra)),lower($4))>0
    ), page AS (
      SELECT * FROM matched WHERE ($6='all' OR kind=$6 OR ($6='resource' AND kind IN ('market','capability'))) AND
       ($7::int IS NULL OR (rank,"sortTitle",key COLLATE "C")>($7,$8 COLLATE "C",$9 COLLATE "C"))
      ORDER BY rank,"sortTitle",key COLLATE "C" LIMIT $10
    ) SELECT coalesce((SELECT jsonb_object_agg(kind,n) FROM (SELECT kind,count(*)::int AS n FROM matched GROUP BY kind) totals),'{}') AS counts,
      coalesce((SELECT jsonb_agg(jsonb_build_object('item',to_jsonb(page)-'rank'-'sortTitle','rank',rank,'sortTitle',"sortTitle")
        ORDER BY rank,"sortTitle",key COLLATE "C") FROM page),'[]') AS rows`,
    [
      owner.workspace.id,
      owner.userId,
      JSON.stringify(attached),
      input.q,
      workspaceSearchKinds,
      input.category,
      after?.rank ?? null,
      after?.title ?? null,
      after?.key ?? null,
      input.limit + 1,
    ],
  )
  const { counts, rows } = result.rows[0]!,
    page = rows.slice(0, input.limit),
    last = page.at(-1)
  return {
    counts: Object.fromEntries(
      workspaceSearchKinds.map((kind) => [kind, counts[kind] ?? 0]),
    ) as Record<WorkspaceSearchKind, number>,
    items: page.map((row) => row.item),
    unavailable,
    next:
      rows.length > input.limit && last
        ? Buffer.from(
            JSON.stringify({ scope, rank: last.rank, title: last.sortTitle, key: last.item.key }),
          ).toString('base64url')
        : null,
  }
}

export const workspaceSearchPlugin = {
  inject: {
    http: { required: true },
    identity: { required: true },
    database: { required: true },
    teamCatalog: { required: false },
    teamAccess: { required: false },
  },
  apply(ctx: Context) {
    ctx.http.route(ctx, 'GET', '/api/work/search', async ({ request, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = workspaceSearchQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!input.success) throw new HttpError(400, 'invalid_workspace_search_query')
      return search(ctx, owner, input.data)
    })
  },
}
