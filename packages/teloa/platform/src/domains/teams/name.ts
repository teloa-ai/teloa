import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { renameTeam, type TeamName, type TeamNameReview } from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody, type RequestContext } from '../http/index.ts'
import { requireFormalTeam } from './index.ts'

async function scope(ctx: Context, input: RequestContext) {
  const owner = await ctx.identity.require(input.request)
  if (input.url.searchParams.has('asEmployee')) throw new HttpError(403, 'team_owner_required')
  input.response.setHeader('cache-control', 'no-store')
  return owner
}

async function findReceipt(c: PoolClient, team: string, owner: string, request: string) {
  return (
    (
      await c.query<TeamName>(
        'SELECT name,revision FROM team_name_changes WHERE team_id=$1 AND owner_id=$2 AND request_id=$3',
        [team, owner, request],
      )
    ).rows[0] ?? null
  )
}

async function version(c: PoolClient, team: string) {
  return (
    await c.query<TeamName>(
      `SELECT t.name,COALESCE((SELECT max(revision) FROM team_name_changes x WHERE x.team_id=t.id),0) AS revision
     FROM teams t WHERE t.id=$1`,
      [team],
    )
  ).rows[0]!
}

export function mountTeamName(ctx: Context) {
  const path = '/api/teams/:id/name'
  ctx.http.route(ctx, 'GET', path, async (input): Promise<TeamNameReview> => {
    const owner = await scope(ctx, input)
    const requestId = input.url.searchParams.get('requestId')
    if (requestId !== null && !renameTeam.shape.requestId.safeParse(requestId).success)
      throw new HttpError(400, 'invalid_name_request')
    return ctx.database.transaction(async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
      const team = await requireFormalTeam(c, owner, input.params.id!)
      return {
        teamId: team.id,
        current: await version(c, team.id),
        requestId,
        receipt: requestId === null ? null : await findReceipt(c, team.id, owner.userId, requestId),
      }
    })
  })
  ctx.http.route(ctx, 'PUT', path, async (input): Promise<TeamName> => {
    const owner = await scope(ctx, input)
    const parsed = renameTeam.safeParse(await jsonBody(input.request))
    if (!parsed.success) throw new HttpError(422, 'invalid_team_name')
    const { name, requestId, expectedRevision } = parsed.data
    return ctx.database.transaction(async (c) => {
      const team = await requireFormalTeam(c, owner, input.params.id!)
      // Read the revision in a fresh snapshot after another owner request releases this row.
      await c.query('SELECT id FROM teams WHERE id=$1 FOR NO KEY UPDATE', [team.id])
      const saved = await findReceipt(c, team.id, owner.userId, requestId)
      if (saved) {
        if (saved.name !== name || saved.revision !== expectedRevision + 1)
          throw new HttpError(409, 'team_name_request_changed')
        return saved
      }
      const current = await version(c, team.id)
      if (current.revision !== expectedRevision) throw new HttpError(409, 'team_name_changed')
      if (current.name === name) throw new HttpError(409, 'team_name_unchanged')
      const revision = current.revision + 1
      await c.query(
        'INSERT INTO team_name_changes(team_id,revision,request_id,name,owner_id) VALUES($1,$2,$3,$4,$5)',
        [team.id, revision, requestId, name, owner.userId],
      )
      await c.query('UPDATE teams SET name=$2 WHERE id=$1', [team.id, name])
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
      return { name, revision }
    })
  })
}
