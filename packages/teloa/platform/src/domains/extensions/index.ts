import type { IncomingMessage } from 'node:http'
import { pipeline } from 'node:stream/promises'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  extensionArtifactMaxBytes,
  type TeamExtension,
  type TeamExtensionDetail,
} from '@teloa/protocol'
import { contentDigest, type FileRef } from '@teloa/protocol/node'
import { publishResourceArtifact, readBinaryUpload, resourceFileState } from '../files/index.ts'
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
  version_id: string
  file: FileRef | null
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
  e.environment_id,n.node_id,v.id AS version_id,
  CASE WHEN a.verified_at IS NOT NULL THEN jsonb_build_object('id',a.id,'digest',a.digest,'bytes',a.bytes) END AS file
  FROM team_resources r JOIN visible_teams t ON t.id=r.team_id JOIN workspaces w ON w.id=t.workspace_id
  JOIN team_versions v ON v.id=r.version_id JOIN team_preparations p ON p.id=r.preparation_id
  LEFT JOIN team_resource_artifacts a ON a.resource_id=r.id AND a.version_id=v.id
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
  const row = await installedExtension(c, owner, team, id)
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
    versionId: row.version_id,
    file: await resourceFileState(ctx, row.file),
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

async function installedExtension(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  id: string,
  lock = false,
) {
  await requireFormalTeam(c, owner, team)
  const row = (
    await c.query<ExtensionRow>(
      select + ' AND t.id::text=$3 AND r.id::text=$4' + (lock ? ' FOR NO KEY UPDATE OF r' : ''),
      [owner.workspace.id, owner.userId, team, id],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'team_extension_missing')
  return row
}

export const extensionsPlugin = {
  inject: {
    http: { required: true },
    identity: { required: true },
    database: { required: true },
    files: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context) {
    const artifact = '/api/teams/:team/extensions/:id/versions/:version/artifacts/:digest'
    async function fixed(
      c: PoolClient,
      owner: TeamScope,
      params: Record<string, string>,
      lock = false,
    ) {
      const row = await installedExtension(c, owner, params.team!, params.id!, lock)
      if (row.version_id !== params.version || row.artifact_digest !== params.digest)
        throw new HttpError(409, 'extension_artifact_changed')
      return row
    }
    ctx.http.route(ctx, 'PUT', artifact, async ({ request, params, url }) => {
      const owner = await ownerOf(ctx, request, url)
      const row = await ctx.database.transaction((c) => fixed(c, owner, params))
      const bytes = await readBinaryUpload(request, extensionArtifactMaxBytes)
      await publishResourceArtifact(
        ctx,
        { resourceId: row.id, versionId: row.version_id, digest: row.artifact_digest },
        bytes,
        'extension_artifact_digest_mismatch',
        async (c) => {
          await fixed(c, owner, params, true)
        },
      )
      return ctx.database.transaction((c) => detail(c, ctx, owner, params.team!, params.id!))
    })
    ctx.http.route(ctx, 'GET', artifact, async ({ request, response, params, url }) => {
      const owner = await ownerOf(ctx, request, url)
      const row = await ctx.database.transaction((c) => fixed(c, owner, params))
      if (!row.file) throw new HttpError(404, 'extension_artifact_missing')
      const stream = await ctx.files.content.verifiedStream(row.file)
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': row.file.bytes,
        'content-digest': contentDigest(row.file.digest),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-disposition':
          "attachment; filename*=UTF-8''" +
          encodeURIComponent(row.artifact.replace('/', '-') + '-' + row.artifact_version + '.tgz'),
      })
      await pipeline(stream, response)
    })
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
