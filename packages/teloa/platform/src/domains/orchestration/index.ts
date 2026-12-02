import { backgroundPaused } from '../background-control/index.ts'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { Binding, ControlFrame, ExecutionCommand, PersistentEvent } from '@teloa/protocol/node'
import { ControlError } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { FileStore } from '../files/index.ts'
import { Database } from '../storage/index.ts'
import { CollectionSchedules } from '../collection/index.ts'
import { PlanSchedules } from '../plan-schedules/index.ts'
import { DailyMemorySchedules } from '../auxiliary/index.ts'
export type { DailyMemoryCadence } from '../auxiliary/index.ts'
export type { PlanCadence, ClockWindow } from '../plan-schedules/index.ts'
import { TurnAdmission, blockTurn, type TurnState } from '../work-queue/index.ts'
export type { SourceCadence } from '../collection/index.ts'
import {
  freshDigest,
  lockOperation,
  separateParameters,
  workflowNotice,
  type HeldOperation,
} from '../approvals/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { saveExecutionMessage } from '../conversations/index.ts'

type Check = Extract<ControlFrame, { type: 'operationCheck' }>
type Outcome = Extract<PersistentEvent['data'], { kind: 'operationOutcome' }>
export type Progress = { state: 'finished' | 'waiting'; wakeAt?: number }
const terminal = new Set(['confirmed', 'unverified', 'cancelled'])

async function settle(
  client: PoolClient,
  row: HeldOperation,
  state: 'confirmed' | 'unverified' | 'cancelled',
  reason: string | null,
  receipt: string | null,
) {
  const executionState = {
    confirmed: 'completed',
    unverified: 'needs-review',
    cancelled: 'cancelled',
  }[state]
  const taskState = { confirmed: 'completed', unverified: 'blocked', cancelled: 'cancelled' }[state]
  await client.query('UPDATE work_operations SET state=$2,reason=$3,receipt=$4 WHERE id=$1', [
    row.operationId,
    state,
    reason,
    receipt,
  ])
  if (!row.source)
    await client.query('UPDATE work_tasks SET state=$2 WHERE id=$1', [row.taskId, taskState])
  await client.query('UPDATE executions SET state=$2,review_reason=$3 WHERE id=$1', [
    row.executionId,
    executionState,
    reason,
  ])
  await client.query(
    'UPDATE attention_entries SET resolved_at=COALESCE(resolved_at,now()) WHERE id=$1',
    [row.approvalId],
  )
  await appendWorkbenchChange(client, row.workspaceId, { kind: 'attentionChanged' })
  await appendWorkbenchChange(client, row.workspaceId, {
    kind: 'executionChanged',
    conversationId: row.conversationId,
    executionId: row.executionId,
    state: executionState,
  })
  if (state === 'confirmed' && receipt)
    await saveExecutionMessage(client, {
      id: row.replyId,
      workspaceId: row.workspaceId,
      conversationId: row.conversationId,
      executionId: row.executionId,
      role: 'assistant',
      text: receipt,
    })
}
function stillApproved(row: HeldOperation) {
  return (
    row.authorized &&
    row.delegationValid &&
    !row.expired &&
    row.approval === 'approved' &&
    row.decisionDigest === row.digest &&
    freshDigest(row) === row.digest
  )
}

