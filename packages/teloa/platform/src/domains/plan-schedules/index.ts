import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { backgroundPaused } from '../background-control/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { Database } from '../storage/index.ts'
import { requireTeam, type TeamScope } from '../teams/index.ts'
import type { PlanOccurrencePage } from '@teloa/protocol'

export interface PlanCadence {
  planId: string
  revision: number
  enabled: boolean
  expression: string
  timezone: string
}
type Lease = { planId: string; lease: string }
const cadence = 's.plan_id AS "planId",s.revision,s.enabled,s.expression,s.timezone'

// The resource lifecycle and the intended Schedule change commit together, including a pause.
export async function configurePlanSchedule(
  client: PoolClient,
  plan: string,
  expression: string,
  enabled: boolean,
  timezone?: string,
  initialTimezone?: string,
) {
  const selected = timezone ?? initialTimezone
  if (
    selected &&
    !(await client.query('SELECT 1 FROM pg_timezone_names WHERE name=$1', [selected])).rowCount
  )
    throw new HttpError(422, 'invalid_schedule_timezone')
  const change = await client.query(
    `INSERT INTO work_plan_schedules AS s(plan_id,expression,timezone,enabled,revision)
    VALUES($1,$2,COALESCE($3,$5,'UTC'),$4,1) ON CONFLICT(plan_id) DO UPDATE SET expression=$2,
    timezone=COALESCE($3,s.timezone),enabled=$4,revision=s.revision+1,effective_at=clock_timestamp(),problem=NULL
    WHERE (s.expression,s.timezone,s.enabled) IS DISTINCT FROM ($2,COALESCE($3,s.timezone),$4)`,
    [plan, expression, timezone ?? null, enabled, initialTimezone ?? null],
  )
  if (change.rowCount)
    await client.query(
      "UPDATE work_plan_occurrences SET state='skipped',reason='schedule_changed' WHERE plan_id=$1 AND state='queued'",
      [plan],
    )
  return !!change.rowCount
}

export async function readPlanOccurrences(
  client: PoolClient,
  owner: TeamScope,
  team: string,
  plan: string,
  before: string | null,
): Promise<PlanOccurrencePage> {
  await requireTeam(client, owner, team)
  const rule = (
    await client.query<{ applied: boolean; problem: string | null }>(
      `SELECT COALESCE(s.applied_revision=s.revision,false) AS applied,s.problem
    FROM team_resources r JOIN team_versions v ON r.version_id=v.id LEFT JOIN work_plan_schedules s ON s.plan_id=r.id
    WHERE r.team_id=$1 AND r.id::text=$2 AND r.kind='plan' AND v.definition->'definition'->>'trigger'='schedule'`,
      [team, plan],
    )
  ).rows[0]
  if (!rule) throw new HttpError(404, 'scheduled_plan_not_found')
  const result = await client.query<PlanOccurrencePage['items'][number]>(
    `SELECT o.id,o.local_slot AS "localTime",o.scheduled_at AS "scheduledAt",o.timezone,o.state,o.reason,a.task_id AS "taskId"
    FROM work_plan_occurrences o LEFT JOIN work_assignments a ON a.occurrence_id=o.id AND a.parent_task IS NULL WHERE o.plan_id=$1 AND
    ($2::text IS NULL OR (o.scheduled_at,o.id)<(SELECT scheduled_at,id FROM work_plan_occurrences WHERE plan_id=$1 AND id::text=$2))
    ORDER BY o.scheduled_at DESC,o.id DESC LIMIT 51`,
    [plan, before],
  )
  const items = result.rows.slice(0, 50)
  return { ...rule, items, next: result.rows.length > 50 ? items.at(-1)!.id : null }
}

