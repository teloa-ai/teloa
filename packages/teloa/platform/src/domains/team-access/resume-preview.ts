import type { Context } from 'cordis'
import type { TeamResumePreview } from '@teloa/protocol'
import { backgroundPaused } from '../background-control/index.ts'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam } from '../teams/index.ts'
import type { TeamAccess } from './store.ts'

export function mountTeamResumePreview(ctx: Context, access: TeamAccess) {
  ctx.http.route(
    ctx,
    'GET',
    '/api/teams/:team/lifecycle/resume-preview',
    async (input): Promise<TeamResumePreview> => {
      const owner = await ctx.identity.require(input.request)
      if (input.url.searchParams.has('asEmployee')) throw new HttpError(403, 'team_owner_required')
      input.response.setHeader('cache-control', 'no-store')
      return ctx.database.transaction(async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        const team = await requireFormalTeam(client, owner, input.params.team!)
        if (!team.archivedAt) throw new HttpError(409, 'archived_team_required')
        const ready = await access.readinessIn(client, owner, team.id)
        const { rows: people } = await client.query<{
          resource_id: string
          name: string
          status: 'active' | 'paused'
        }>(
          `SELECT resource_id,name,status FROM team_employees WHERE team_id=$1
         AND status IN ('active','paused') AND retirement_request IS NULL`,
          [team.id],
        )
        // A source can still point to an older Node after the team pairs a replacement.
        const { rows: sources } = await client.query<{
          node_id: string | null
          bound: boolean
          enabled: boolean
          count: number
        }>(
          `SELECT s.node_id,n.node_id IS NOT NULL AS bound,coalesce(k.enabled,false) AS enabled,count(*)::int AS count
         FROM business_sources s JOIN business_sync_rules r ON r.source_id=s.id
         LEFT JOIN business_collection_schedules k ON k.rule_id=r.id
         LEFT JOIN node_bindings n ON n.node_id=s.node_id AND n.team_id=s.team_id
            AND n.workspace_id=$2 AND n.owner_id=$3 AND n.revoked_at IS NULL
         WHERE s.team_id=$1 AND NOT s.is_example GROUP BY s.node_id,bound,coalesce(k.enabled,false)`,
          [team.id, owner.workspace.id, owner.userId],
        )
        const schedules = { platform: 0, node: 0, waitingForNode: 0, disabled: 0 }
        for (const source of sources) {
          if (!source.enabled) schedules.disabled += source.count
          else if (!source.node_id) schedules.platform += source.count
          else {
            schedules.node += source.count
            if (!source.bound || !ctx.nodes?.online(source.node_id))
              schedules.waitingForNode += source.count
          }
        }
        const active = new Map(
          people.filter((p) => p.status === 'active').map((p) => [p.resource_id, p.name]),
        )
        const plans = ready.resources.filter((r) => r.kind === 'plan')
        const enabled = plans.filter((r) => r.enabled).length
        return {
          teamId: team.id,
          lifecycleRevision: team.lifecycleRevision,
          checkedAt: new Date().toISOString(),
          backgroundPaused: await backgroundPaused(client, owner.workspace.id, false),
          environment: ready.nodeId ? (ready.online ? 'online' : 'offline') : 'unpaired',
          employees: { active: active.size, paused: people.length - active.size },
          plans: { enabled, paused: plans.length - enabled },
          schedules,
          needsPreparation: ready.resources
            .filter(
              (r) => r.missing.length > 0 && (active.has(r.id) || (r.kind === 'plan' && r.enabled)),
            )
            .map((r) => ({ resourceId: r.id, title: active.get(r.id) ?? r.title })),
        }
      })
    },
  )
}