/** The gateway grants exactly one first attempt. A lost permission reply converts subsequent requests to read-back. */
export async function authorizeOperation(
  db: Database,
  files: FileStore,
  binding: Binding,
  check: Check,
  capabilities: { direct: boolean; team: boolean; mcp: boolean },
): Promise<ControlFrame> {
  return db.transaction(async (client) => {
    const row = await lockOperation(client, check.executionId)
    if (!(row.remoteMcp ? capabilities.mcp : row.source ? capabilities.team : capabilities.direct))
      throw new ControlError('tool_capability_required')
    if (
      row.nodeId !== binding.nodeId ||
      row.workspaceId !== binding.workspaceId ||
      row.userId !== binding.userId ||
      row.environmentId !== binding.environmentId ||
      row.operationId !== check.operationId ||
      row.digest !== check.digest
    )
      throw new ControlError('operation_scope_rejected')
    const denied = {
      type: 'operationDenied' as const,
      executionId: row.executionId,
      operationId: row.operationId,
    }
    if (
      terminal.has(row.operationState) ||
      row.operationState === 'waiting' ||
      (row.operationState === 'ready' && row.approval === 'pending')
    )
      return denied
    const issued = row.operationState === 'issued'
    if (!issued && (await backgroundPaused(client, row.workspaceId))) {
      await client.query('UPDATE work_operations SET held_by_pause=true WHERE id=$1', [
        row.operationId,
      ])
      return denied
    }
    if (
      !(issued ? row.lookupAuthorized : row.authorized && row.lookupAuthorized) ||
      freshDigest(row) !== row.digest ||
      (!issued && !stillApproved(row))
    ) {
      await settle(client, row, issued ? 'unverified' : 'cancelled', 'authorization_changed', null)
      await workflowNotice(client, row.executionId, 'refresh')
      return denied
    }
    const permit: Extract<ControlFrame, { type: 'operationPermit' }> = {
      type: 'operationPermit',
      mode: issued ? 'inspect' : 'write',
      executionId: row.executionId,
      operationId: row.operationId,
      grantId: row.grantId,
      digest: row.digest,
      identity: row.tool,
      parameters: row.parameters as Extract<
        ControlFrame,
        { type: 'operationPermit' }
      >['parameters'],
    }
    let response: ControlFrame = permit
    if (separateParameters(row)) {
      let file
      try {
        file = await files.verifyParameters(
          client,
          row.executionId,
          row.operationId,
          row.parameters,
        )
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        await settle(client, row, 'unverified', 'approval_parameters_unavailable', null)
        await workflowNotice(client, row.executionId, 'refresh')
        return denied
      }
      if (check.contentDigest !== file.digest)
        return {
          type: 'operationContent',
          executionId: row.executionId,
          operationId: row.operationId,
          digest: row.digest,
          file,
        }
      response = {
        type: 'operationPermitRef',
        mode: permit.mode,
        executionId: row.executionId,
        operationId: row.operationId,
        grantId: row.grantId,
        digest: row.digest,
        identity: row.tool,
        file,
      }
    }
    if (!issued) {
      await client.query("UPDATE work_operations SET state='issued',issued_at=now() WHERE id=$1", [
        row.operationId,
      ])
      if (!row.source)
        await client.query("UPDATE work_tasks SET state='running' WHERE id=$1", [row.taskId])
      await appendWorkbenchChange(client, row.workspaceId, { kind: 'attentionChanged' })
    }
    return response
  })
}

export async function recordOperationOutcome(
  client: PoolClient,
  binding: Binding,
  executionId: string,
  data: Outcome,
) {
  const row = await lockOperation(client, executionId)
  if (
    row.nodeId !== binding.nodeId ||
    row.environmentId !== binding.environmentId ||
    row.operationId !== data.operationId ||
    data.digest !== row.digest ||
    row.operationState !== 'issued'
  )
    throw new ControlError('operation_result_scope_rejected')
  const result =
    freshDigest(row) !== row.digest || (row.source && !row.lookupAuthorized)
      ? { status: 'unverified' as const, reason: 'original_lookup_unavailable' }
      : data.result
  await settle(
    client,
    row,
    result.status,
    result.status === 'unverified' ? result.reason : null,
    result.status === 'confirmed' ? result.receipt : null,
  )
  await workflowNotice(client, row.executionId, 'refresh')
  return result.status === 'confirmed' ? 'completed' : 'needs-review'
}

