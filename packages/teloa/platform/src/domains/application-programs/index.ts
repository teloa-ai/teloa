import type { IncomingMessage } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  applicationLockMaxBytes,
  type ApplicationLockReview,
  type ManagedApplicationProgram,
} from '@teloa/protocol'
import { contentDigest, inspectApplicationLock, type FileRef } from '@teloa/protocol/node'
import { publishResourceArtifact, readBinaryUpload } from '../files/index.ts'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

type Target = {
  owner: TeamScope
  team: string
  resource: string
  version: string
  digest: string
}
type Declaration = { program: ManagedApplicationProgram; version: string; file: FileRef | null }

async function declaration(client: PoolClient, target: Target, lock = false): Promise<Declaration> {
  await requireFormalTeam(client, target.owner, target.team)
  const { rows } = await client.query<Declaration>(
    `SELECT v.id AS version,v.definition#>'{definition,program}' AS program,
       CASE WHEN a.verified_at IS NOT NULL THEN jsonb_build_object('id',a.id,'bytes',a.bytes,'digest',a.digest) END AS file
     FROM team_resources r JOIN team_versions v ON v.id=r.version_id
     LEFT JOIN team_resource_artifacts a ON a.resource_id=r.id AND a.version_id=v.id
     WHERE r.team_id=$1 AND r.id::text=$2 AND r.kind='application' AND v.definition#>'{definition,program}' IS NOT NULL` +
      (lock ? ' FOR NO KEY UPDATE OF r' : ''),
    [target.team, target.resource],
  )
  const row = rows[0]
  if (!row) throw new HttpError(404, 'managed_application_missing')
  if (row.version !== target.version || row.program.dependencyLock.sha256 !== target.digest)
    throw new HttpError(409, 'application_program_changed')
  return row
}

function inspect(bytes: Buffer, program: ManagedApplicationProgram) {
  try {
    return inspectApplicationLock(bytes, program)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    if (
      ![
        'application_lock_digest_mismatch',
        'invalid_application_lock',
        'incomplete_application_lock',
        'application_lock_program_mismatch',
      ].includes(error.message)
    )
      throw error
    throw new HttpError(422, error.message)
  }
}

async function review(ctx: Context, row: Declaration): Promise<ApplicationLockReview> {
  if (!row.file) return { state: 'required' }
  try {
    const bytes = await buffer(await ctx.files.content.verifiedStream(row.file))
    return { state: 'verified', bytes: bytes.length, ...inspect(bytes, row.program) }
  } catch (error) {
    if (
      error instanceof HttpError &&
      ['stored_content_missing', 'stored_digest_mismatch'].includes(error.message)
    )
      return { state: 'damaged' }
    throw error
  }
}

export const applicationProgramsPlugin = {
  inject: ['http', 'identity', 'database', 'files'],
  apply(ctx: Context) {
    const path = '/api/teams/:team/applications/:resource/versions/:version/locks/:digest'
    async function target(
      request: IncomingMessage,
      url: URL,
      params: Record<string, string>,
    ): Promise<Target> {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'workspace_owner_required')
      return {
        owner,
        team: params.team!,
        resource: params.resource!,
        version: params.version!,
        digest: params.digest!,
      }
    }
    ctx.http.route(ctx, 'GET', path, async ({ request, url, params }) => {
      const selected = await target(request, url, params)
      return review(ctx, await ctx.database.transaction((c) => declaration(c, selected)))
    })
    ctx.http.route(ctx, 'PUT', path, async ({ request, url, params }) => {
      const selected = await target(request, url, params)
      const row = await ctx.database.transaction((c) => declaration(c, selected))
      const bytes = await readBinaryUpload(request, applicationLockMaxBytes)
      const inspection = inspect(bytes, row.program)
      await publishResourceArtifact(
        ctx,
        { resourceId: selected.resource, versionId: row.version, digest: selected.digest },
        bytes,
        'application_lock_digest_mismatch',
        async (c) => {
          await declaration(c, selected, true)
        },
      )
      return {
        state: 'verified',
        bytes: bytes.length,
        ...inspection,
      } satisfies ApplicationLockReview
    })
    ctx.http.route(ctx, 'GET', path + '/file', async ({ request, url, params, response }) => {
      const selected = await target(request, url, params)
      const row = await ctx.database.transaction((c) => declaration(c, selected))
      if (!row.file) throw new HttpError(404, 'application_lock_missing')
      const stream = await ctx.files.content.verifiedStream(row.file)
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': row.file.bytes,
        'content-digest': contentDigest(row.file.digest),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-disposition':
          "attachment; filename*=UTF-8''" +
          encodeURIComponent(row.program.dependencyLock.path.split('/').at(-1)!),
      })
      await pipeline(stream, response)
    })
  },
}
