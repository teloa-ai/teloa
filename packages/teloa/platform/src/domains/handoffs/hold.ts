import type { PoolClient } from 'pg'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { queueTurn, releaseUnissued, signalTurn } from '../work-queue/index.ts'
import { resolveSourceUpdates } from './source-updates.ts'

/** Call with the source task locked. Several children can wait on the same original review. */
export async function holdSource(
  client: PoolClient,
  owner: TeamScope,
  source: string,
  state: string,
) {
  const hold = await client.query(
    `INSERT INTO work_handoff_holds(source_task,previous_state,suspended_report)
     VALUES($1,$2,(SELECT a.source_id FROM attention_entries a JOIN work_report_versions r ON r.id=a.source_id
       WHERE r.task_id=$1 AND r.status='submitted' AND a.workspace_id=$3 AND a.source_kind='work-report' AND a.resolved_at IS NULL
       ORDER BY r.version DESC LIMIT 1)) ON CONFLICT DO NOTHING RETURNING suspended_report`,
    [source, state, owner.workspace.id],
  )
  if (!hold.rowCount) return
  if (hold.rows[0].suspended_report) {
    await client.query(
      'UPDATE attention_entries SET resolved_at=now() WHERE id=$1 AND workspace_id=$2',
      [hold.rows[0].suspended_report, owner.workspace.id],
    )
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
  }
  if (state !== 'paused')
    await client.query("UPDATE work_tasks SET state='waiting' WHERE id=$1", [source])
  const ready = await client.query<{ id: string }>(
    "SELECT id FROM work_turns WHERE task_id=$1 AND status='ready' AND issued_at IS NULL FOR UPDATE",
    [source],
  )
  await releaseUnissued(
    client,
    ready.rows.map((r) => r.id),
  )
  for (const turn of ready.rows) await signalTurn(client, turn.id)
}

export async function releaseSource(
  client: PoolClient,
  owner: TeamScope,
  row: { id: string; source: string },
) {
  await resolveSourceUpdates(client, owner, row.id, 'closed', '')
  const settled = await client.query<{ final_report_id: string | null }>(
    'UPDATE work_handoffs SET settled_at=COALESCE(settled_at,clock_timestamp()) WHERE id=$1 RETURNING final_report_id',
    [row.id],
  )
  if (settled.rows[0]?.final_report_id === null) await restoreSource(client, owner, row.source)
}
export async function restoreSource(client: PoolClient, owner: TeamScope, source: string) {
  const unresolved = await client.query(
    "SELECT 1 FROM work_handoffs WHERE source_task=$1 AND final_report_id IS NULL AND settled_at IS NULL UNION ALL SELECT 1 FROM work_handoff_intents WHERE source_task=$1 AND status='pending' LIMIT 1",
    [source],
  )
  if (unresolved.rowCount) return
  const hold = (
    await client.query<{
      previous_state: string
      suspended_report: string | null
      resume_turn: string | null
    }>(
      'DELETE FROM work_handoff_holds WHERE source_task=$1 RETURNING previous_state,suspended_report,resume_turn',
      [source],
    )
  ).rows[0]
  if (!hold) return
  const restored = await client.query(
    "UPDATE work_tasks SET state=$2 WHERE id=$1 AND state='waiting'",
    [source, hold.previous_state],
  )
  if (hold.resume_turn) {
    const turn = (
      await client.query<{ team: string; employee: string; version: number }>(
        `SELECT u.team_id AS team,u.employee_id AS employee,u.base_version AS version FROM work_turns u
      JOIN work_assignments a ON a.task_id=u.task_id AND a.employee_id=u.employee_id AND NOT a.owner_handles JOIN work_tasks t ON t.id=a.task_id
      WHERE u.id=$1 AND t.id=$2 AND t.state IN('waiting','pending','running','paused') AND u.base_version=COALESCE((SELECT max(version) FROM work_report_versions WHERE task_id=t.id),0)`,
        [hold.resume_turn, source],
      )
    ).rows[0]
    if (turn) {
      await queueTurn(client, {
        workspace: owner.workspace.id,
        task: source,
        team: turn.team,
        employee: turn.employee,
        purpose: 'submit',
        version: turn.version,
        origin: 'handoff-return:' + hold.resume_turn,
      })
      await client.query(
        "UPDATE work_tasks SET state='pending' WHERE id=$1 AND state IN('running','waiting')",
        [source],
      )
    }
  }
  if (restored.rowCount && hold.previous_state === 'awaiting-review' && hold.suspended_report) {
    await client.query(
      `UPDATE attention_entries a SET resolved_at=NULL FROM work_report_versions r WHERE a.id=$1 AND a.workspace_id=$2 AND r.id=a.id AND r.status='submitted'`,
      [hold.suspended_report, owner.workspace.id],
    )
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
  }
  await client.query(
    "INSERT INTO workflow_notifications(execution_id,kind) SELECT execution_id,'refresh' FROM work_turns WHERE task_id=$1 AND status='queued' AND execution_id IS NOT NULL",
    [source],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
}
