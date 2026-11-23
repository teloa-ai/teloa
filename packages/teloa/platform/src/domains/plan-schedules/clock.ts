import type { PoolClient } from 'pg'
import { recordOccurrence, type MissedSlots } from './occurrences.ts'

export interface ClockWindow {
  planId: string
  revision: number
  startsAt: number
  endsAt: number
}
/** The Worker checks nominal local seconds against the calendar compiled by the actual Temporal service. */
export type InspectClock = (
  window: ClockWindow,
) => Promise<{ missed: MissedSlots | null; latestAt: string | null }>

export async function checkClockWindow(client: PoolClient, inspect: InspectClock) {
  const row = (
    await client.query<{
      plan: string
      revision: number
      zone: string
      since: Date
      until: Date
      before: number
      after: number
    }>(
      `WITH due AS (SELECT s.plan_id,s.revision,s.timezone,GREATEST(s.effective_at,s.clock_checked_at) AS since,
      LEAST(GREATEST(s.effective_at,s.clock_checked_at)+interval '24 hours',clock_timestamp()) AS until
      FROM work_plan_schedules s JOIN team_resources r ON r.id=s.plan_id JOIN visible_teams t ON t.id=r.team_id
      WHERE s.enabled AND s.problem IS NULL AND s.applied_revision=s.revision AND
        GREATEST(s.effective_at,s.clock_checked_at)<=clock_timestamp()-interval '5 minutes'
      ORDER BY GREATEST(s.effective_at,s.clock_checked_at),s.plan_id LIMIT 1 FOR UPDATE OF s SKIP LOCKED)
    SELECT plan_id AS plan,revision,timezone AS zone,since,until,
      extract(epoch FROM ((since AT TIME ZONE timezone)-(since AT TIME ZONE 'UTC')))::int AS before,
      extract(epoch FROM ((until AT TIME ZONE timezone)-(until AT TIME ZONE 'UTC')))::int AS after FROM due`,
    )
  ).rows[0]
  if (!row) return false
  if (row.after > row.before) {
    // PostgreSQL supplies the transition, including half-hour shifts and skipped dates. Narrow down to one second only on a jump.
    const shift = (
      await client.query<{ at: Date }>(
        `WITH minute AS (
      SELECT instant FROM generate_series(date_trunc('minute',$1::timestamptz),$2::timestamptz+interval '1 minute',interval '1 minute') instant
      WHERE extract(epoch FROM ((instant AT TIME ZONE $3)-(instant AT TIME ZONE 'UTC'))) > $4 ORDER BY instant LIMIT 1)
      SELECT second AS at FROM minute CROSS JOIN LATERAL generate_series(instant-interval '1 minute',instant,interval '1 second') second
      WHERE extract(epoch FROM ((second AT TIME ZONE $3)-(second AT TIME ZONE 'UTC'))) > $4 ORDER BY second LIMIT 1`,
        [row.since, row.until, row.zone, row.before],
      )
    ).rows[0]
    if (!shift) throw new Error('Clock transition could not be resolved')
    const at = shift.at.toISOString()
    const checked = await inspect({
      planId: row.plan,
      revision: row.revision,
      startsAt: shift.at.getTime() + row.before * 1000,
      endsAt: shift.at.getTime() + row.after * 1000,
    })
    if (checked.missed)
      await recordOccurrence(
        client,
        row.plan,
        row.revision,
        null,
        null,
        at,
        checked.latestAt ?? at,
        checked.missed,
      )
  }
  await client.query('UPDATE work_plan_schedules SET clock_checked_at=$2 WHERE plan_id=$1', [
    row.plan,
    row.until,
  ])
  return true
}
