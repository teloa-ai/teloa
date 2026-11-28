import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  applicationProgramPermissionRequest,
  environmentProgramPermissionRequest,
  type EnvironmentProgramPermission,
  type EnvironmentProgramPermissionRequest,
} from '@teloa/protocol'
import { canonicalJson, sha256, type FileRef } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { resourceFileState } from '../files/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireTeamIntake, type TeamScope } from '../teams/index.ts'

export type ProgramPermissionSubject = {
  teamId: string
  resourceId: string
  versionId: string
  digest: string
  environmentId: string | null
  nodeId: string | null
  file: FileRef | null
}
type Permission = EnvironmentProgramPermission
type Command = EnvironmentProgramPermissionRequest
type Target = Pick<Command, 'versionId' | 'environmentId' | 'nodeId'>

const columns =
  'request_id AS "requestId",version_id AS "versionId",digest,environment_id AS "environmentId",node_id AS "nodeId",revision,level'
async function latest(
  c: PoolClient,
  owner: TeamScope,
  subject: ProgramPermissionSubject,
  target: Target,
) {
  const { rows } = await c.query<Permission>(
    `SELECT ${columns} FROM team_environment_program_permissions
     WHERE workspace_id=$1 AND owner_id=$2 AND team_id=$3 AND resource_id=$4 AND version_id=$5 AND environment_id=$6 AND node_id=$7
     ORDER BY revision DESC LIMIT 1`,
    [
      owner.workspace.id,
      owner.userId,
      subject.teamId,
      subject.resourceId,
      target.versionId,
      target.environmentId,
      target.nodeId,
    ],
  )
  return rows[0] ?? null
}

export function currentProgramPermission(
  c: PoolClient,
  owner: TeamScope,
  subject: ProgramPermissionSubject,
) {
  const { environmentId, nodeId, versionId } = subject
  return environmentId && nodeId
    ? latest(c, owner, subject, { environmentId, nodeId, versionId })
    : null
}

async function previous(c: PoolClient, owner: TeamScope, request: string) {
  const { rows } = await c.query<Permission & { proof: string; team: string; resource: string }>(
    `SELECT ${columns},proof,team_id AS team,resource_id AS resource FROM team_environment_program_permissions
     WHERE workspace_id=$1 AND owner_id=$2 AND request_id=$3`,
    [owner.workspace.id, owner.userId, request],
  )
  return rows[0]
}

function receipt({
  requestId,
  versionId,
  digest,
  environmentId,
  nodeId,
  revision,
  level,
}: Permission): Permission {
  return { requestId, versionId, digest, environmentId, nodeId, revision, level }
}

export function mountProgramPermissionRoutes(
  ctx: Context,
  options: {
    kind: 'extension' | 'application_program'
    path: string
    owner: (request: IncomingMessage, url: URL) => Promise<TeamScope>
    subject: (
      c: PoolClient,
      owner: TeamScope,
      team: string,
      resource: string,
      lock: boolean,
    ) => Promise<ProgramPermissionSubject>
  },
) {
  const { kind, path } = options
  const schema =
    kind === 'extension' ? environmentProgramPermissionRequest : applicationProgramPermissionRequest
  ctx.http.route(ctx, 'POST', path, async ({ request, url, params }) => {
    const owner = await options.owner(request, url)
    const parsed = schema.safeParse(await jsonBody(request))
    if (!parsed.success) throw new HttpError(422, 'invalid_' + kind + '_permission')
    const input = parsed.data,
      team = params.team!,
      resource = params.id!
    const proof = sha256(canonicalJson({ team, resource, input }))
    return ctx.database.transaction(async (c) => {
      const subject = await options.subject(c, owner, team, resource, true)
      // The resource lock serializes revisions. The request lock also covers reuse across resources.
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        owner.workspace.id + ':environment-program-permission:' + input.requestId,
      ])
      const saved = await previous(c, owner, input.requestId)
      if (saved) {
        if (saved.proof !== proof) throw new HttpError(409, kind + '_permission_request_conflict')
        return {
          receipt: receipt(saved),
          current: await currentProgramPermission(c, owner, subject),
        }
      }
      const prior = await latest(c, owner, subject, input)
      if (
        (prior?.revision ?? 0) !== input.previousRevision ||
        (prior?.level ?? 'none') === input.level
      )
        throw new HttpError(409, kind + '_permission_changed')
      if (input.level !== 'none') {
        await requireTeamIntake(c, team)
        if (
          subject.versionId !== input.versionId ||
          subject.digest !== input.digest ||
          subject.environmentId !== input.environmentId ||
          subject.nodeId !== input.nodeId
        )
          throw new HttpError(409, kind + '_target_changed')
        const binding = await c.query(
          `SELECT 1 FROM node_bindings n JOIN team_environments e ON e.team_id=n.team_id AND e.environment_id=n.environment_id
           WHERE n.node_id=$1 AND n.environment_id=$2 AND n.team_id=$3 AND n.workspace_id=$4 AND n.owner_id=$5 AND n.revoked_at IS NULL FOR SHARE OF n,e`,
          [input.nodeId, input.environmentId, team, owner.workspace.id, owner.userId],
        )
        if (!binding.rowCount) throw new HttpError(409, kind + '_target_changed')
        if ((await resourceFileState(ctx, subject.file)).state !== 'verified')
          throw new HttpError(409, kind + '_artifact_required')
      } else if (prior?.digest !== input.digest) throw new HttpError(409, kind + '_target_changed')
      const { rows } = await c.query<Permission>(
        `INSERT INTO team_environment_program_permissions(workspace_id,owner_id,request_id,proof,team_id,resource_id,version_id,digest,environment_id,node_id,revision,level)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${columns}`,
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
      await appendWorkbenchChange(
        c,
        owner.workspace.id,
        kind === 'extension'
          ? { kind: 'teamExtensionChanged', teamId: team, resourceId: resource }
          : { kind: 'workChanged' },
      )
      return { receipt: rows[0]!, current: await currentProgramPermission(c, owner, subject) }
    })
  })
  ctx.http.route(ctx, 'GET', path + '/:request', async ({ request, url, params }) => {
    const owner = await options.owner(request, url)
    if (!z.uuid().safeParse(params.request).success) throw new HttpError(400, 'invalid_request_id')
    return ctx.database.transaction(async (c) => {
      const subject = await options.subject(c, owner, params.team!, params.id!, false)
      const saved = await previous(c, owner, params.request!)
      return {
        teamId: subject.teamId,
        resourceId: subject.resourceId,
        requestId: params.request!,
        receipt:
          saved?.team === subject.teamId && saved.resource === subject.resourceId
            ? receipt(saved)
            : null,
        current: await currentProgramPermission(c, owner, subject),
      }
    })
  })
}
