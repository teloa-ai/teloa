import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  setTeamResponsibility,
  type SetTeamResponsibility,
  type TeamResponsibility,
  type TeamResponsibilityChoice,
  type TeamResponsibilityMember,
  type TeamResponsibilityReceipt,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody, type RequestContext } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from './index.ts'

const choiceFields = `revision,CASE WHEN employee_id IS NOT NULL THEN jsonb_build_object(
  'id',employee_id,'name',employee_name,'profileRevision',profile_revision,'lifecycleRevision',lifecycle_revision) END AS employee`
const members = `SELECT e.id,e.name,p.avatar_key AS "avatarKey",p.definition->>'duties' AS duties,p.definition->>'scope' AS scope,
  e.profile_revision AS "profileRevision",e.lifecycle_revision AS "lifecycleRevision",
  CASE WHEN e.status<>'retired' AND e.retirement_request IS NOT NULL THEN 'retiring' ELSE e.status END AS status
  FROM team_employees e JOIN current_employee_profiles p ON p.id=e.id WHERE e.team_id=$1`

async function current(c: PoolClient, team: string): Promise<TeamResponsibilityChoice> {
  const { rows } = await c.query<TeamResponsibilityChoice>(
    `SELECT ${choiceFields} FROM team_responsibility_choices WHERE team_id=$1 ORDER BY revision DESC LIMIT 1`,
    [team],
  )
  return rows[0] ?? { revision: 0, employee: null }
}

/** Only annotate people already visible to this form, using the team's latest choice. */
export async function markTeamCoordinators<T extends { id: string; teamId: string }>(
  c: PoolClient,
  people: T[],
): Promise<(T & { isTeamCoordinator?: true })[]> {
  if (!people.length) return people
  const { rows } = await c.query<{ id: string }>(
    `WITH latest AS (
       SELECT DISTINCT ON (team_id) team_id,employee_id FROM team_responsibility_choices
       WHERE team_id=ANY($1::uuid[]) ORDER BY team_id,revision DESC
     )
     SELECT e.id FROM latest JOIN team_employees e ON e.id=latest.employee_id AND e.team_id=latest.team_id
     JOIN visible_teams t ON t.id=e.team_id
     WHERE e.status='active' AND e.retirement_request IS NULL AND t.archived_at IS NULL AND NOT t.is_example`,
    [[...new Set(people.map((p) => p.teamId))]],
  )
  const ids = new Set(rows.map((r) => r.id))
  return people.map((p) => (ids.has(p.id) ? { ...p, isTeamCoordinator: true } : p))
}
async function prior(c: PoolClient, team: string, owner: string, id: string) {
  const { rows } = await c.query<TeamResponsibilityChoice & { signature: string }>(
    `SELECT ${choiceFields},signature FROM team_responsibility_choices WHERE team_id=$1 AND owner_id=$2 AND request_id=$3`,
    [team, owner, id],
  )
  return rows[0]
}
async function save(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  input: SetTeamResponsibility,
): Promise<TeamResponsibilityChoice> {
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    'team-responsibility:' + team,
  ])
  const signature = sha256(canonicalJson(input))
  const old = await prior(c, team, owner.userId, input.requestId)
  if (old) {
    if (old.signature !== signature) throw new HttpError(409, 'team_responsibility_request_changed')
    return { revision: old.revision, employee: old.employee }
  }
  const last = await current(c, team)
  if (last.revision !== input.expectedRevision)
    throw new HttpError(409, 'team_responsibility_changed')
  let employee: TeamResponsibilityChoice['employee'] = null
  if (input.employee) {
    const row = (
      await c.query<TeamResponsibilityMember>(members + ' AND e.id=$2 FOR SHARE OF e', [
        team,
        input.employee.id,
      ])
    ).rows[0]
    if (!row) throw new HttpError(404, 'employee_not_found')
    if (
      row.status !== 'active' ||
      row.profileRevision !== input.employee.profileRevision ||
      row.lifecycleRevision !== input.employee.lifecycleRevision
    )
      throw new HttpError(409, 'team_responsibility_employee_changed')
    employee = { ...input.employee, name: row.name }
  }
  const revision = last.revision + 1
  await c.query(
    `INSERT INTO team_responsibility_choices(team_id,revision,request_id,owner_id,signature,
    employee_id,employee_name,profile_revision,lifecycle_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      team,
      revision,
      input.requestId,
      owner.userId,
      signature,
      employee?.id ?? null,
      employee?.name ?? null,
      employee?.profileRevision ?? null,
      employee?.lifecycleRevision ?? null,
    ],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return { revision, employee }
}

export function mountTeamResponsibility(ctx: Context) {
  const root = '/api/teams/:id/responsibility'
  async function scoped<T>(
    input: RequestContext,
    writing: boolean,
    run: (c: PoolClient, owner: TeamScope, team: string) => Promise<T>,
  ) {
    const owner = await ctx.identity.require(input.request)
    if (input.url.searchParams.has('asEmployee')) throw new HttpError(403, 'team_owner_required')
    input.response.setHeader('cache-control', 'no-store')
    return ctx.database.transaction(async (c) => {
      if (!writing) await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
      const team = await requireFormalTeam(c, owner, input.params.id!)
      return run(c, owner, team.id)
    })
  }
  ctx.http.route(ctx, 'GET', root, (input) =>
    scoped(input, false, async (c, _owner, team): Promise<TeamResponsibility> => ({
      teamId: team,
      current: await current(c, team),
      members: (await c.query<TeamResponsibilityMember>(members + ' ORDER BY e.name,e.id', [team]))
        .rows,
    })),
  )
  ctx.http.route(ctx, 'GET', root + '/requests/:requestId', (input) =>
    scoped(input, false, async (c, owner, team): Promise<TeamResponsibilityReceipt> => {
      const id = setTeamResponsibility.shape.requestId.safeParse(input.params.requestId)
      if (!id.success) throw new HttpError(400, 'invalid_responsibility_request')
      const row = await prior(c, team, owner.userId, id.data)
      return {
        teamId: team,
        requestId: id.data,
        signature: row?.signature ?? null,
        receipt: row ? { revision: row.revision, employee: row.employee } : null,
        current: await current(c, team),
      }
    }),
  )
  ctx.http.route(ctx, 'PUT', root, (input) =>
    scoped(input, true, async (c, owner, team) => {
      const parsed = setTeamResponsibility.safeParse(await jsonBody(input.request))
      if (!parsed.success) throw new HttpError(422, 'invalid_team_responsibility')
      return save(c, owner, team, parsed.data)
    }),
  )
}
