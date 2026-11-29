import type { IncomingMessage } from 'node:http'
import { pipeline } from 'node:stream/promises'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  extensionArtifactMaxBytes,
  type TeamExtension,
  type TeamExtensionDetail,
  type TeamExtensionPage,
} from '@teloa/protocol'
import { contentDigest } from '@teloa/protocol/node'
import { publishResourceArtifact, readBinaryUpload, resourceFileState } from '../files/index.ts'
import { HttpError, jsonBody, type RequestContext } from '../http/index.ts'
import { installedExtension, selectExtensions, type ExtensionRow } from './installations.ts'
import { extensionObservations } from './observations.ts'
import {
  extensionPermission,
  mountExtensionPermissions,
  requireExtensionPermit,
} from './permissions.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

function view(row: ExtensionRow, ctx: Context, runtime: TeamExtension['runtime']): TeamExtension {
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
    runtime,
  }
}

async function ownerOf(ctx: Context, request: IncomingMessage, url: URL) {
  const owner = await ctx.identity.require(request)
  if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
  return owner
}
async function detail(c: PoolClient, ctx: Context, owner: TeamScope, team: string, id: string) {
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
    row,
    versionId: row.version_id,
    permission: await extensionPermission(c, owner, row),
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

function bindExtensionPermission(ctx: Context) {
  return requireExtensionPermit.bind(null, ctx)
}
declare module 'cordis' {
  interface Context {
    assertExtensionPermission: ReturnType<typeof bindExtensionPermission>
    observeExtensionHost: ReturnType<typeof extensionObservations>['register']
  }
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
    const assertPermission = bindExtensionPermission(ctx)
    ctx.set('assertExtensionPermission', assertPermission)
    const observations = extensionObservations(ctx, assertPermission)
    ctx.set('observeExtensionHost', observations.register)
    async function present(owner: TeamScope, row: ExtensionRow) {
      const status = await observations.read(owner, row)
      return view(row, ctx, status?.runtime ?? 'unverified')
    }
    async function readDetail(
      owner: TeamScope,
      team: string,
      id: string,
    ): Promise<TeamExtensionDetail> {
      const { row, ...fields } = await ctx.database.transaction((c) =>
        detail(c, ctx, owner, team, id),
      )
      const { status, entry, control } = await observations.detail(
        owner,
        row,
        fields.permission?.requestId,
      )
      return {
        ...view(row, ctx, status?.runtime ?? 'unverified'),
        ...fields,
        entry,
        control: fields.permission?.level === 'run' ? control : null,
        enablement:
          status?.installed && status.runtime !== 'unverified'
            ? { selected: status.selected, restartRequired: status.restartRequired === true }
            : null,
      }
    }
    mountExtensionPermissions(ctx, ownerOf, assertPermission)
    const installation = '/api/teams/:team/extensions/:id/versions/:version/permissions/:permission'
    async function installedFor(req: RequestContext) {
      const owner = await ctx.identity.requireOwnerView(req.request, req.url)
      const row = await ctx.database.transaction((c) =>
        installedExtension(c, owner, req.params.team!, req.params.id!),
      )
      req.response.setHeader('Cache-Control', 'no-store')
      return { owner, row }
    }
    const use = async (req: RequestContext) => {
      const { owner, row } = await installedFor(req)
      return observations.dispatch(owner, row, req)
    }
    ctx.http.route(ctx, 'GET', installation + '/use', use)
    ctx.http.route(ctx, 'POST', installation + '/use', use)
    ctx.http.route(ctx, 'POST', installation + '/selection', async (req) => {
      const { owner, row } = await installedFor(req)
      const choice = z
        .strictObject({ selected: z.boolean(), revision: z.uuid() })
        .safeParse(await jsonBody(req.request))
      if (!choice.success) throw new HttpError(400, 'invalid_extension_choice')
      await observations.select(owner, row, req, choice.data)
      return { acknowledged: true }
    })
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
      return readDetail(owner, params.team!, params.id!)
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
    ctx.http.route(
      ctx,
      'GET',
      '/api/extensions',
      async ({ request, url }): Promise<TeamExtensionPage> => {
        const owner = await ownerOf(ctx, request, url)
        const team = url.searchParams.get('team'),
          after = url.searchParams.get('after')
        if (after !== null && !z.uuid().safeParse(after).success)
          throw new HttpError(400, 'invalid_cursor')
        const rows = await ctx.database.transaction(async (c) => {
          if (team !== null) await requireFormalTeam(c, owner, team)
          const { rows } = await c.query<ExtensionRow>(
            selectExtensions +
              ' AND ($3::text IS NULL OR t.id::text=$3) AND ($4::uuid IS NULL OR r.id>$4) ORDER BY r.id LIMIT 51',
            [owner.workspace.id, owner.userId, team, after],
          )
          return rows
        })
        const items = await Promise.all(rows.slice(0, 50).map((row) => present(owner, row)))
        return { teamId: team, after, items, next: rows.length > 50 ? items[49]!.id : null }
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/extensions/:id',
      async ({ request, params, url }) => {
        const owner = await ownerOf(ctx, request, url)
        return readDetail(owner, params.team!, params.id!)
      },
    )
  },
}