export class PlanSchedules {
  constructor(private readonly db: Database) {}
  async claimUpdate() {
    return (
      await this.db.pool.query<Lease>(
        `WITH candidate AS (SELECT plan_id FROM work_plan_schedules WHERE revision<>applied_revision
      AND (lease_until IS NULL OR lease_until<clock_timestamp()) ORDER BY effective_at,plan_id LIMIT 1 FOR UPDATE SKIP LOCKED)
      UPDATE work_plan_schedules s SET lease_id=$1,lease_until=clock_timestamp()+interval '30 seconds' FROM candidate c WHERE s.plan_id=c.plan_id
      RETURNING s.plan_id AS "planId",s.lease_id AS lease`,
        [randomUUID()],
      )
    ).rows[0]
  }
  async reconcile(claim: Lease, publish: (value: PlanCadence) => Promise<'accepted' | 'invalid'>) {
    return this.db.transaction(async (client) => {
      const row = (
        await client.query<PlanCadence>(
          'SELECT ' +
            cadence +
            ' FROM work_plan_schedules s WHERE s.plan_id=$1 AND s.lease_id=$2 FOR UPDATE',
          [claim.planId, claim.lease],
        )
      ).rows[0]
      if (!row) return
      const status = await publish(row)
      await client.query(
        'UPDATE work_plan_schedules SET applied_revision=$2,lease_until=NULL,lease_id=NULL,problem=$3 WHERE plan_id=$1',
        [row.planId, row.revision, status === 'invalid' ? 'invalid_schedule_expression' : null],
      )
      const team = await client.query<{ workspace_id: string }>(
        'SELECT t.workspace_id FROM team_resources r JOIN visible_teams t ON t.id=r.team_id WHERE r.id=$1',
        [row.planId],
      )
      if (team.rows[0])
        await appendWorkbenchChange(client, team.rows[0].workspace_id, { kind: 'workChanged' })
    })
  }
  async fire(
    planId: string,
    revision: number,
    workflowId: string,
    runId: string,
    scheduledAt: string,
    latestAt: string,
  ) {
    return this.db.transaction(async (client) => {
      const rule = (
        await client.query<{
          workspace: string
          timezone: string
          slot: string
          expired: boolean
          effective: boolean
          enabled: boolean
          revision: number
          wasPaused: boolean
          laterSlot: boolean
        }>(
          `SELECT t.workspace_id AS workspace,s.timezone,to_char($2::timestamptz AT TIME ZONE s.timezone,'YYYY-MM-DD"T"HH24:MI:SS') AS slot,
          s.enabled,s.revision,s.effective_at<=$2::timestamptz AS effective,($3::timestamptz>$2::timestamptz AND date_trunc('second',$3::timestamptz AT TIME ZONE s.timezone)<>date_trunc('second',$2::timestamptz AT TIME ZONE s.timezone)) AS "laterSlot",
          COALESCE($2::timestamptz + ((v.definition->'definition'->>'maxAgeSeconds')::int * interval '1 second')<clock_timestamp(),false) AS expired,
          EXISTS(SELECT 1 FROM background_pauses p WHERE p.workspace_id=t.workspace_id AND tstzrange(p.started_at,p.ended_at,'[)') @> $2::timestamptz) AS "wasPaused"
          FROM work_plan_schedules s JOIN team_resources r ON r.id=s.plan_id JOIN visible_teams t ON t.id=r.team_id
          JOIN team_versions v ON v.id=r.version_id WHERE s.plan_id=$1 FOR UPDATE OF s`,
          [planId, scheduledAt, latestAt],
        )
      ).rows[0]
      if (!rule || !rule.enabled || revision !== rule.revision || !rule.effective) return
      const previous = await client.query(
        `SELECT 1 FROM work_plan_occurrences WHERE workflow_id=$1 OR (plan_id=$2 AND timezone=$3 AND local_slot=$4)`,
        [workflowId, planId, rule.timezone, rule.slot],
      )
      if (previous.rowCount) return
      const newer = await client.query(
        'SELECT 1 FROM work_plan_occurrences WHERE plan_id=$1 AND revision=$2 AND scheduled_at>$3 LIMIT 1',
        [planId, revision, scheduledAt],
      )
      const paused = await backgroundPaused(client, rule.workspace)
      const reason =
        paused || rule.wasPaused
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
        `INSERT INTO work_plan_occurrences(id,plan_id,revision,timezone,local_slot,scheduled_at,workflow_id,run_id,state,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          randomUUID(),
          planId,
          revision,
          rule.timezone,
          rule.slot,
          scheduledAt,
          workflowId,
          runId,
          reason ? 'skipped' : 'queued',
          reason,
        ],
      )
      await appendWorkbenchChange(client, rule.workspace, { kind: 'workChanged' })
    })
  }
}
