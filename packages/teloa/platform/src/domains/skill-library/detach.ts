import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { detachTeamSkill, type DetachTeamSkillReceipt } from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

async function skill(c: PoolClient, owner: TeamScope, team: string, id: string, lock: boolean) {
  const scope = await requireFormalTeam(c, owner, team)
  const { rows } = await c.query<{
    id: string
    version_id: string
    skill_detached_at: Date | null
  }>(
    `SELECT r.id,r.version_id,r.skill_detached_at FROM team_resources r JOIN team_versions v ON v.id=r.version_id
     WHERE r.id::text=$1 AND r.team_id=$2 AND r.kind='skill' AND NOT (v.definition->'definition' ? 'program')` +
      (lock ? ' FOR UPDATE OF r' : ''),
    [id, scope.id],
  )
  if (!rows[0]) throw new HttpError(404, 'ordinary_team_skill_not_found')
  return rows[0]
}

async function receipt(c: PoolClient, resource: string, request: string) {
  const result = await c.query<{ version_id: string; detached_at: Date }>(
    'SELECT version_id,detached_at FROM team_skill_detach_requests WHERE resource_id=$1 AND request_id=$2',
    [resource, request],
  )
  return result.rows[0]
}

export function registerSkillDetachment(ctx: Context) {
  const path = '/api/teams/:team/skills/:resource/detach'
  ctx.http.route(ctx, 'POST', path, async ({ request, url, params }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = detachTeamSkill.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_skill_detach')
    const { requestId, versionId } = input.data
    return ctx.database.transaction(async (c): Promise<DetachTeamSkillReceipt> => {
      const entry = await skill(c, owner, params.team!, params.resource!, true)
      const saved = await receipt(c, entry.id, requestId)
      if (saved) {
        if (saved.version_id !== versionId) throw new HttpError(409, 'request_conflict')
        return {
          requestId,
          teamId: params.team!,
          resourceId: entry.id,
          versionId,
          detachedAt: saved.detached_at.toISOString(),
        }
      }
      if (entry.version_id !== versionId || entry.skill_detached_at)
        throw new HttpError(409, 'team_skill_changed')
      const { rows } = await c.query<{ at: Date }>(
        'UPDATE team_resources SET skill_detached_at=clock_timestamp() WHERE id=$1 RETURNING skill_detached_at AS at',
        [entry.id],
      )
      await c.query(
        'INSERT INTO team_skill_detach_requests(resource_id,request_id,version_id,detached_at) VALUES($1,$2,$3,$4)',
        [entry.id, requestId, versionId, rows[0]!.at],
      )
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
      return {
        requestId,
        teamId: params.team!,
        resourceId: entry.id,
        versionId,
        detachedAt: rows[0]!.at.toISOString(),
      }
    })
  })
  ctx.http.route(ctx, 'GET', path + '/requests/:requestId', async ({ request, url, params }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const requestId = params.requestId!
    if (!z.uuid().safeParse(requestId).success)
      throw new HttpError(404, 'skill_detach_receipt_not_found')
    return ctx.database.transaction(async (c): Promise<DetachTeamSkillReceipt> => {
      const entry = await skill(c, owner, params.team!, params.resource!, false)
      const saved = await receipt(c, entry.id, requestId)
      if (!saved) throw new HttpError(404, 'skill_detach_receipt_not_found')
      return {
        requestId,
        teamId: params.team!,
        resourceId: entry.id,
        versionId: saved.version_id,
        detachedAt: saved.detached_at.toISOString(),
      }
    })
  })
}
