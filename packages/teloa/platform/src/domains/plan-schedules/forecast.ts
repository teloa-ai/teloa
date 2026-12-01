import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { PlanScheduleSummary } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { Database } from '../storage/index.ts'
import { requireTeam, type TeamScope } from '../teams/index.ts'
import { occurrenceRows } from './occurrences.ts'

type Rule = { planId: string; revision: number; timezone: string }
export type InspectSchedule = (rule: Rule) => Promise<Date[]>

/** Release the SQL lock before contacting Temporal. A changed rule or a replacement claim discards a late answer. */
export async function observeSchedule(database: Database, inspect: InspectSchedule) {
  const claim = randomUUID()
  const rule = (
    await database.pool.query<Rule>(
      `WITH due AS (SELECT s.plan_id FROM work_plan_schedules s JOIN team_resources r ON r.id=s.plan_id JOIN visible_teams t ON t.id=r.team_id
      JOIN workspaces w ON w.id=t.workspace_id WHERE s.enabled AND s.applied_revision=s.revision AND s.problem IS NULL
      AND t.archived_at IS NULL AND NOT w.background_paused AND s.forecast_due_at<=statement_timestamp()
      ORDER BY s.forecast_due_at,s.plan_id LIMIT 1 FOR UPDATE OF s SKIP LOCKED)
     UPDATE work_plan_schedules s SET forecast_claim=$1,forecast_due_at=statement_timestamp()+interval '30 seconds' FROM due
      WHERE s.plan_id=due.plan_id RETURNING s.plan_id AS "planId",s.revision,s.timezone`,
      [claim],
    )
  ).rows[0]
  if (!rule) return false
  let times: Date[] | null = null
  try {
    times = (await inspect(rule)).slice(0, 10)
  } catch {
    // A failed read leaves task dispatch and the schedule itself untouched.
  }
  await database.pool.query(
    `UPDATE work_plan_schedules SET forecast_claim=NULL,forecast_checked_at=statement_timestamp(),forecast_times=$4,
     forecast_due_at=CASE WHEN $4::timestamptz[] IS NULL THEN statement_timestamp()+interval '30 seconds'
       ELSE GREATEST(statement_timestamp()+interval '1 second',LEAST(statement_timestamp()+interval '5 minutes',
         (SELECT max(instant) FROM unnest($4::timestamptz[]) instant))) END
     WHERE plan_id=$1 AND revision=$2 AND forecast_claim=$3`,
    [rule.planId, rule.revision, claim, times],
  )
  return true
}

export async function readScheduleSummary(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  plan: string,
): Promise<PlanScheduleSummary> {
  await requireTeam(client, owner, team)
  // Read the rule, its forecast and its latest business records in a single database snapshot.
  const row = (
    await client.query<PlanScheduleSummary>(
      `SELECT r.id AS "planId",r.team_id AS "teamId",
       statement_timestamp() AS "asOf",s.timezone,s.forecast_checked_at AS "checkedAt",slot.at AS "nextAt",
       CASE WHEN t.archived_at IS NOT NULL THEN 'team-archived' WHEN NOT r.enabled THEN 'paused'
         WHEN w.background_paused THEN 'background-paused' WHEN s.problem IS NOT NULL THEN 'invalid'
         WHEN s.revision IS DISTINCT FROM s.applied_revision OR s.forecast_checked_at IS NULL THEN 'pending'
         WHEN s.forecast_times IS NULL OR s.forecast_checked_at<statement_timestamp()-interval '10 minutes' THEN 'unverified'
         WHEN slot.at IS NOT NULL THEN 'scheduled' WHEN cardinality(s.forecast_times)>0 THEN 'unverified' ELSE 'no-next' END AS state,
       to_jsonb(latest) AS latest,to_jsonb(skipped) AS "lastSkipped"
     FROM team_resources r JOIN team_versions v ON v.id=r.version_id JOIN visible_teams t ON t.id=r.team_id JOIN workspaces w ON w.id=t.workspace_id
     LEFT JOIN work_plan_schedules s ON s.plan_id=r.id
     LEFT JOIN LATERAL (SELECT min(instant) AS at FROM unnest(s.forecast_times) instant WHERE instant>statement_timestamp()) slot ON true
     LEFT JOIN LATERAL (` +
        occurrenceRows +
        ` WHERE o.plan_id=r.id ORDER BY o.scheduled_at DESC,o.id DESC LIMIT 1) latest ON true
     LEFT JOIN LATERAL (` +
        occurrenceRows +
        ` WHERE o.plan_id=r.id AND o.state='skipped' ORDER BY o.scheduled_at DESC,o.id DESC LIMIT 1) skipped ON true
     WHERE r.team_id=$1 AND r.id::text=$2 AND w.id=$3 AND w.owner_id=$4 AND r.kind='plan' AND v.definition#>>'{definition,trigger}'='schedule'`,
      [team, plan, owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'scheduled_plan_not_found')
  if (row.state !== 'scheduled') row.nextAt = null
  return row
}
