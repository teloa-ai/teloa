import { backgroundPaused } from '../background-control/index.ts'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { AssignmentBudget, ModelPrice, OwnerBasics, ResourcePolicy } from '@teloa/protocol'
import {
  initializeWorkBudget,
  assessResources,
  applyAutomaticResources,
  wakeBudgetWaiters,
  type ResourceReservation,
} from '../work-quotas/index.ts'
import type { Binding, PersistentEvent, HandoffDownload } from '@teloa/protocol/node'
import { answerMatchesTurn, isAssistantReport, ControlError } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { Database } from '../storage/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { defaultTeamEnvironment } from '../teams/index.ts'

export type TurnPurpose = 'submit' | 'review'
export type TurnStatus =
  'pending' | 'queued' | 'ready' | 'running' | 'received' | 'done' | 'blocked' | 'cancelled'
export type TurnState = {
  id: string
  owner_basics: OwnerBasics | null
  project_membership_id: string | null
  employee_profile: import('../employee-profiles/index.ts').EmployeeWorkProfile | null
  workspace_id: string
  team_id: string
  task_id: string
  employee_id: string | null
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
  wait_gaps: string[] | null
  material_edit: boolean
  record_entry_grants: string[] | null
  record_change_grants: string[] | null
  material_tools: boolean
  skill_resources: string[] | null
  handoff_files: HandoffDownload[] | null
  material_handoff: string | null
  delegation_rules: import('@teloa/protocol').HandoffRuleOffer[] | null
  material_edition: number | null
  input_estimate: number | null
  price: ModelPrice | null
  reservation: ResourceReservation | null
  admitted_versions: number[] | null
}
export const terminalTurn = (status: TurnStatus) =>
  ['done', 'blocked', 'cancelled'].includes(status)
/** Resolve the stored author of a new record; keep the turn active through the write. */
export async function recordToolTurn(
  client: PoolClient,
  workspace: string,
  team: string,
  turn: string,
  mode: 'entry' | 'changes' = 'entry',
) {
  const column = mode === 'entry' ? 'record_entry_grants' : 'record_change_grants'
  const { rows } = await client.query<{ employeeId: string; taskId: string; grants: string[] }>(
    `SELECT employee_id AS "employeeId", task_id AS "taskId", ${column} AS grants FROM work_turns
     WHERE id::text=$1 AND workspace_id=$2 AND team_id=$3 AND employee_id IS NOT NULL AND purpose='submit'
       AND status='running' AND issued_at IS NOT NULL AND stop_requested_at IS NULL AND cardinality(${column})>0 FOR SHARE`,
    [turn, workspace, team],
  )
  if (!rows[0])
    throw new HttpError(
      403,
      mode === 'entry' ? 'record_entry_not_offered' : 'record_change_not_offered',
    )
  return rows[0]
}

