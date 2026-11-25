import type { IncomingMessage } from 'node:http'
import type { PoolClient } from 'pg'
import type { Context } from 'cordis'
import { z } from 'zod'
import {
  extensionHostSelection,
  extensionPermissionRequest,
  type ExtensionHostSelection,
  type ExtensionPermission,
  type ExtensionPermissionRequest,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { requireTeamIntake, type TeamScope } from '../teams/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { resourceFileState } from '../files/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { installedExtension, type ExtensionRow } from './installations.ts'

const columns =
  'request_id AS "requestId",version_id AS "versionId",artifact_digest AS digest,environment_id AS "environmentId",node_id AS "nodeId",revision,level'
type Binding = Pick<ExtensionPermission, 'environmentId' | 'nodeId' | 'versionId'>
async function latest(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  resource: string,
  target: Binding,
) {
  return (
    (
      await c.query<ExtensionPermission>(
        'SELECT ' +
          columns +
          ' FROM team_extension_permissions WHERE workspace_id=$1 AND owner_id=$2 AND team_id=$3 AND resource_id=$4 AND version_id=$5 AND environment_id=$6 AND node_id=$7 ORDER BY revision DESC LIMIT 1',
        [
          owner.workspace.id,
          owner.userId,
          team,
          resource,
          target.versionId,
          target.environmentId,
          target.nodeId,
        ],
      )
    ).rows[0] ?? null
  )
}
export function extensionPermission(c: PoolClient, owner: TeamScope, row: ExtensionRow) {
  return row.environment_id && row.node_id
    ? latest(c, owner, row.team_id, row.id, {
        environmentId: row.environment_id,
        nodeId: row.node_id,
        versionId: row.version_id,
      })
    : null
}

async function previous(c: PoolClient, owner: TeamScope, request: string) {
  return (
    await c.query<ExtensionPermission & { proof: string; team: string; resource: string }>(
      'SELECT ' +
        columns +
        ',proof,team_id AS team,resource_id AS resource FROM team_extension_permissions WHERE workspace_id=$1 AND owner_id=$2 AND request_id=$3',
      [owner.workspace.id, owner.userId, request],
    )
  ).rows[0]
}
function publicDecision(row: ExtensionPermission): ExtensionPermission {
  const { requestId, versionId, digest, environmentId, nodeId, revision, level } = row
  return { requestId, versionId, digest, environmentId, nodeId, revision, level }
}

async function decide(
  ctx: Context,
  owner: TeamScope,
  team: string,
  resource: string,
  input: ExtensionPermissionRequest,
) {
  const proof = sha256(canonicalJson({ team, resource, input }))
  return ctx.database.transaction(async (c) => {
    const row = await installedExtension(c, owner, team, resource, true)
    // Competing requests for this edition lock the resource. The request lock also detects reuse across different resources.
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      owner.workspace.id + ':extension-permission:' + input.requestId,
    ])
    const saved = await previous(c, owner, input.requestId)
    if (saved) {
      if (saved.proof !== proof) throw new HttpError(409, 'extension_permission_request_conflict')
      return { receipt: publicDecision(saved), current: await extensionPermission(c, owner, row) }
    }
    const current = await latest(c, owner, team, resource, input)
    if (
      (current?.revision ?? 0) !== input.previousRevision ||
      (current?.level ?? 'none') === input.level
    )
      throw new HttpError(409, 'extension_permission_changed')
    if (input.level !== 'none') {
      await requireTeamIntake(c, team)
      if (
        row.version_id !== input.versionId ||
        row.artifact_digest !== input.digest ||
        row.environment_id !== input.environmentId ||
        row.node_id !== input.nodeId
      )
        throw new HttpError(409, 'extension_target_changed')
      const binding = await c.query(
        'SELECT 1 FROM node_bindings WHERE node_id=$1 AND environment_id=$2 AND team_id=$3 AND workspace_id=$4 AND owner_id=$5 AND revoked_at IS NULL FOR SHARE',
        [input.nodeId, input.environmentId, team, owner.workspace.id, owner.userId],
      )
      if (!binding.rowCount) throw new HttpError(409, 'extension_target_changed')
      if ((await resourceFileState(ctx, row.file)).state !== 'verified')
        throw new HttpError(409, 'extension_artifact_required')
    } else if (current?.digest !== input.digest)
      throw new HttpError(409, 'extension_target_changed')
    const {
      rows: [receipt],
    } = await c.query<ExtensionPermission>(
      'INSERT INTO team_extension_permissions(workspace_id,owner_id,request_id,proof,team_id,resource_id,version_id,artifact_digest,environment_id,node_id,revision,level) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ' +
        columns,
      [
        owner.workspace.id,
        owner.userId,
        input.requestId,
        proof,
        team,
        resource,
        input.versionId,
        input.digest,
        input.environmentId,
        input.nodeId,
        input.previousRevision + 1,
        input.level,
      ],
    )
    await appendWorkbenchChange(c, owner.workspace.id, {
      kind: 'teamExtensionChanged',
      teamId: team,
      resourceId: resource,
    })
    return { receipt: receipt!, current: await extensionPermission(c, owner, row) }
  })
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
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ownerOf(ctx, request, url)
    const input = extensionPermissionRequest.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_extension_permission')
    return decide(ctx, owner, params.team!, params.id!, input.data)
  })
  ctx.http.route(ctx, 'GET', path + '/:request', async ({ request, params, url }) => {
    const owner = await ownerOf(ctx, request, url)
    if (!z.uuid().safeParse(params.request).success) throw new HttpError(400, 'invalid_request_id')
    return ctx.database.transaction(async (c) => {
      const row = await installedExtension(c, owner, params.team!, params.id!)
      const saved = await previous(c, owner, params.request!)
      return {
        receipt:
          saved?.team === row.team_id && saved.resource === row.id ? publicDecision(saved) : null,
        current: await extensionPermission(c, owner, row),
      }
    })
  })
}
