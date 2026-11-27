import type { IncomingMessage } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  applicationLockMaxBytes,
  type ApplicationLockReview,
  type ApplicationProgramPermissionDetail,
  type ManagedApplicationProgram,
} from '@teloa/protocol'
import { contentDigest, inspectApplicationLock } from '@teloa/protocol/node'
import { publishResourceArtifact, readBinaryUpload } from '../files/index.ts'
import { HttpError } from '../http/index.ts'
import {
  currentProgramPermission,
  mountProgramPermissionRoutes,
  type ProgramPermissionSubject,
} from '../resources/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

type Target = {
  owner: TeamScope
  team: string
  resource: string
  version: string
  digest: string
}
type Declaration = ProgramPermissionSubject & { program: ManagedApplicationProgram }

async function installedProgram(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  resource: string,
  lock = false,
) {
  await requireFormalTeam(client, owner, team)
  const { rows } = await client.query<Declaration>(
    `SELECT v.id AS "versionId",v.digest,v.definition#>'{definition,program}' AS program,
       r.team_id AS "teamId",r.id AS "resourceId",e.environment_id AS "environmentId",n.node_id AS "nodeId",
       CASE WHEN a.verified_at IS NOT NULL THEN jsonb_build_object('id',a.id,'bytes',a.bytes,'digest',a.digest) END AS file
     FROM team_resources r JOIN team_versions v ON v.id=r.version_id
     LEFT JOIN team_resource_artifacts a ON a.resource_id=r.id AND a.version_id=v.id
     LEFT JOIN team_environments e ON e.team_id=r.team_id
     LEFT JOIN node_bindings n ON n.environment_id=e.environment_id AND n.team_id=r.team_id AND n.workspace_id=$3 AND n.owner_id=$4 AND n.revoked_at IS NULL
     WHERE r.team_id=$1 AND r.id::text=$2 AND r.kind='application' AND v.definition#>'{definition,program}' IS NOT NULL` +
      (lock ? ' FOR NO KEY UPDATE OF r' : ''),
    [team, resource, owner.workspace.id, owner.userId],
  )
  const row = rows[0]
  if (!row) throw new HttpError(404, 'managed_application_missing')
  return row
}

async function declaration(client: PoolClient, target: Target, lock = false) {
  const row = await installedProgram(client, target.owner, target.team, target.resource, lock)
  if (row.versionId !== target.version || row.program.dependencyLock.sha256 !== target.digest)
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
    const permissions = '/api/teams/:team/applications/:id/permissions'
    async function requireOwner(request: IncomingMessage, url: URL) {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'workspace_owner_required')
      return owner
    }
    mountProgramPermissionRoutes(ctx, {
      kind: 'application_program',
      path: permissions,
      owner: requireOwner,
      subject: installedProgram,
    })
    ctx.http.route(ctx, 'GET', permissions, async ({ request, url, params }) => {
      const owner = await requireOwner(request, url)
      return ctx.database.transaction(async (c) => {
        const row = await installedProgram(c, owner, params.team!, params.id!)
        const { versionId, digest, environmentId, nodeId } = row
        return {
          versionId,
          digest,
          environmentId,
          nodeId,
          current: await currentProgramPermission(c, owner, row),
        } satisfies ApplicationProgramPermissionDetail
      })
    })
    async function target(
      request: IncomingMessage,
      url: URL,
      params: Record<string, string>,
    ): Promise<Target> {
      const owner = await requireOwner(request, url)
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
        { resourceId: selected.resource, versionId: row.versionId, digest: selected.digest },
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
