import type { Context } from 'cordis'
import { z } from 'zod'
import type { CredentialConnection } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

const pageQuery = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(50),
})

/** This projection reads binding metadata only, including references that need repair after revocation. */
export function registerCredentialConnections(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/api/credentials/:id/connections',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      const q = pageQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!q.success) throw new HttpError(400, 'invalid_credential_connections_query')
      const { cursor, limit } = q.data
      const { rows } = await ctx.database.pool.query<{
        visible: boolean
        cursorValid: boolean
        total: number
        items: CredentialConnection[]
      }>(
        `WITH credential AS (
         SELECT c.id,c.team_id,c.workspace_id FROM bindable_credentials c
         JOIN workspaces w ON w.id=c.workspace_id
         LEFT JOIN visible_teams t ON t.id=c.team_id AND t.workspace_id=w.id
         WHERE c.id::text=$1 AND w.id=$2 AND w.owner_id=$3 AND (c.team_id IS NULL OR t.id IS NOT NULL)
       ), refs AS (
         SELECT a.id,a.name,a.kind,a.workspace_id,CASE WHEN t.id IS NOT NULL THEN jsonb_build_object('id',t.id,'name',t.name) END AS team
         FROM credential c JOIN team_accounts a ON a.workspace_id=c.workspace_id
           AND a.settings->'secret'->>'mode'='platform' AND a.settings->'secret'->>'credentialId'=c.id::text
           AND (c.team_id IS NULL OR c.team_id=a.team_id)
         LEFT JOIN visible_teams t ON t.id=a.team_id AND t.workspace_id=a.workspace_id
         WHERE a.team_id IS NULL OR t.id IS NOT NULL
       ), page AS (
         SELECT * FROM refs WHERE ($4::uuid IS NULL OR id>$4) ORDER BY id LIMIT $5
       ) SELECT EXISTS(SELECT 1 FROM credential) AS visible,
         ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM refs WHERE id=$4)) AS "cursorValid",
         (SELECT count(*)::int FROM refs) AS total,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'kind',p.kind,'team',p.team,
           'resourceCount',(SELECT count(DISTINCT b.resource_id)::int FROM team_resource_bindings b
           JOIN team_resources r ON r.id=b.resource_id JOIN visible_teams t ON t.id=r.team_id AND t.workspace_id=p.workspace_id
           WHERE b.account_id=p.id)) ORDER BY p.id) FROM page p),'[]'::jsonb) AS items`,
        [params.id, owner.workspace.id, owner.userId, cursor ?? null, limit + 1],
      )
      const row = rows[0]!
      if (!row.visible) throw new HttpError(404, 'credential_not_found')
      if (!row.cursorValid) throw new HttpError(400, 'invalid_credential_connections_cursor')
      const items = row.items.slice(0, limit)
      return { items, total: row.total, next: row.items.length > limit ? items.at(-1)!.id : null }
    },
  )
}
