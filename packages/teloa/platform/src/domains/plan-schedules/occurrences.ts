import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { appendWorkbenchChange } from '../events/index.ts'
import { backgroundPaused } from '../background-control/index.ts'
import { teamAcceptsWork } from '../teams/index.ts'

export type MissedSlots = { lastSlot: string; count: number }
export const occurrenceRows = `SELECT o.id,o.local_slot AS "localTime",o.scheduled_at AS "scheduledAt",o.timezone,
  o.state,o.reason,o.missed_count AS "missedCount",a.task_id AS "taskId"
  FROM work_plan_occurrences o LEFT JOIN work_assignments a ON a.occurrence_id=o.id AND a.parent_task IS NULL`
export async function recordOccurrence(
  client: PoolClient,
  planId: string,
  revision: number,
  workflowId: string | null,
  runId: string | null,
  scheduledAt: string,
  latestAt: string,
  missed: MissedSlots | null = null,
) {
  const rule = (
    await client.query<{
      workspace: string
      team: string
      timezone: string
      slot: string
      expired: boolean
      effective: boolean
      enabled: boolean
      revision: number
      wasPaused: boolean
      wasArchived: boolean
      laterSlot: boolean
    }>(
      `SELECT t.workspace_id AS workspace,t.id AS team,s.timezone,to_char($2::timestamptz AT TIME ZONE s.timezone,'YYYY-MM-DD"T"HH24:MI:SS') AS slot,
          s.enabled,s.revision,s.effective_at<=$2::timestamptz AS effective,($3::timestamptz>$2::timestamptz AND date_trunc('second',$3::timestamptz AT TIME ZONE s.timezone)<>date_trunc('second',$2::timestamptz AT TIME ZONE s.timezone)) AS "laterSlot",
          COALESCE($2::timestamptz + ((v.definition->'definition'->>'maxAgeSeconds')::int * interval '1 second')<clock_timestamp(),false) AS expired,
          EXISTS(SELECT 1 FROM background_pauses p WHERE p.workspace_id=t.workspace_id AND tstzrange(p.started_at,p.ended_at,'[)') @> $2::timestamptz) AS "wasPaused",
          EXISTS(SELECT 1 FROM team_archives a WHERE a.team_id=t.id AND (a.ended_at IS NULL OR $2::timestamptz<a.ended_at)) AS "wasArchived"
          FROM work_plan_schedules s JOIN team_resources r ON r.id=s.plan_id JOIN visible_teams t ON t.id=r.team_id
          JOIN team_versions v ON v.id=r.version_id WHERE s.plan_id=$1 FOR UPDATE OF s`,
      [planId, scheduledAt, latestAt],
    )
  ).rows[0]
  if (!rule || !rule.enabled || revision !== rule.revision || !rule.effective) return
  const localSlot = missed?.lastSlot ?? rule.slot
  const previous = await client.query(
    `SELECT 1 FROM work_plan_occurrences WHERE workflow_id=$1 OR (plan_id=$2 AND timezone=$3 AND local_slot=$4)`,
    [workflowId, planId, rule.timezone, localSlot],
  )
  if (previous.rowCount) return
  const newer = await client.query(
    'SELECT 1 FROM work_plan_occurrences WHERE plan_id=$1 AND revision=$2 AND (scheduled_at>$3 OR ($4::boolean AND scheduled_at=$3 AND workflow_id IS NOT NULL)) LIMIT 1',
    [planId, revision, scheduledAt, !!missed],
  )
  const paused = await backgroundPaused(client, rule.workspace)
  const reason =
    rule.wasArchived || !(await teamAcceptsWork(client, rule.team))
      ? 'team_archived'
      : paused || rule.wasPaused
        ? 'workspace_paused'
        : rule.expired
          ? 'schedule_expired'
          : newer.rowCount || rule.laterSlot
            ? 'coalesced'
            : null
  if (!reason)
    await client.query(
      "UPDATE work_plan_occurrences SET state='skipped',reason='coalesced' WHERE plan_id=$1 AND state='queued'",
      [planId],
    )
  await client.query(
    `INSERT INTO work_plan_occurrences(id,plan_id,revision,timezone,local_slot,scheduled_at,workflow_id,run_id,state,reason,missed_count)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      randomUUID(),
      planId,
      revision,
      rule.timezone,
      localSlot,
      scheduledAt,
      workflowId,
      runId,
      reason ? 'skipped' : 'queued',
      reason,
      missed?.count ?? 0,
    ],
  )
  await appendWorkbenchChange(client, rule.workspace, { kind: 'workChanged' })
}
