import type { IncomingMessage } from 'node:http'
import type { PoolClient } from 'pg'
import type { Context } from 'cordis'
import { z } from 'zod'
import {
  extensionHostSelection,
  type ExtensionHostSelection,
  type ExtensionPermission,
} from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import {
  currentProgramPermission,
  mountProgramPermissionRoutes,
  type ProgramPermissionSubject,
} from '../resources/index.ts'
import { installedExtension, type ExtensionRow } from './installations.ts'

function permissionSubject(row: ExtensionRow): ProgramPermissionSubject {
  return {
    teamId: row.team_id,
    resourceId: row.id,
    versionId: row.version_id,
    digest: row.artifact_digest,
    environmentId: row.environment_id,
    nodeId: row.node_id,
    file: row.file,
  }
}
export function extensionPermission(c: PoolClient, owner: TeamScope, row: ExtensionRow) {
  return currentProgramPermission(c, owner, permissionSubject(row))
}

/** Recheck the original decision before and after a command and while the supervised host remains alive. */
export async function requireExtensionPermit(
  ctx: Context,
  owner: TeamScope,
  target: ExtensionHostSelection,
  permit: Pick<ExtensionPermission, 'nodeId' | 'versionId' | 'requestId'>,
  action: 'manage' | 'run',
) {
  await ctx.database.transaction(async (c) => {
    const row = await installedExtension(c, owner, target.teamId, target.resourceId)
    if (
      !row.file ||
      row.version_id !== permit.versionId ||
      row.node_id !== permit.nodeId ||
      row.environment_id !== target.environmentId ||
      row.artifact !== target.name ||
      row.artifact_version !== target.version ||
      row.artifact_digest !== target.digest
    )
      throw new HttpError(403, 'extension_permission_inactive')
    const allowed = await extensionPermission(c, owner, row)
    if (
      !allowed ||
      allowed.requestId !== permit.requestId ||
      allowed.level === 'none' ||
      (action === 'run' && allowed.level !== 'run')
    )
      throw new HttpError(403, 'extension_permission_inactive')
  })
}

const checkTarget = extensionHostSelection.omit({ teamId: true, resourceId: true }).extend({
  nodeId: z.uuid(),
  versionId: z.uuid(),
  action: z.enum(['manage', 'run']),
})

export function mountExtensionPermissions(
  ctx: Context,
  ownerOf: (ctx: Context, request: IncomingMessage, url: URL) => Promise<TeamScope>,
  assertPermission: Context['assertExtensionPermission'],
) {
  const path = '/api/teams/:team/extensions/:id/permissions'
  ctx.http.route(ctx, 'POST', path + '/:request/check', async ({ request, params, url }) => {
    const owner = await ownerOf(ctx, request, url)
    const id = z.uuid().safeParse(params.request)
    const check = checkTarget.safeParse(await jsonBody(request))
    if (!id.success || !check.success) throw new HttpError(422, 'invalid_extension_check')
    const { action, nodeId, versionId, ...selection } = check.data
    await assertPermission(
      owner,
      { ...selection, teamId: params.team!, resourceId: params.id! },
      { requestId: id.data, nodeId, versionId },
      action,
    )
    return { active: true }
  })
  mountProgramPermissionRoutes(ctx, {
    kind: 'extension',
    path,
    owner: (request, url) => ownerOf(ctx, request, url),
    subject: async (c, owner, team, id, lock) =>
      permissionSubject(await installedExtension(c, owner, team, id, lock)),
  })
}
