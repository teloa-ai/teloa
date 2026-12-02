import type { PoolClient } from 'pg'
import type { Context } from 'cordis'
import { changeTeamLifecycle, type TeamLifecycle, type TeamLifecycleReview } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from './index.ts'

/** Keep the team scope stable until a transaction ends, including read-only snapshots. */
export function lockTeamRemoval(client: PoolClient, team: string, mode: 'shared' | 'exclusive') {
  const lock = mode === 'shared' ? 'pg_advisory_xact_lock_shared' : 'pg_advisory_xact_lock'
  return client.query(`SELECT ${lock}(hashtextextended($1,0))`, ['team-removal:' + team])
}

/** Serialize an admission with archive/restore. The caller has already resolved the authorized team. */
export async function teamAcceptsWork(client: PoolClient, team: string) {
  const { rows } = await client.query<{ active: boolean }>(
    'SELECT archived_at IS NULL AS active FROM visible_teams WHERE id=$1 FOR SHARE',
    [team],
  )
  if (!rows[0]) throw new HttpError(404, 'team_not_found')
  return rows[0].active
}
export async function requireTeamIntake(client: PoolClient, team: string) {
  if (!(await teamAcceptsWork(client, team))) throw new HttpError(409, 'team_archived')
}

// A task may be reviewed by the sending employee in another team. Lock both admissions
// in employee order, so a retirement and a new assignment cannot pass each other.
export async function requireEmployeeIntake(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string | null,
  reviewer?: string,
) {
  const ids = [...new Set([employee, reviewer].filter((id): id is string => !!id))]
  if (!ids.length) return
  const result = await client.query(
    `SELECT e.id FROM team_employees e JOIN visible_teams t ON t.id=e.team_id
     WHERE t.workspace_id=$1 AND e.id=ANY($2::uuid[]) AND (e.id IS DISTINCT FROM $3::uuid OR e.team_id=$4)
       AND e.status<>'retired' AND e.retirement_request IS NULL ORDER BY e.id FOR SHARE OF e`,
    [owner.workspace.id, ids, employee, team],
  )
  if (result.rowCount !== ids.length) throw new HttpError(409, 'employee_unavailable')
}

declare module 'cordis' {
  interface Events {
    'team-archived': (client: PoolClient, owner: TeamScope, team: string) => Promise<void>
  }
}
export function mountTeamLifecycle(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/api/teams/:id/lifecycle/requests/:requestId',
    async ({ request, response, params, url }): Promise<TeamLifecycleReview> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'team_owner_required')
      const id = changeTeamLifecycle.shape.requestId.safeParse(params.requestId)
      if (!id.success) throw new HttpError(400, 'invalid_lifecycle_request_id')
      response.setHeader('cache-control', 'no-store')
      const { rows } = await ctx.database.pool.query<{
        id: string
        is_example: boolean
        archived_at: Date | null
        lifecycle_revision: number
        signature: string | null
        receipt: TeamLifecycle | null
      }>(
        `SELECT t.id,t.is_example,t.archived_at,t.lifecycle_revision,r.signature,r.receipt
       FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id
       LEFT JOIN team_lifecycle_requests r ON r.team_id=t.id AND r.request_id=$4 AND r.actor=w.owner_id
       WHERE t.id::text=$1 AND w.id=$2 AND w.owner_id=$3`,
        [params.id, owner.workspace.id, owner.userId, id.data],
      )
      const team = rows[0]
      if (!team) throw new HttpError(404, 'team_not_found')
      if (team.is_example) throw new HttpError(409, 'formal_team_required')
      return {
        teamId: team.id,
        requestId: id.data,
        receipt:
          team.receipt && team.signature ? { ...team.receipt, signature: team.signature } : null,
        current: {
          archivedAt: team.archived_at?.toISOString() ?? null,
          lifecycleRevision: team.lifecycle_revision,
        },
      }
    },
  )
  ctx.http.route(ctx, 'POST', '/api/teams/:id/lifecycle', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'team_owner_required')
    const input = changeTeamLifecycle.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_team_lifecycle')
    const { requestId, action, expectedRevision } = input.data
    return ctx.database.transaction(async (c) => {
      const current = (
        await c.query<{
          id: string
          is_example: boolean
          archived_at: Date | null
          lifecycle_revision: number
        }>(
          'SELECT t.id,t.is_example,t.archived_at,t.lifecycle_revision FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id WHERE t.id::text=$1 AND w.id=$2 AND w.owner_id=$3 FOR NO KEY UPDATE OF t',
          [params.id, owner.workspace.id, owner.userId],
        )
      ).rows[0]
      if (!current) throw new HttpError(404, 'team_not_found')
      if (current.is_example) throw new HttpError(409, 'formal_team_required')
      const signature = sha256(canonicalJson({ action, expectedRevision }))
      const previous = (
        await c.query<{ signature: string; receipt: TeamLifecycle }>(
          'SELECT signature,receipt FROM team_lifecycle_requests WHERE team_id=$1 AND request_id=$2',
          [current.id, requestId],
        )
      ).rows[0]
      if (previous) {
        if (previous.signature !== signature)
          throw new HttpError(409, 'team_lifecycle_request_changed')
        return previous.receipt
      }
      if (current.lifecycle_revision !== expectedRevision)
        throw new HttpError(409, 'team_lifecycle_changed')
      const archive = action === 'archive'
      let receipt: TeamLifecycle = {
        archivedAt: current.archived_at?.toISOString() ?? null,
        lifecycleRevision: expectedRevision,
      }
      if (archive !== Boolean(current.archived_at)) {
        const updated = (
          await c.query<{ archived_at: Date | null; lifecycle_revision: number }>(
            'UPDATE teams SET archived_at=CASE WHEN $2 THEN clock_timestamp() END,lifecycle_revision=lifecycle_revision+1 WHERE id=$1 RETURNING archived_at,lifecycle_revision',
            [current.id, archive],
          )
        ).rows[0]!
        if (archive) {
          await c.query(
            'INSERT INTO team_archives(team_id,revision,started_at) SELECT id,lifecycle_revision,archived_at FROM teams WHERE id=$1',
            [current.id],
          )
          await ctx.parallel('team-archived', c, owner, current.id)
        } else
          await c.query(
            'UPDATE team_archives SET ended_at=GREATEST(clock_timestamp(),started_at) WHERE team_id=$1 AND ended_at IS NULL',
            [current.id],
          )
        receipt = {
          archivedAt: updated.archived_at?.toISOString() ?? null,
          lifecycleRevision: updated.lifecycle_revision,
        }
        await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
      }
      await c.query(
        'INSERT INTO team_lifecycle_requests(team_id,request_id,actor,signature,receipt) VALUES($1,$2,$3,$4,$5)',
        [current.id, requestId, owner.userId, signature, receipt],
      )
      return receipt
    })
  })
}
