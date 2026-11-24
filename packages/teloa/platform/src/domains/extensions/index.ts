import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import type { TeamExtension, TeamExtensionDetail } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

type ExtensionRow = {
  id: string
  team_id: string
  team_name: string
  source: string
  resource_key: string
  version: string
  digest: string
  title: string
  description: string
  artifact: string
  artifact_version: string
  artifact_digest: string
  environment_id: string | null
  node_id: string | null
  origin: 'file' | 'official'
  package_source: string
  package_key: string
  package_version: string
}
const select = `SELECT r.id,t.id AS team_id,t.name AS team_name,v.source,v.resource_key,v.version,v.digest,
  v.definition->>'title' AS title,v.definition->>'description' AS description,
  v.definition->'definition'->>'artifact' AS artifact,v.definition->'definition'->>'artifactVersion' AS artifact_version,
  v.definition->'definition'->>'digest' AS artifact_digest,p.origin,p.source AS package_source,p.package_key,p.version AS package_version,
  e.environment_id,n.node_id
  FROM team_resources r JOIN visible_teams t ON t.id=r.team_id JOIN workspaces w ON w.id=t.workspace_id
  JOIN team_versions v ON v.id=r.version_id JOIN team_preparations p ON p.id=r.preparation_id
  LEFT JOIN team_environments e ON e.team_id=t.id LEFT JOIN node_bindings n
    ON n.environment_id=e.environment_id AND n.team_id=t.id AND n.workspace_id=w.id AND n.owner_id=w.owner_id AND n.revoked_at IS NULL
  WHERE t.workspace_id=$1 AND w.owner_id=$2 AND NOT t.is_example AND r.kind='extension'`

function view(row: ExtensionRow, ctx: Context): TeamExtension {
  return {
    id: row.id,
    team: { id: row.team_id, name: row.team_name },
    version: {
      source: row.source,
      kind: 'extension',
      key: row.resource_key,
      version: row.version,
      title: row.title,
      digest: row.digest,
    },
    artifact: { name: row.artifact, version: row.artifact_version, digest: row.artifact_digest },
    environment: {
      id: row.environment_id,
      nodeId: row.node_id,
      status: !row.node_id ? 'unpaired' : ctx.nodes?.online(row.node_id) ? 'online' : 'offline',
    },
    // Neither team adoption nor an authenticated live socket proves that DSH loaded this artifact.
    runtime: 'unverified',
  }
}

async function ownerOf(ctx: Context, request: IncomingMessage, url: URL) {
  const owner = await ctx.identity.require(request)
  if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
  return owner
}
async function detail(
  c: PoolClient,
  ctx: Context,
  owner: TeamScope,
  team: string,
  id: string,
): Promise<TeamExtensionDetail> {
  await requireFormalTeam(c, owner, team)
  const row = (
    await c.query<ExtensionRow>(select + ' AND t.id::text=$3 AND r.id::text=$4', [
      owner.workspace.id,
      owner.userId,
      team,
      id,
    ])
  ).rows[0]
  if (!row) throw new HttpError(404, 'team_extension_missing')
  const ref = { source: row.source, kind: 'extension', key: row.resource_key, version: row.version }
  const usedBy = (
    await c.query<TeamExtensionDetail['usedBy'][number]>(
      `SELECT r.id,v.definition->>'title' AS title,
    bool_or((dep->>'required')::boolean) AS required,
    jsonb_build_object('kind',v.kind,'key',v.resource_key,'source',v.source,'version',v.version) AS resource
    FROM team_resources r JOIN team_versions v ON v.id=r.version_id
    CROSS JOIN LATERAL jsonb_array_elements(v.definition->'dependencies') dep
    WHERE r.team_id=$1 AND dep->'resource'=$2::jsonb GROUP BY r.id,v.id ORDER BY title,r.id`,
      [team, JSON.stringify(ref)],
    )
  ).rows
  return {
    ...view(row, ctx),
    description: row.description,
    preparedFrom: {
      origin: row.origin,
      source: row.package_source,
      key: row.package_key,
      version: row.package_version,
    },
    usedBy,
  }
}

export const extensionsPlugin = {
  inject: {
    http: { required: true },
    identity: { required: true },
    database: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context) {
    ctx.http.route(ctx, 'GET', '/api/extensions', async ({ request, url }) => {
      const owner = await ownerOf(ctx, request, url)
      const team = url.searchParams.get('team'),
        after = url.searchParams.get('after')
      if (after !== null && !z.uuid().safeParse(after).success)
        throw new HttpError(400, 'invalid_cursor')
      return ctx.database.transaction(async (c) => {
        if (team !== null) await requireFormalTeam(c, owner, team)
        const { rows } = await c.query<ExtensionRow>(
          select +
            ' AND ($3::text IS NULL OR t.id::text=$3) AND ($4::uuid IS NULL OR r.id>$4) ORDER BY r.id LIMIT 51',
          [owner.workspace.id, owner.userId, team, after],
        )
        const items = rows.slice(0, 50).map((row) => view(row, ctx))
        return { items, next: rows.length > 50 ? items[49]!.id : null }
      })
    })
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/extensions/:id',
      async ({ request, params, url }) => {
        const owner = await ownerOf(ctx, request, url)
        return ctx.database.transaction((c) => detail(c, ctx, owner, params.team!, params.id!))
      },
    )
  },
}
