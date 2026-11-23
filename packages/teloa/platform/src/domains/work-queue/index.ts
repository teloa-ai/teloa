import { backgroundPaused } from '../background-control/index.ts'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { Binding, PersistentEvent } from '@teloa/protocol/node'
import { ControlError } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { Database } from '../storage/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

export type TurnPurpose = 'submit' | 'review'
export type TurnStatus =
  'pending' | 'queued' | 'ready' | 'running' | 'received' | 'done' | 'blocked' | 'cancelled'
export type TurnState = {
  id: string
  workspace_id: string
  team_id: string
  task_id: string
  employee_id: string
  purpose: TurnPurpose
  base_version: number
  report_id: string | null
  status: TurnStatus
  reason: string | null
  node_id: string | null
  node_online: boolean
  model_id: string | null
  account_id: string | null
  issued_at: Date | null
  stop_requested_at: Date | null
  claim_digest: string | null
  input_digest: string | null
}
export const terminalTurn = (status: TurnStatus) =>
  ['done', 'blocked', 'cancelled'].includes(status)
export async function queueTurn(
  client: PoolClient,
  input: {
    workspace: string
    team: string
    task: string
    employee: string
    purpose: TurnPurpose
    version: number
    reportId?: string
    origin: string
  },
) {
  await client.query('INSERT INTO work_capacity(workspace_id)VALUES($1)ON CONFLICT DO NOTHING', [
    input.workspace,
  ])
  const limit = (
    await client.query<{ queue_limit: number }>(
      'SELECT queue_limit FROM work_capacity WHERE workspace_id=$1 FOR UPDATE',
      [input.workspace],
    )
  ).rows[0]!.queue_limit
  const count = (
    await client.query<{ n: number }>(
      "SELECT COUNT(*)::int AS n FROM work_turns WHERE workspace_id=$1 AND status IN('pending','queued','ready','running','received')",
      [input.workspace],
    )
  ).rows[0]!.n
  if (count >= limit && input.origin === 'initial') throw new HttpError(429, 'work_queue_full')
  await client.query('INSERT INTO work_budgets(task_id)VALUES($1)ON CONFLICT DO NOTHING', [
    input.task,
  ])
  await client.query(
    'INSERT INTO work_turns(id,workspace_id,team_id,task_id,employee_id,purpose,base_version,report_id,origin,status,reason)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)ON CONFLICT(task_id,origin)DO NOTHING',
    [
      randomUUID(),
      input.workspace,
      input.team,
      input.task,
      input.employee,
      input.purpose,
      input.version,
      input.reportId ?? null,
      input.origin,
      count >= limit ? 'blocked' : 'pending',
      count >= limit ? 'work_queue_full' : null,
    ],
  )
}
export async function retireTurns(
  client: PoolClient,
  taskId: string,
  purpose: TurnPurpose | null,
  reason: string,
) {
  const turns = await client.query<{ id: string }>(
    `UPDATE work_turns SET status='cancelled',reason=$3,decided_at=clock_timestamp()
    WHERE task_id=$1 AND ($2::text IS NULL OR purpose=$2) AND status NOT IN('done','blocked','cancelled') RETURNING id`,
    [taskId, purpose, reason],
  )
  for (const { id } of turns.rows) {
    // A command that reached the Node can still return durable usage. Acknowledge it without applying its result.
    await client.query(
      "UPDATE executions e SET state='cancelled',review_reason=$2 WHERE e.id=$1 AND NOT EXISTS(SELECT 1 FROM execution_commands c WHERE c.execution_id=e.id AND c.first_dispatch IS NOT NULL)",
      [id, reason],
    )
    await signalTurn(client, id)
  }
}
export async function signalTurn(client: PoolClient, id: string) {
  await client.query(
    "INSERT INTO workflow_notifications(execution_id,kind) SELECT execution_id,'refresh' FROM work_turns WHERE id=$1 AND execution_id IS NOT NULL",
    [id],
  )
}
export async function blockTurn(client: PoolClient, turn: TurnState, reason: string) {
  await client.query(
    "UPDATE work_turns SET status='blocked',reason=$2,decided_at=clock_timestamp() WHERE id=$1",
    [turn.id, reason],
  )
  await client.query(
    "UPDATE work_tasks SET state='blocked' WHERE id=$1 AND state NOT IN ('completed','cancelled','paused')",
    [turn.task_id],
  )
  await client.query("UPDATE executions SET state='needs-review',review_reason=$2 WHERE id=$1", [
    turn.id,
    reason,
  ])
  await signalTurn(client, turn.id)
}
/** Give back an unused slot. An already-issued input still belongs to its original turn. */
export async function releaseUnissued(client: PoolClient, turnIds: string[]) {
  if (!turnIds.length) return
  const released = await client.query<{ id: string }>(
    "UPDATE work_turns SET status='queued',next_check=NULL WHERE id=ANY($1::uuid[]) AND status='ready' AND issued_at IS NULL RETURNING id",
    [turnIds],
  )
  if (released.rowCount)
    await client.query("UPDATE executions SET state='waiting' WHERE id=ANY($1::uuid[])", [
      released.rows.map((r) => r.id),
    ])
}
export async function refreshWorkerAvailability(db: Database, online: string[]) {
  await db.transaction(async (client) => {
    const changed = await client.query<{ id: string; node_online: boolean }>(
      `UPDATE work_turns SET node_online=(node_id=ANY($1::uuid[])) WHERE status IN('queued','ready') AND node_id IS NOT NULL AND node_online IS DISTINCT FROM (node_id=ANY($1::uuid[])) RETURNING id,node_online`,
      [online],
    )
    await releaseUnissued(
      client,
      changed.rows.filter((row) => !row.node_online).map((row) => row.id),
    )
    for (const row of changed.rows) await signalTurn(client, row.id)
  })
}
export async function receiveTurn(
  client: PoolClient,
  b: Binding,
  id: string,
  data: Extract<PersistentEvent['data'], { kind: 'workAnswer' | 'failed' | 'cancelled' }>,
) {
  const turn = (
    await client.query<TurnState>(
      'SELECT * FROM work_turns WHERE execution_id=$1 AND node_id=$2 AND team_id=$3 AND workspace_id=$4 FOR UPDATE',
      [id, b.nodeId, b.teamId, b.workspaceId],
    )
  ).rows[0]
  if (!turn) return false
  await client.query(
    'UPDATE work_turns SET finished_at=COALESCE(finished_at,clock_timestamp()) WHERE id=$1',
    [id],
  )
  if (terminalTurn(turn.status)) {
    if (
      data.kind === 'workAnswer' &&
      turn.issued_at &&
      data.answer.action === turn.purpose &&
      data.usage
    )
      await client.query('UPDATE work_turns SET usage=COALESCE(usage,$2) WHERE id=$1', [
        id,
        data.usage,
      ])
    return true
  }
  if (data.kind === 'workAnswer') {
    if (!turn.issued_at || data.answer.action !== turn.purpose)
      throw new ControlError('turn_scope_rejected')
    await client.query("UPDATE work_turns SET status='received',answer=$2,usage=$3 WHERE id=$1", [
      id,
      data.answer,
      data.usage,
    ])
  } else if (data.kind === 'cancelled' && turn.stop_requested_at) {
    await client.query(
      "UPDATE work_turns SET status='cancelled',reason='pause_acknowledged',decided_at=clock_timestamp() WHERE id=$1",
      [id],
    )
    await client.query("UPDATE work_tasks SET state='waiting' WHERE id=$1 AND state='running'", [
      turn.task_id,
    ])
    await signalTurn(client, id)
  } else await blockTurn(client, turn, data.kind === 'cancelled' ? 'turn_stopped' : data.reason)
  return true
}
/** A Workflow owns one turn; the business database admits it against the workspace and Node capacity. */
export class TurnAdmission {
  private readonly db: Database
  constructor(db: Database) {
    this.db = db
  }
  async advance(id: string, runId: string) {
    return this.db.transaction(async (client) => {
      const turn = (
        await client.query<TurnState>('SELECT * FROM work_turns WHERE id=$1 FOR UPDATE', [id])
      ).rows[0]
      if (!turn) throw new Error('Unknown team execution')
      const save = await client.query(
        'UPDATE executions SET workflow_run_id=COALESCE(workflow_run_id,$2) WHERE id=$1 AND (workflow_run_id IS NULL OR workflow_run_id=$2)',
        [id, runId],
      )
      if (!save.rowCount) throw new Error('Unrelated workflow run')
      if (terminalTurn(turn.status)) return { state: 'finished' as const }
      if (await backgroundPaused(client, turn.workspace_id)) {
        if (turn.status === 'ready' && !turn.issued_at) await releaseUnissued(client, [turn.id])
        return { state: 'waiting' as const }
      }
      if (turn.status !== 'queued') return { state: 'waiting' as const }
      const config = (
        await client.query<{ total_rounds: number | null; concurrent: number; per_node: number }>(
          'SELECT * FROM work_capacity WHERE workspace_id=$1 FOR UPDATE',
          [turn.workspace_id],
        )
      ).rows[0]!
      const work = (
        await client.query<{ state: string; rounds: number | null; auto_ceiling: number | null }>(
          'SELECT t.state,b.rounds,b.auto_ceiling FROM work_tasks t JOIN work_budgets b ON b.task_id=t.id WHERE t.id=$1',
          [turn.task_id],
        )
      ).rows[0]!
      if (work.state === 'cancelled' || work.state === 'completed') {
        await client.query(
          "UPDATE work_turns SET status='cancelled',reason='task_closed' WHERE id=$1",
          [id],
        )
        return { state: 'finished' as const }
      }
      const waiting = { state: 'waiting' as const, wakeAt: Date.now() + 10000 }
      if (work.state === 'paused' || !turn.node_online) return { state: 'waiting' as const }
      const usage = (
        await client.query<{
          global: number
          local: number
          active: number
          on_node: number
          earlier: boolean
        }>(
          `SELECT
        count(*) FILTER(WHERE issued_at IS NOT NULL OR status='ready')::int AS global,
        count(*) FILTER(WHERE task_id=$2 AND (issued_at IS NOT NULL OR status='ready'))::int AS local,
        count(*) FILTER(WHERE status='ready' OR (issued_at IS NOT NULL AND finished_at IS NULL AND status IN('running','cancelled')))::int AS active,
        count(*) FILTER(WHERE (status='ready' OR (issued_at IS NOT NULL AND finished_at IS NULL AND status IN('running','cancelled'))) AND node_id=$3)::int AS on_node,
        COALESCE(bool_or(status='queued' AND node_online AND node_id=$3 AND reason IS DISTINCT FROM 'work_quota' AND NOT EXISTS(SELECT 1 FROM work_tasks t WHERE t.id=work_turns.task_id AND t.state='paused') AND (created_at,id)<(SELECT created_at,id FROM work_turns WHERE id=$4)),false) AS earlier
        FROM work_turns WHERE workspace_id=$1`,
          [turn.workspace_id, turn.task_id, turn.node_id, id],
        )
      ).rows[0]!
      if (usage.active >= config.concurrent || usage.on_node >= config.per_node || usage.earlier)
        return waiting
      const needsGlobal = config.total_rounds !== null && usage.global >= config.total_rounds
      let needsWork = work.rounds !== null && usage.local >= work.rounds
      if (
        !needsGlobal &&
        needsWork &&
        work.auto_ceiling !== null &&
        usage.local < work.auto_ceiling
      ) {
        await client.query('UPDATE work_budgets SET rounds=$2,version=version+1 WHERE task_id=$1', [
          turn.task_id,
          usage.local + 1,
        ])
        await client.query(
          "INSERT INTO work_budget_decisions(task_id,workspace_id,turn_id,kind,previous_value,next_value)VALUES($1,$2,$3,'automatic',$4,$5)",
          [turn.task_id, turn.workspace_id, id, work.rounds, usage.local + 1],
        )
        needsWork = false
      }
      if (needsGlobal || needsWork) {
        if (turn.reason !== 'work_quota') {
          await client.query("UPDATE work_turns SET reason='work_quota' WHERE id=$1", [id])
          await client.query("UPDATE work_tasks SET state='waiting' WHERE id=$1", [turn.task_id])
          await client.query(
            "INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)SELECT $1,w.owner_id,w.id,'work-quota',$1,'quota',t.title FROM workspaces w,work_tasks t WHERE w.id=$2 AND t.id=$3 ON CONFLICT(workspace_id,source_kind,source_id)DO UPDATE SET resolved_at=NULL",
            [id, turn.workspace_id, turn.task_id],
          )
          await appendWorkbenchChange(client, turn.workspace_id, { kind: 'attentionChanged' })
        }
        return { state: 'waiting' as const }
      }
      await client.query("UPDATE work_turns SET status='ready',reason=NULL WHERE id=$1", [id])
      if (turn.reason === 'work_quota')
        await client.query("UPDATE work_tasks SET state=$2 WHERE id=$1 AND state='waiting'", [
          turn.task_id,
          turn.purpose === 'review' ? 'awaiting-review' : 'pending',
        ])
      await client.query("UPDATE executions SET state='queued' WHERE id=$1", [id])
      await client.query(
        'UPDATE attention_entries SET resolved_at=now() WHERE id=$1 AND resolved_at IS NULL',
        [id],
      )
      if (turn.reason === 'work_quota')
        await appendWorkbenchChange(client, turn.workspace_id, { kind: 'attentionChanged' })
      return { state: 'waiting' as const }
    })
  }
}
