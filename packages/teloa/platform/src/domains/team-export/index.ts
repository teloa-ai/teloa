import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  resourceKey,
  teamExportInput,
  teamExportDownload,
  type TeamExportInput,
  type TeamExportPreview,
  type TeamResource,
} from '@teloa/protocol'
import { canonicalJson } from '@teloa/protocol/node'
import { inspectPortableExport, parseTeamDocument } from '../catalog/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { exportOptions, readDistributable } from '../materials/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { reference } from '../resources/index.ts'

const maxBytes = 900000

async function buildExport(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  team: string,
  input: TeamExportInput,
) {
  await requireFormalTeam(client, owner, team)
  const key = (
    await client.query<{ key: string }>(
      'SELECT export_key AS key FROM teams WHERE id=$1 AND removed_at IS NULL FOR SHARE',
      [team],
    )
  ).rows[0]?.key
  if (!key) throw new HttpError(404, 'team_not_found')
  const adopted = await ctx.teamResources.adopted(client, team)
  if (adopted.length > 512) throw new HttpError(422, 'too_many_export_resources')
  // Project only portable definitions. Runtime rows contain bindings, grants and deployment identifiers.
  const resources = new Map<string, TeamResource>(
    adopted.map(({ resource }) => [resourceKey(resource), resource]),
  )
  const selections = new Map(input.materials.map((item) => [item.documentId, item]))
  if (selections.size !== input.materials.length)
    throw new HttpError(422, 'duplicate_export_material')
  let bytes = Buffer.byteLength(canonicalJson([...resources.values()]))
  if (bytes > maxBytes) throw new HttpError(413, 'package_too_large')
  for (const id of [...selections.keys()].sort()) {
    const resource = await readDistributable(
      ctx.materials,
      client,
      owner,
      team,
      selections.get(id)!,
    )
    const identity = resourceKey(resource)
    const existing = resources.get(identity)
    if (existing) {
      if (canonicalJson(existing) !== canonicalJson(resource))
        throw new HttpError(409, 'duplicate_resource_identity')
      continue
    }
    if (resources.size === 512) throw new HttpError(422, 'too_many_export_resources')
    resources.set(identity, resource)
    bytes += Buffer.byteLength(canonicalJson(resource))
    if (bytes > maxBytes) throw new HttpError(413, 'package_too_large')
  }
  if (!resources.size) throw new HttpError(422, 'empty_team_package')
  const handoffs = await ctx.teamHandoffRules.portable(client, team)
  const presentations = adopted.flatMap(({ resource, settings }) =>
    settings ? [{ resource: reference(resource), settings }] : [],
  )
  const manifest = {
    format: 'teloa.team/v1',
    source: 'community',
    key: 'team-' + key,
    version: input.version,
    title: input.title,
    description: input.description,
    resources: [...resources.keys()].sort().map((identity) => resources.get(identity)!),
    ...(handoffs.length ? { handoffs } : {}),
    ...(presentations.length ? { presentations } : {}),
  }
  inspectPortableExport(manifest)
  const document = canonicalJson(manifest) + '\n',
    parsed = parseTeamDocument(document)
  const preview: TeamExportPreview = {
    source: manifest.source,
    key: manifest.key,
    title: manifest.title,
    version: manifest.version,
    bytes: Buffer.byteLength(document),
    digest: parsed.digest,
    filename: manifest.key + '-' + manifest.version + '.teloa.json',
    ...(handoffs.length ? { handoffs } : {}),
    ...(presentations.length ? { presentations } : {}),
    resources: [...parsed.resources.values()].map(({ resource, digest }) => ({
      ...resource,
      digest,
    })),
  }
  return { document, preview }
}

export const teamExportPlugin = {
  inject: [
    'database',
    'http',
    'identity',
    'materials',
    'teamResources',
    'teams',
    'teamHandoffRules',
  ],
  apply(ctx: Context) {
    const root = '/api/teams/:team/exports'
    ctx.http.route(ctx, 'GET', root + '/options', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        exportOptions(c, owner, params.team!, url.searchParams.get('after')),
      )
    })
    ctx.http.route(ctx, 'POST', root + '/preview', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = teamExportInput.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_team_export')
      const { preview } = await ctx.database.transaction((c) =>
        buildExport(ctx, c, owner, params.team!, input.data),
      )
      return preview
    })
    ctx.http.route(ctx, 'POST', root + '/download', async ({ request, response, params }) => {
      const owner = await ctx.identity.require(request),
        input = teamExportDownload.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_team_export')
      const { preview, document } = await ctx.database.transaction(async (c) => {
        const result = await buildExport(ctx, c, owner, params.team!, input.data)
        if (result.preview.digest !== input.data.digest)
          throw new HttpError(409, 'export_preview_changed')
        return result
      })
      response.writeHead(200, {
        'cache-control': 'no-store',
        'content-type': 'application/json; charset=utf-8',
        'content-length': preview.bytes,
        'content-disposition': 'attachment; filename="' + preview.filename + '"',
        'x-content-type-options': 'nosniff',
      })
      response.end(document)
    })
  },
}
