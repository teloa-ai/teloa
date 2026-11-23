import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { HandoffSummary } from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { queueTurn } from '../work-queue/index.ts'

export async function requestMaterial(
  client: PoolClient,
  owner: TeamScope,
  h: HandoffSummary,
  reason: string,
  turnId: string | null,
) {
  if (['cancelled', 'completed'].includes(h.state))
    throw new HttpError(409, 'handoff_already_closed')
  await client.query(
    `INSERT INTO work_handoff_material_waits(handoff_id,turn_id,reason)VALUES($1,$2,$3)
    ON CONFLICT(handoff_id) DO UPDATE SET turn_id=COALESCE(work_handoff_material_waits.turn_id,EXCLUDED.turn_id),reason=EXCLUDED.reason`,
    [h.id, turnId, reason],
  )
  if (turnId) await client.query("UPDATE work_tasks SET state='waiting' WHERE id=$1", [h.childTask])
  await client.query(
    `INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)VALUES($1,$2,$3,'handoff-material',$4,'handoff-material',$5)
    ON CONFLICT(workspace_id,source_kind,source_id) DO UPDATE SET resolved_at=NULL,title=EXCLUDED.title`,
    [randomUUID(), owner.userId, owner.workspace.id, h.id, h.title],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
}

export async function clearMaterialWait(client: PoolClient, owner: TeamScope, id: string) {
  const wait = (
    await client.query<{ turn_id: string | null }>(
      'DELETE FROM work_handoff_material_waits WHERE handoff_id=$1 RETURNING turn_id',
      [id],
    )
  ).rows[0]
  if (wait) {
    await client.query(
      "UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE workspace_id=$1 AND source_kind='handoff-material' AND source_id=$2 AND resolved_at IS NULL",
      [owner.workspace.id, id],
    )
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
  }
  return wait?.turn_id
}

/** Only a waiting employee turn needs a successor. Manual notes and duplicate deliveries do not start work. */
export async function resumeWithMaterial(
  client: PoolClient,
  owner: TeamScope,
  h: HandoffSummary,
  turnId: string,
  editionId: string,
) {
  const paused = (
    await client.query<{ version: number }>(
      `SELECT u.base_version AS version FROM work_turns u JOIN work_assignments a ON a.task_id=u.task_id
    JOIN work_tasks t ON t.id=u.task_id WHERE u.id=$1 AND u.task_id=$2 AND NOT a.owner_handles AND t.state IN('pending','running','waiting','paused')
    AND u.base_version=COALESCE((SELECT max(version) FROM work_report_versions v WHERE v.task_id=t.id),0)`,
      [turnId, h.childTask],
    )
  ).rows[0]
  if (!paused) return
  await queueTurn(client, {
    workspace: owner.workspace.id,
    team: h.targetTeam,
    task: h.childTask,
    employee: h.employeeId,
    purpose: 'submit',
    version: paused.version,
    origin: 'material:' + turnId + ':' + editionId,
  })
  await client.query("UPDATE work_tasks SET state='pending' WHERE id=$1 AND state='waiting'", [
    h.childTask,
  ])
}
