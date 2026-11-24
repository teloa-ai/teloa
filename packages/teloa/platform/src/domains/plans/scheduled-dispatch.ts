import type { Context } from 'cordis'
import { backgroundPaused } from '../background-control/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { planRoute } from './plan-route.ts'
import { teamAcceptsWork } from '../teams/index.ts'

/** The database owns task creation. A tick never runs tools or waits in Temporal for an employee's report. */
export function dispatchScheduledWork(ctx: Context) {
  return ctx.database.transaction(async (client) => {
    const pick = (
      await client.query<{ plan: string; team: string; workspace: string; owner: string }>(
        `SELECT r.id AS plan,t.id AS team,w.id AS workspace,w.owner_id AS owner FROM team_resources r JOIN visible_teams t ON t.id=r.team_id
      JOIN workspaces w ON w.id=t.workspace_id JOIN work_plan_occurrences o ON o.plan_id=r.id AND o.state='queued'
      WHERE r.enabled AND t.archived_at IS NULL AND NOT w.background_paused AND NOT EXISTS(SELECT 1 FROM work_assignments a JOIN work_tasks task ON task.id=a.task_id
        WHERE a.plan_id=r.id AND task.state NOT IN ('completed','cancelled'))
      ORDER BY o.scheduled_at,o.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED`,
      )
    ).rows[0]
    if (!pick || !(await teamAcceptsWork(client, pick.team))) return false
    const owner = { userId: pick.owner, workspace: { id: pick.workspace } }
    const route = await planRoute(ctx, client, pick.team, pick.plan, null)
    const row = (
      await client.query<{
        id: string
        enabled: boolean
        expired: boolean
        paused: boolean
        archived: boolean
      }>(
        `SELECT o.id,s.enabled AND o.revision=s.revision AS enabled,COALESCE(o.scheduled_at+$2::int*interval '1 second'<clock_timestamp(),false) AS expired,
      EXISTS(SELECT 1 FROM background_pauses p WHERE p.workspace_id=$3 AND (p.ended_at IS NULL OR p.ended_at>=o.scheduled_at)
        AND p.started_at<=clock_timestamp()) AS paused,
      EXISTS(SELECT 1 FROM team_archives a WHERE a.team_id=$4 AND (a.ended_at IS NULL OR o.scheduled_at<a.ended_at)) AS archived
      FROM work_plan_schedules s JOIN work_plan_occurrences o ON o.plan_id=s.plan_id WHERE s.plan_id=$1 AND o.state='queued' FOR UPDATE OF s,o`,
        [pick.plan, route.definition.maxAgeSeconds ?? null, pick.workspace, pick.team],
      )
    ).rows[0]
    if (!row) return false
    const paused = await backgroundPaused(client, pick.workspace)
    const reason = row.archived
      ? 'team_archived'
      : paused || row.paused
        ? 'workspace_paused'
        : !row.enabled || !route.enabled
          ? 'schedule_changed'
          : row.expired
            ? 'schedule_expired'
            : !route.activeEmployee
              ? 'assigned_employee_paused'
              : route.reviewerRetiring
                ? 'reviewer_unavailable'
                : null
    if (reason) {
      await client.query("UPDATE work_plan_occurrences SET state='skipped',reason=$2 WHERE id=$1", [
        row.id,
        reason,
      ])
      await appendWorkbenchChange(client, pick.workspace, { kind: 'workChanged' })
    } else {
      const previous = (
        await client.query<{ id: string }>(
          `SELECT a.task_id AS id FROM work_assignments a JOIN work_plan_occurrences o ON o.id=a.occurrence_id
        WHERE a.plan_id=$1 AND a.parent_task IS NULL ORDER BY o.scheduled_at DESC LIMIT 1`,
          [pick.plan],
        )
      ).rows[0]
      const prior = previous
        ? await ctx.assignments.get(client, owner, pick.team, previous.id)
        : undefined
      await ctx.assignments.create(
        client,
        owner,
        { teamId: pick.team, occurrenceId: row.id },
        route,
        prior,
        false,
      )
      await client.query("UPDATE work_plan_occurrences SET state='assigned' WHERE id=$1", [row.id])
    }
    return true
  })
}