export async function queueTurn(
  client: PoolClient,
  input: {
    workspace: string
    team: string
    task: string
    employee: string | null
    purpose: TurnPurpose
    version: number
    reportId?: string
    origin: string
    budget?: AssignmentBudget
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
  // A cross-team reviewer executes with the account and Node of the reviewer's own team.
  let environmentTeam = input.team
  if (input.purpose === 'review') {
    const target = (
      await client.query<{ team: string }>(
        `SELECT e.team_id AS team FROM team_employees e JOIN teams s ON s.id=e.team_id
      JOIN work_assignments a ON a.task_id=$3 AND a.team_id=$4 AND a.reviewer->>'employeeId'=e.id::text
      WHERE e.id=$1 AND s.workspace_id=$2 FOR SHARE OF e`,
        [input.employee, input.workspace, input.task, input.team],
      )
    ).rows[0]
    if (!target) throw new HttpError(409, 'work_reviewer_changed')
    environmentTeam = target.team
    if (environmentTeam !== input.team) {
      const environment = await defaultTeamEnvironment(client, environmentTeam)
      await client.query(
        `INSERT INTO work_review_places(task_id,team_id,environment_id,directory)
         VALUES($1,$2,$3,(SELECT profile->>'directory' FROM node_bindings WHERE environment_id=$3 AND revoked_at IS NULL))
         ON CONFLICT(task_id,team_id) DO NOTHING`,
        [input.task, environmentTeam, environment],
      )
    }
  }
  // Further submissions and reviews by this employee keep the role first attached to this task.
  const profile = input.employee
    ? (
        await client.query<{ role: NonNullable<TurnState['employee_profile']> }>(
          `SELECT coalesce((SELECT employee_profile FROM work_turns WHERE task_id=$1 AND employee_id=p.id
       AND employee_profile IS NOT NULL ORDER BY created_at,id LIMIT 1),p.role) AS role
       FROM employee_work_roles p WHERE p.id=$2 AND p.team_id=$3 AND p.workspace_id=$4`,
          [input.task, input.employee, environmentTeam, input.workspace],
        )
      ).rows[0]
    : null
  if (input.employee && !profile) throw new HttpError(409, 'employee_unavailable')
  await initializeWorkBudget(client, input.workspace, input.task, input.budget)
  await client.query(
    'INSERT INTO work_turns(id,workspace_id,team_id,task_id,employee_id,purpose,base_version,report_id,origin,status,reason,employee_profile)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)ON CONFLICT(task_id,origin)DO NOTHING',
    [
      randomUUID(),
      input.workspace,
      environmentTeam,
      input.task,
      input.employee,
      input.purpose,
      input.version,
      input.reportId ?? null,
      input.origin,
      count >= limit ? 'blocked' : 'pending',
      count >= limit ? 'work_queue_full' : null,
      profile?.role ?? null,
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
/** An issued turn without a settled result prevents a new turn for that same purpose and report edition. */
export const unsettledIssuedTurns =
  "SELECT id,task_id,purpose,base_version,issued_at FROM work_turns WHERE status='blocked' AND issued_at IS NOT NULL"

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
  await appendWorkbenchChange(client, turn.workspace_id, { kind: 'workChanged' })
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
    await client.query<TurnState & { brief_id: string | null }>(
      `SELECT u.*,a.brief_id FROM work_turns u JOIN work_assignments a ON a.task_id=u.task_id
       WHERE u.execution_id=$1 AND u.node_id=$2 AND u.workspace_id=$4 AND
         ((u.employee_id IS NOT NULL AND u.team_id=$3::uuid) OR (u.employee_id IS NULL AND $3 IS NULL AND a.assistant_environment=$5))
       FOR UPDATE OF u`,
      [id, b.nodeId, b.teamId, b.workspaceId, b.environmentId],
    )
  ).rows[0]
  if (!turn) return false
  if (
    data.kind === 'workAnswer' &&
    (!turn.issued_at ||
      (turn.employee_id === null &&
        (!turn.brief_id || !isAssistantReport(data.answer, turn.brief_id))) ||
      !answerMatchesTurn(
        data.answer,
        turn.purpose,
        turn.wait_gaps,
        turn.material_handoff,
        turn.delegation_rules ? turn.task_id : null,
      ))
  )
    throw new ControlError('turn_scope_rejected')
  await client.query(
    `UPDATE work_turns SET finished_at=COALESCE(finished_at,clock_timestamp()),usage=COALESCE(usage,$2),
     elapsed_ms=COALESCE(elapsed_ms,$3),billed=COALESCE(billed,$4) WHERE id=$1`,
    [
      id,
      turn.issued_at ? (data.usage ?? null) : null,
      turn.issued_at ? (data.meter?.elapsedMs ?? null) : null,
      turn.issued_at ? (data.meter?.billed ?? null) : null,
    ],
  )
  await wakeBudgetWaiters(client, turn.workspace_id)
  if (terminalTurn(turn.status)) return true
  if (data.kind === 'workAnswer') {
    await client.query("UPDATE work_turns SET status='received',answer=$2 WHERE id=$1", [
      id,
      data.answer,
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
        await client.query<TurnState>(
          'SELECT u.* FROM work_tasks t JOIN work_turns u ON u.task_id=t.id WHERE u.id=$1 FOR NO KEY UPDATE OF t,u',
          [id],
        )
      ).rows[0]
      if (!turn) throw new Error('Unknown team execution')
      const save = await client.query(
        'UPDATE executions SET workflow_run_id=COALESCE(workflow_run_id,$2) WHERE id=$1 AND (workflow_run_id IS NULL OR workflow_run_id=$2)',
        [id, runId],
      )
      if (!save.rowCount) throw new Error('Unrelated workflow run')
      if (terminalTurn(turn.status)) return { state: 'finished' as const }
      if (
        (await backgroundPaused(client, turn.workspace_id)) ||
        (
          await client.query('SELECT 1 FROM work_handoff_holds WHERE source_task=$1', [
            turn.task_id,
          ])
        ).rowCount
      ) {
        if (turn.status === 'ready' && !turn.issued_at) await releaseUnissued(client, [turn.id])
        return { state: 'waiting' as const }
      }
      if (turn.status !== 'queued') return { state: 'waiting' as const }
      const config = (
        await client.query<{
          resources: ResourcePolicy
          total_rounds: number | null
          concurrent: number
          per_node: number
          version: number
        }>('SELECT * FROM work_capacity WHERE workspace_id=$1 FOR UPDATE', [turn.workspace_id])
      ).rows[0]!
      const work = (
        await client.query<{
          state: string
          rounds: number | null
          auto_ceiling: number | null
          version: number
          resources: ResourcePolicy
          plan_resources: ResourcePolicy
          plan_id: string | null
          plan_rounds: number | null
          plan_ceiling: number | null
          plan_version: number
        }>(
          `SELECT t.state,b.rounds,b.auto_ceiling,b.version,b.resources,p.resources AS plan_resources,p.plan_id,p.rounds AS plan_rounds,p.auto_ceiling AS plan_ceiling,COALESCE(p.version,0) AS plan_version
          FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id LEFT JOIN LATERAL (SELECT * FROM work_plan_budgets WHERE plan_id=a.plan_id FOR NO KEY UPDATE) p ON true
          JOIN work_budgets b ON b.task_id=t.id WHERE t.id=$1 FOR NO KEY UPDATE OF b`,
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
          plan: number
          active: number
          on_node: number
          earlier: boolean
        }>(
          `SELECT
        count(*) FILTER(WHERE issued_at IS NOT NULL OR status='ready')::int AS global,
        count(*) FILTER(WHERE task_id=$2 AND (issued_at IS NOT NULL OR status='ready'))::int AS local,
        count(*) FILTER(WHERE (issued_at IS NOT NULL OR status='ready') AND EXISTS(SELECT 1 FROM work_assignments a WHERE a.task_id=work_turns.task_id AND a.plan_id=$5))::int AS plan,
        count(*) FILTER(WHERE status='ready' OR (issued_at IS NOT NULL AND finished_at IS NULL AND status IN('running','cancelled','blocked')))::int AS active,
        count(*) FILTER(WHERE (status='ready' OR (issued_at IS NOT NULL AND finished_at IS NULL AND status IN('running','cancelled','blocked'))) AND node_id=$3)::int AS on_node,
        COALESCE(bool_or(status='queued' AND node_online AND node_id=$3 AND coalesce(reason,'') NOT IN('work_quota','resource_busy') AND NOT EXISTS(SELECT 1 FROM work_tasks t WHERE t.id=work_turns.task_id AND t.state='paused') AND NOT EXISTS(SELECT 1 FROM work_handoff_holds h WHERE h.source_task=work_turns.task_id) AND (created_at,id)<(SELECT created_at,id FROM work_turns WHERE id=$4)),false) AS earlier
        FROM work_turns WHERE workspace_id=$1`,
          [turn.workspace_id, turn.task_id, turn.node_id, id, work.plan_id],
        )
      ).rows[0]!
      if (usage.active >= config.concurrent || usage.on_node >= config.per_node || usage.earlier)
        return waiting
      const needsGlobal = config.total_rounds !== null && usage.global >= config.total_rounds
      const needsWork = work.rounds !== null && usage.local >= work.rounds
      const needsPlan = work.plan_rounds !== null && usage.plan >= work.plan_rounds
      const workBlocked =
        needsWork && (work.auto_ceiling === null || usage.local >= work.auto_ceiling)
      const planBlocked =
        needsPlan && (work.plan_ceiling === null || usage.plan >= work.plan_ceiling)
      let quotaScope: 'workspace' | 'plan' | 'work' | null = needsGlobal
        ? 'workspace'
        : planBlocked
          ? 'plan'
          : workBlocked
            ? 'work'
            : null
      let measure = 'rounds'
      let reservation: ResourceReservation | null = null
      if (!quotaScope) {
        const assessment = await assessResources(
          client,
          turn.workspace_id,
          [
            { kind: 'workspace', id: turn.workspace_id, resources: config.resources },
            ...(work.plan_id
              ? [{ kind: 'plan' as const, id: work.plan_id, resources: work.plan_resources }]
              : []),
            { kind: 'work', id: turn.task_id, resources: work.resources },
          ],
          turn.input_estimate ?? 1,
          turn.price,
        )
        if ('reason' in assessment) {
          if (assessment.temporary) {
            const changed = await client.query(
              `UPDATE work_turns SET reason='resource_busy',quota_measure='concurrency',quota_scope=$2 WHERE id=$1
                AND (reason,quota_measure,quota_scope) IS DISTINCT FROM ('resource_busy','concurrency',$2::text)`,
              [id, assessment.scope],
            )
            if (changed.rowCount) {
              if (turn.reason === 'work_quota') {
                await client.query(
                  'UPDATE attention_entries SET resolved_at=now() WHERE id=$1 AND resolved_at IS NULL',
                  [id],
                )
                await appendWorkbenchChange(client, turn.workspace_id, { kind: 'attentionChanged' })
              }
              await appendWorkbenchChange(client, turn.workspace_id, { kind: 'workChanged' })
            }
            return waiting
          }
          quotaScope = assessment.scope
          measure = assessment.reason
        } else {
          reservation = assessment.reservation
          await applyAutomaticResources(client, turn.workspace_id, id, assessment.updates)
          for (const { scope } of assessment.updates) {
            if (scope.kind === 'plan') work.plan_version++
            else work.version++
          }
        }
      }
      if (!quotaScope && needsWork) {
        await client.query('UPDATE work_budgets SET rounds=$2,version=version+1 WHERE task_id=$1', [
          turn.task_id,
          usage.local + 1,
        ])
        await client.query(
          "INSERT INTO work_budget_decisions(task_id,workspace_id,turn_id,kind,previous_value,next_value)VALUES($1,$2,$3,'automatic',$4,$5)",
          [turn.task_id, turn.workspace_id, id, work.rounds, usage.local + 1],
        )
        work.version++
      }
      if (!quotaScope && needsPlan) {
        await client.query(
          'UPDATE work_plan_budgets SET rounds=$2,version=version+1 WHERE plan_id=$1',
          [work.plan_id, usage.plan + 1],
        )
        await client.query(
          "INSERT INTO work_budget_decisions(plan_id,workspace_id,turn_id,kind,previous_value,next_value)VALUES($1,$2,$3,'automatic_plan',$4,$5)",
          [work.plan_id, turn.workspace_id, id, work.plan_rounds, usage.plan + 1],
        )
        work.plan_version++
      }
      if (quotaScope) {
        const changed = await client.query(
          'UPDATE work_turns SET quota_scope=$2,quota_measure=$3 WHERE id=$1 AND (quota_scope IS DISTINCT FROM $2 OR quota_measure IS DISTINCT FROM $3)',
          [id, quotaScope, measure],
        )
        if (turn.reason !== 'work_quota') {
          await client.query("UPDATE work_turns SET reason='work_quota' WHERE id=$1", [id])
          await client.query("UPDATE work_tasks SET state='waiting' WHERE id=$1", [turn.task_id])
          await client.query(
            "INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)SELECT $1,w.owner_id,w.id,'work-quota',$1,'quota',t.title FROM workspaces w,work_tasks t WHERE w.id=$2 AND t.id=$3 ON CONFLICT(workspace_id,source_kind,source_id)DO UPDATE SET resolved_at=NULL",
            [id, turn.workspace_id, turn.task_id],
          )
        }
        if (changed.rowCount || turn.reason !== 'work_quota') {
          await appendWorkbenchChange(client, turn.workspace_id, { kind: 'attentionChanged' })
          await appendWorkbenchChange(client, turn.workspace_id, { kind: 'workChanged' })
        }
        return measure === 'duration'
          ? { state: 'waiting' as const, wakeAt: Date.now() + 60_000 }
          : { state: 'waiting' as const }
      }
      await client.query(
        "UPDATE work_turns SET status='ready',reason=NULL,quota_scope=NULL,quota_measure=NULL,admitted_versions=$2,reservation=$3 WHERE id=$1",
        [id, [config.version, work.plan_version, work.version], reservation],
      )
      if (turn.reason === 'work_quota' || turn.reason === 'resource_busy') {
        await client.query("UPDATE work_tasks SET state=$2 WHERE id=$1 AND state='waiting'", [
          turn.task_id,
          turn.purpose === 'review' ? 'awaiting-review' : 'pending',
        ])
        await appendWorkbenchChange(client, turn.workspace_id, { kind: 'workChanged' })
      }
      await client.query("UPDATE executions SET state='queued' WHERE id=$1", [id])
      const resolved = await client.query(
        'UPDATE attention_entries SET resolved_at=now() WHERE id=$1 AND resolved_at IS NULL',
        [id],
      )
      if (resolved.rowCount)
        await appendWorkbenchChange(client, turn.workspace_id, { kind: 'attentionChanged' })
      return { state: 'waiting' as const }
    })
  }
}
