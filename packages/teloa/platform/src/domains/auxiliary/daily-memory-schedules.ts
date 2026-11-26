import type { Database } from '../storage/index.ts'

export type DailyMemoryCadence = {
  workspace: string
  revision: number
  enabled: boolean
  localTime: string
  timezone: string
}

/** The Worker handles the clock. Only the platform reads messages and decides what may reach a model. */
export class DailyMemorySchedules {
  constructor(private readonly db: Database) {}

  async publishNext(publish: (rule: DailyMemoryCadence) => Promise<void>) {
    return this.db.transaction(async (c) => {
      const { rows } = await c.query<DailyMemoryCadence>(`SELECT workspace_id AS workspace,revision,
        enabled AND EXISTS(SELECT 1 FROM daily_memory_choices g WHERE g.workspace_id=s.workspace_id) AS enabled,
        to_char(local_time,'HH24:MI') AS "localTime",timezone
        FROM daily_memory_settings s WHERE revision<>applied_revision
        ORDER BY effective_at LIMIT 1 FOR UPDATE OF s SKIP LOCKED`)
      const rule = rows[0]
      if (!rule) return false
      // An uncertain remote reply can be retried with the same Schedule ID and revision.
      await publish(rule)
      await c.query('UPDATE daily_memory_settings SET applied_revision=$2 WHERE workspace_id=$1', [
        rule.workspace,
        rule.revision,
      ])
      return true
    })
  }

  async fire(workspace: string, revision: number, workflow: string, run: string, at: string) {
    await this.db.transaction(async (c) => {
      const rule = await c.query<{ timezone: string }>(
        `SELECT s.timezone FROM daily_memory_settings s JOIN workspaces w ON w.id=s.workspace_id
          WHERE w.id=$1 AND s.revision=$2 AND s.enabled AND NOT w.background_paused
            AND s.effective_at<=$3::timestamptz AND $3::timestamptz<=clock_timestamp()
          FOR SHARE OF s`,
        [workspace, revision, at],
      )
      if (!rule.rows[0] || !workflow.startsWith('memory-' + workspace + '-workflow-')) return
      const tick = await c.query(
        `INSERT INTO daily_memory_ticks(workspace_id,local_day,scheduled_at,workflow_id,run_id)
          VALUES($1,($2::timestamptz AT TIME ZONE $3)::date,$2,$4,$5) ON CONFLICT DO NOTHING`,
        [workspace, at, rule.rows[0].timezone, workflow, run],
      )
      if (!tick.rowCount) return
      await c.query(
        `UPDATE daily_memory_choices SET pending_before=greatest(pending_before,$2::timestamptz)
          WHERE workspace_id=$1 AND selected_at<=$2`,
        [workspace, at],
      )
    })
  }
}
