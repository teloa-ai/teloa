import type { Context } from 'cordis'
import type { AssignmentControl, WorkCapacity, WorkBudget } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import { queueTurn, releaseUnissued, retireTurns, signalTurn } from '../work-queue/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { readMeter, wakeBudgetWaiters } from '../work-quotas/index.ts'

const limits =
  'total_rounds AS "totalRounds",concurrent,per_node AS "perNode",queue_limit AS "queueLimit",resources,version'
const budgetCols = 'rounds,auto_ceiling AS "autoCeiling",resources,version'
export class WorkControls {
  private readonly ctx: Context
  constructor(ctx: Context) {
    this.ctx = ctx
  }
  async capacity(owner: TeamScope, input?: WorkCapacity) {
    return this.ctx.database.transaction(async (client) => {
      await client.query(
        'INSERT INTO work_capacity(workspace_id)VALUES($1)ON CONFLICT DO NOTHING',
        [owner.workspace.id],
      )
      if (input) {
        const current = (
          await client.query<{ total_rounds: number | null }>(
            'SELECT total_rounds FROM work_capacity WHERE workspace_id=$1 AND version=$2 FOR UPDATE',
            [owner.workspace.id, input.expectedVersion],
          )
        ).rows[0]
        if (!current) throw new HttpError(409, 'capacity_changed')
        await client.query(
          'UPDATE work_capacity SET total_rounds=$2,concurrent=$3,per_node=$4,queue_limit=$5,resources=COALESCE($6,resources),version=version+1 WHERE workspace_id=$1',
          [
            owner.workspace.id,
            input.totalRounds,
            input.concurrent,
            input.perNode,
            input.queueLimit,
            input.resources ?? null,
          ],
        )
        await client.query(
          "INSERT INTO work_budget_decisions(workspace_id,kind,previous_value,next_value,actor,policy)VALUES($1,'owner_total',$2,$3,$4,$5)",
          [owner.workspace.id, current.total_rounds, input.totalRounds, owner.userId, input],
        )
        await wakeBudgetWaiters(client, owner.workspace.id)
      }
      const config = (
        await client.query('SELECT ' + limits + ' FROM work_capacity WHERE workspace_id=$1', [
          owner.workspace.id,
        ])
      ).rows[0]
      const spend = (
        await client.query(
          `SELECT COUNT(*) FILTER(WHERE issued_at IS NOT NULL)::int AS issued,COUNT(*) FILTER(WHERE issued_at IS NULL AND status='ready')::int AS reserved,
        count(*) FILTER(WHERE status='ready' OR (issued_at IS NOT NULL AND finished_at IS NULL AND status IN('running','cancelled','blocked')))::int AS active FROM work_turns WHERE workspace_id=$1`,
          [owner.workspace.id],
        )
      ).rows[0]
      return {
        ...config,
        ...spend,
        meter: await readMeter(client, { workspace: owner.workspace.id }),
      }
    })
  }
  async runs(owner: TeamScope, team: string, task: string, input?: WorkBudget) {
    return this.ctx.database.transaction(async (client) => {
      const current = await this.ctx.workDeliveries.task(client, owner, team, task, null, !!input)
      if (input) {
        const old = (
          await client.query<{ rounds: number | null }>(
            'SELECT rounds FROM work_budgets WHERE task_id=$1 AND version=$2 FOR UPDATE',
            [task, input.expectedVersion],
          )
        ).rows[0]
        if (!old) throw new HttpError(409, 'work_budget_changed')
        await client.query(
          'UPDATE work_budgets SET rounds=$2,auto_ceiling=$3,resources=COALESCE($4,resources),version=version+1 WHERE task_id=$1',
          [task, input.rounds, input.autoCeiling, input.resources ?? null],
        )
        await client.query(
          "INSERT INTO work_budget_decisions(task_id,workspace_id,kind,previous_value,next_value,actor,policy)VALUES($1,$2,'owner_work',$3,$4,$5,$6)",
          [task, owner.workspace.id, old.rounds, input.rounds, owner.userId, input],
        )
        await wakeBudgetWaiters(client, owner.workspace.id, task)
      }
      const budget = (
        await client.query('SELECT ' + budgetCols + ' FROM work_budgets WHERE task_id=$1', [task])
      ).rows[0]
      const turns = (
        await client.query(
          `SELECT u.id,u.employee_id AS "employeeId",u.node_id AS "nodeId",u.model_id AS "modelId",u.purpose,u.base_version AS "baseVersion",
        u.report_id AS "reportId",u.status,u.reason,u.quota_scope AS "quotaScope",u.quota_measure AS "quotaMeasure",u.usage,u.issued_at AS "issuedAt",u.finished_at AS "finishedAt",u.created_at AS "createdAt",e.workflow_id AS "workflowId",e.workflow_run_id AS "workflowRunId"
        FROM work_turns u LEFT JOIN executions e ON e.id=u.execution_id WHERE u.task_id=$1 ORDER BY u.created_at DESC,u.id DESC LIMIT 100`,
          [task],
        )
      ).rows
      const accounting = (
        await client.query(
          `SELECT count(*) FILTER(WHERE issued_at IS NOT NULL)::int AS issued,count(*) FILTER(WHERE status='ready' AND issued_at IS NULL)::int AS reserved,
        count(*) FILTER(WHERE issued_at IS NOT NULL AND usage IS NULL)::int AS "unknownUsage" FROM work_turns WHERE task_id=$1`,
          [task],
        )
      ).rows[0]
      return {
        task: current,
        budget,
        ...accounting,
        turns,
        meter: await readMeter(client, { workspace: owner.workspace.id, task }),
      }
    })
  }
  async control(owner: TeamScope, team: string, taskId: string, input: AssignmentControl) {
    return this.ctx.database.transaction(async (client) => {
      const task = await this.ctx.workDeliveries.task(client, owner, team, taskId, null, true)
      const digest = sha256(canonicalJson({ taskId, input })),
        actor = { kind: 'owner', id: owner.userId }
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,104))', [
        team + ':' + input.requestId,
      ])
      const old = (
        await client.query<{ input_digest: string; receipt: { state: string } }>(
          'SELECT input_digest,receipt FROM work_delivery_requests WHERE team_id=$1 AND request_id=$2',
          [team, input.requestId],
        )
      ).rows[0]
      if (old) {
        if (old.input_digest !== digest) throw new HttpError(409, 'work_control_changed')
        return old.receipt
      }
      if (['cancelled', 'completed'].includes(task.state)) throw new HttpError(409, 'task_closed')
      if (
        input.action === 'resume' &&
        (await client.query('SELECT 1 FROM work_handoff_holds WHERE source_task=$1', [taskId]))
          .rowCount
      )
        throw new HttpError(409, 'handoff_results_pending')
      let state: typeof task.state
      if (
        input.action === 'resume' &&
        task.brief?.kind === 'handoff' &&
        (
          await client.query(
            'SELECT 1 FROM work_handoff_material_waits WHERE handoff_id=$1 AND turn_id IS NOT NULL',
            [task.brief.id],
          )
        ).rowCount
      )
        throw new HttpError(409, 'handoff_material_pending')
      if (input.action === 'cancel') {
        state = 'cancelled'
        await retireTurns(client, taskId, null, 'owner_cancelled')
      } else if (input.action === 'pause') {
        state = 'paused'
        const held = await client.query<{ id: string }>(
          "SELECT id FROM work_turns WHERE task_id=$1 AND status='ready' AND issued_at IS NULL",
          [taskId],
        )
        await releaseUnissued(
          client,
          held.rows.map((row) => row.id),
        )
      } else {
        if (!['paused', 'blocked', 'waiting'].includes(task.state))
          throw new HttpError(409, 'task_not_paused')
        const last = await this.ctx.workDeliveries.latest(client, taskId)
        state =
          last?.status === 'submitted'
            ? 'awaiting-review'
            : task.ownerHandles
              ? 'running'
              : 'pending'
        if (last?.status === 'submitted' && task.reviewer.kind !== 'employee')
          await this.ctx.workDeliveries.attention(client, owner, task, last.id, true)
        const running = await client.query<{ id: string }>(
          "SELECT id FROM work_turns WHERE task_id=$1 AND status IN ('pending','queued','ready','running','received')",
          [taskId],
        )
        for (const { id } of running.rows) await signalTurn(client, id)
        if (!running.rowCount && !task.ownerHandles) {
          const purpose = last?.status === 'submitted' ? 'review' : 'submit'
          const uncertain = (
            await client.query(
              "SELECT 1 FROM work_turns WHERE task_id=$1 AND purpose=$2 AND base_version=$3 AND status='blocked' AND issued_at IS NOT NULL LIMIT 1",
              [taskId, purpose, last?.version ?? 0],
            )
          ).rowCount
          if (uncertain) throw new HttpError(409, 'turn_needs_reconciliation')
          if (last?.status === 'submitted' && task.reviewer.kind === 'employee')
            await queueTurn(client, {
              workspace: owner.workspace.id,
              team,
              task: taskId,
              purpose: 'review',
              employee: task.reviewer.employeeId,
              version: last.version,
              reportId: last.id,
              origin: input.requestId,
            })
          else if (last?.status !== 'submitted')
            await queueTurn(client, {
              workspace: owner.workspace.id,
              team,
              task: taskId,
              purpose: 'submit',
              employee: task.employeeId,
              version: last?.version ?? 0,
              origin: input.requestId,
            })
        }
      }
      await client.query('UPDATE work_tasks SET state=$2 WHERE id=$1', [taskId, state])
      if (input.action === 'cancel') await this.ctx.handoffDelegation.cancel(client, owner, taskId)
      if (input.action === 'cancel' && task.brief?.kind === 'handoff') {
        await this.ctx.handoffAccess.cancelled(client, owner, task.brief.id, input.reason)
      }
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
      if (state === 'cancelled') {
        await client.query(
          `UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE workspace_id=$1 AND (source_id IN(SELECT id FROM work_report_versions WHERE task_id=$2) OR source_id IN(SELECT id FROM work_turns WHERE task_id=$2)) AND resolved_at IS NULL`,
          [owner.workspace.id, taskId],
        )
        await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
      }
      const receipt = { taskId, state }
      await client.query(
        'INSERT INTO work_delivery_requests(team_id,request_id,task_id,command,actor,input_digest,receipt,note)VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [team, input.requestId, taskId, input.action, actor, digest, receipt, input.reason],
      )
      return receipt
    })
  }
}