export interface WorkflowNotice {
  workflowType: 'approvedBackgroundExecution' | 'assignedTeamExecution'
  id: string
  executionId: string
  workflowId: string
  runId: string | null
  kind: 'start' | 'refresh'
  lease: string
  terminal: boolean
}
export async function markDisconnectedOperations(db: Database, nodeId: string) {
  await db.transaction(async (client) => {
    const workspaces = new Set<string>()
    const rows = await client.query<{ execution_id: string }>(
      `SELECT o.execution_id FROM work_operations o JOIN executions e ON e.id=o.execution_id
      WHERE e.node_id=$1 AND o.state='issued' AND e.state<>'needs-review' ORDER BY o.execution_id`,
      [nodeId],
    )
    for (const { execution_id } of rows.rows) {
      const row = await lockOperation(client, execution_id)
      if (row.operationState !== 'issued') continue
      await client.query(
        "UPDATE work_operations SET reason='connection_lost_after_permit' WHERE id=$1",
        [row.operationId],
      )
      if (!row.source)
        await client.query("UPDATE work_tasks SET state='blocked' WHERE id=$1", [row.taskId])
      await client.query(
        "UPDATE executions SET state='needs-review',review_reason='connection_lost_after_permit' WHERE id=$1",
        [execution_id],
      )
      await appendWorkbenchChange(client, row.workspaceId, {
        kind: 'executionChanged',
        conversationId: row.conversationId,
        executionId: execution_id,
        state: 'needs-review',
      })
      workspaces.add(row.workspaceId)
    }
    for (const id of workspaces)
      await appendWorkbenchChange(client, id, { kind: 'attentionChanged' })
  })
}
export class BackgroundRuntime {
  private readonly db: Database
  constructor(db: Database) {
    this.db = db
  }
  async advance(executionId: string, runId: string): Promise<Progress> {
    return this.db.transaction(async (client) => {
      const row = await lockOperation(client, executionId)
      if (!row.runId)
        await client.query('UPDATE executions SET workflow_run_id=$2 WHERE id=$1', [
          executionId,
          runId,
        ])
      else if (row.runId !== runId) throw new Error('Workflow Run identity differs')
      if (terminal.has(row.operationState)) return { state: 'finished' }
      if (row.operationState === 'issued') return { state: 'waiting' }
      if (
        row.expired ||
        !row.authorized ||
        !row.lookupAuthorized ||
        ['rejected', 'revoked'].includes(row.approval) ||
        freshDigest(row) !== row.digest
      ) {
        if (row.expired && row.approval === 'pending')
          await client.query("UPDATE work_approvals SET state='expired' WHERE id=$1", [
            row.approvalId,
          ])
        await settle(
          client,
          row,
          'cancelled',
          row.expired
            ? 'approval_expired'
            : !row.authorized || !row.lookupAuthorized
              ? 'grant_revoked'
              : 'approval_invalid',
          null,
        )
        return { state: 'finished' }
      }
      const wakeAt = new Date(row.expiresAt).getTime()
      if (row.approval === 'pending' || (await backgroundPaused(client, row.workspaceId)))
        return { state: 'waiting', wakeAt }
      if (row.operationState === 'ready') {
        const held = await client.query(
          'UPDATE work_operations SET held_by_pause=false WHERE id=$1 AND held_by_pause RETURNING id',
          [row.operationId],
        )
        if (held.rowCount) {
          await client.query(
            'UPDATE execution_commands SET first_dispatch=NULL WHERE execution_id=$1',
            [executionId],
          )
          await client.query("UPDATE executions SET state='queued' WHERE id=$1", [executionId])
        }
      }
      if (!stillApproved(row)) {
        await settle(client, row, 'cancelled', 'approval_scope_changed', null)
        return { state: 'finished' }
      }
      if (row.operationState === 'waiting') {
        const binding = (
          await client.query<Binding>(
            `SELECT platform_id AS "platformId",owner_id AS "userId",workspace_id AS "workspaceId",
        node_id AS "nodeId",environment_id AS "environmentId",team_id AS "teamId" FROM node_bindings WHERE node_id=$1 AND revoked_at IS NULL`,
            [row.nodeId],
          )
        ).rows[0]!
        const command: ExecutionCommand = {
          type: 'command',
          commandId: randomUUID(),
          executionId,
          binding,
          action: {
            kind: 'prepareOperation',
            operationId: row.operationId,
            digest: row.digest,
            ...(row.source
              ? { route: row.remoteMcp ? ('team-mcp' as const) : ('team' as const) }
              : {}),
          },
        }
        await client.query(
          'INSERT INTO execution_commands(id,execution_id,payload) VALUES($1,$2,$3)',
          [command.commandId, executionId, command],
        )
        await client.query("UPDATE work_operations SET state='ready' WHERE id=$1", [
          row.operationId,
        ])
        await client.query("UPDATE executions SET state='queued' WHERE id=$1", [executionId])
        if (!row.source)
          await client.query("UPDATE work_tasks SET state='queued' WHERE id=$1", [row.taskId])
        await appendWorkbenchChange(client, row.workspaceId, {
          kind: 'executionChanged',
          conversationId: row.conversationId,
          executionId,
          state: 'queued',
        })
      }
      return { state: 'waiting', wakeAt }
    })
  }
  async claim(): Promise<WorkflowNotice | undefined> {
    return this.db.transaction(async (client) => {
      const lease = randomUUID()
      return (
        await client.query<WorkflowNotice>(
          `WITH candidate AS (
        SELECT n.id FROM workflow_notifications n WHERE n.delivered_at IS NULL AND (n.lease_until IS NULL OR n.lease_until<now())
        AND NOT EXISTS(SELECT 1 FROM workflow_notifications earlier WHERE earlier.execution_id=n.execution_id AND earlier.id<n.id AND earlier.delivered_at IS NULL)
        ORDER BY n.id LIMIT 1 FOR UPDATE SKIP LOCKED)
        UPDATE workflow_notifications n SET lease=$1,lease_until=now()+interval '20 seconds' FROM candidate c,executions e
        LEFT JOIN work_operations o ON o.execution_id=e.id LEFT JOIN work_turns u ON u.execution_id=e.id
        WHERE n.id=c.id AND e.id=n.execution_id AND (o.id IS NOT NULL OR u.id IS NOT NULL) RETURNING n.id::text,n.execution_id AS "executionId",e.workflow_id AS "workflowId",
        CASE WHEN u.id IS NULL THEN 'approvedBackgroundExecution' ELSE 'assignedTeamExecution' END AS "workflowType",
        e.workflow_run_id AS "runId",n.kind,n.lease,COALESCE(o.state IN ('confirmed','cancelled','unverified'),u.status IN('done','blocked','cancelled')) AS terminal`,
          [lease],
        )
      ).rows[0]
    })
  }
  async delivered(notice: WorkflowNotice) {
    await this.db.pool.query(
      'UPDATE workflow_notifications SET delivered_at=now(),lease=NULL,lease_until=NULL WHERE id=$1 AND lease=$2',
      [notice.id, notice.lease],
    )
  }
  async missingWorkflow(notice: WorkflowNotice) {
    await this.db.transaction(async (client) => {
      if (notice.workflowType === 'assignedTeamExecution') {
        const turn = (
          await client.query<TurnState>(
            'SELECT * FROM work_turns WHERE execution_id=$1 FOR UPDATE',
            [notice.executionId],
          )
        ).rows[0]
        if (turn && !['done', 'blocked', 'cancelled'].includes(turn.status))
          await blockTurn(client, turn, 'workflow_history_unavailable')
      } else {
        const row = await lockOperation(client, notice.executionId)
        if (!terminal.has(row.operationState))
          await settle(client, row, 'unverified', 'workflow_history_unavailable', null)
      }
      await client.query(
        'UPDATE workflow_notifications SET delivered_at=now(),lease=NULL,lease_until=NULL WHERE id=$1 AND lease=$2',
        [notice.id, notice.lease],
      )
    })
  }
}

export async function openBackgroundRuntime(connectionString: string) {
  const db = new Database(connectionString)
  try {
    await db.initialize()
    return {
      runtime: new BackgroundRuntime(db),
      sourceSchedules: new CollectionSchedules(db),
      planSchedules: new PlanSchedules(db),
      dailyMemory: new DailyMemorySchedules(db),
      turns: new TurnAdmission(db),
      clearRemovedSchedule: (remove: (id: string) => Promise<void>) =>
        db.transaction(async (c) => {
          const { rows } = await c.query<{ id: string }>(
            'SELECT id FROM team_purged_schedules ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED',
          )
          const next = rows[0]
          if (!next) return false
          await remove(next.id)
          await c.query('DELETE FROM team_purged_schedules WHERE id=$1', [next.id])
          return true
        }),
      close: () => db.pool.end(),
    }
  } catch (error) {
    await db.pool.end()
    throw error
  }
}
