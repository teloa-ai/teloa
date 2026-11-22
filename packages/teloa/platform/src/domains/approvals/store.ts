import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type {
  ApprovalDecision,
  BackgroundRecord,
  BackgroundRequest,
  ToolIdentity,
} from '@teloa/protocol'
import { canonicalJson, controlLimit, operationDigest } from '@teloa/protocol/node'
import type { FileStore } from '../files/index.ts'
import { HttpError } from '../http/index.ts'
import { requireConversation, saveExecutionMessage } from '../conversations/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { Database } from '../storage/index.ts'

export type OwnerScope = { userId: string; workspace: { id: string } }
export const operationRows = `SELECT t.id AS "taskId", e.id AS "executionId", e.workflow_id AS "workflowId",
  e.workflow_run_id AS "runId", e.conversation_id AS "conversationId", o.id AS "operationId",
  a.id AS "approvalId", t.title, t.state, o.reason, a.state AS approval, o.digest, o.identity AS tool,
  o.environment_id AS "environmentId", o.parameters, a.expires_at AS "expiresAt", a.note AS "decisionNote",
  o.receipt, o.state AS "operationState", o.grant_id AS "grantId", c.owner_id AS "userId", c.workspace_id AS "workspaceId",
  e.node_id AS "nodeId", e.reply_id AS "replyId", (a.expires_at<=clock_timestamp()) AS expired, a.decision_digest AS "decisionDigest",
  (g.revoked_at IS NULL AND n.revoked_at IS NULL) AS authorized
  FROM work_operations o JOIN executions e ON e.id=o.execution_id JOIN work_tasks t ON t.id=e.task_id
  JOIN work_approvals a ON a.operation_id=o.id JOIN conversations c ON c.id=e.conversation_id
  JOIN tool_grants g ON g.id=o.grant_id JOIN node_bindings n ON n.node_id=e.node_id`
export type HeldOperation = BackgroundRecord & {
  operationState: string
  grantId: string
  userId: string
  workspaceId: string
  nodeId: string
  replyId: string
  expired: boolean
  decisionDigest: string | null
  authorized: boolean
}
function publicRecord(row: HeldOperation): BackgroundRecord {
  const {
    taskId,
    executionId,
    workflowId,
    runId,
    conversationId,
    operationId,
    approvalId,
    title,
    state,
    reason,
    approval,
    digest,
    tool,
    environmentId,
    parameters,
    expiresAt,
    decisionNote,
    receipt,
  } = row
  return {
    taskId,
    executionId,
    workflowId,
    runId,
    conversationId,
    operationId,
    approvalId,
    title,
    state,
    reason,
    approval,
    digest,
    tool,
    environmentId,
    parameters,
    expiresAt: new Date(expiresAt).toISOString(),
    decisionNote,
    receipt,
  }
}
export function freshDigest(row: HeldOperation) {
  return operationDigest({
    operationId: row.operationId,
    executionId: row.executionId,
    environmentId: row.environmentId,
    grantId: row.grantId,
    identity: row.tool,
    parameters: row.parameters,
  })
}
export function separateParameters(row: HeldOperation) {
  const envelope = {
    type: 'operationPermit',
    mode: 'inspect',
    executionId: row.executionId,
    operationId: row.operationId,
    grantId: row.grantId,
    digest: row.digest,
    identity: row.tool,
    parameters: row.parameters,
  }
  return Buffer.byteLength(JSON.stringify(envelope)) > controlLimit
}
export async function workflowNotice(
  client: PoolClient,
  executionId: string,
  kind: 'start' | 'refresh',
) {
  await client.query('INSERT INTO workflow_notifications(execution_id,kind) VALUES($1,$2)', [
    executionId,
    kind,
  ])
}
export async function lockOperation(client: PoolClient, executionId: string) {
  const row = (
    await client.query<HeldOperation>(
      operationRows + ' WHERE e.id=$1 FOR UPDATE OF o,a,e,t FOR SHARE OF g,n',
      [executionId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'operation_not_found')
  return row
}

export class ApprovalStore {
  private readonly database: Database
  private readonly files: FileStore
  constructor(database: Database, files: FileStore) {
    this.database = database
    this.files = files
  }
  async grant(scope: OwnerScope, call: ToolIdentity & { environmentId: string }) {
    return this.database.transaction(async (client) => {
      const target = await client.query(
        'SELECT node_id FROM node_bindings WHERE environment_id=$1 AND owner_id=$2 AND workspace_id=$3 AND revoked_at IS NULL FOR SHARE',
        [call.environmentId, scope.userId, scope.workspace.id],
      )
      if (!target.rowCount) throw new HttpError(404, 'environment_unavailable')
      const row = await client.query<{ id: string }>(
        `INSERT INTO tool_grants(id,owner_id,workspace_id,environment_id,tool,action,target,account)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(owner_id,workspace_id,environment_id,tool,action,target,account) WHERE revoked_at IS NULL
        DO UPDATE SET account=EXCLUDED.account RETURNING id`,
        [
          randomUUID(),
          scope.userId,
          scope.workspace.id,
          call.environmentId,
          call.tool,
          call.action,
          call.target,
          call.account,
        ],
      )
      return { id: row.rows[0]!.id, ...call, confirmation: 'each-call' }
    })
  }
  async grants(scope: OwnerScope) {
    return (
      await this.database.pool.query(
        `SELECT g.id,g.tool,g.action,g.target,g.account,g.environment_id AS "environmentId"
      FROM tool_grants g JOIN node_bindings n ON n.environment_id=g.environment_id
      WHERE g.owner_id=$1 AND g.workspace_id=$2 AND g.revoked_at IS NULL AND n.revoked_at IS NULL ORDER BY g.created_at`,
        [scope.userId, scope.workspace.id],
      )
    ).rows
  }
  async revokeGrant(scope: OwnerScope, id: string) {
    return this.database.transaction(async (client) => {
      const grant = await client.query(
        'UPDATE tool_grants SET revoked_at=COALESCE(revoked_at,now()) WHERE id::text=$1 AND owner_id=$2 AND workspace_id=$3 RETURNING id',
        [id, scope.userId, scope.workspace.id],
      )
      if (!grant.rowCount) throw new HttpError(404, 'grant_not_found')
      await client.query(
        `INSERT INTO workflow_notifications(execution_id,kind)
        SELECT execution_id,'refresh' FROM work_operations WHERE grant_id=$1 AND state IN ('waiting','ready')`,
        [id],
      )
      return { revoked: true }
    })
  }
  async submit(scope: OwnerScope, conversationId: string, input: BackgroundRequest) {
    return this.database.transaction(async (client) => {
      await requireConversation(client, scope, conversationId)
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        conversationId + ':' + input.requestId,
      ])
      const existing = (
        await client.query<HeldOperation>(
          operationRows + ' WHERE e.conversation_id=$1 AND e.request_id=$2',
          [conversationId, input.requestId],
        )
      ).rows[0]
      if (existing) {
        if (
          existing.grantId !== input.grantId ||
          existing.title !== input.title ||
          canonicalJson(existing.parameters) !== canonicalJson(input.parameters)
        )
          throw new HttpError(409, 'request_conflict')
        return publicRecord(existing)
      }
      if (
        (
          await client.query(
            'SELECT 1 FROM executions WHERE conversation_id=$1 AND request_id=$2',
            [conversationId, input.requestId],
          )
        ).rowCount
      )
        throw new HttpError(409, 'request_conflict')
      const grant = (
        await client.query<
          ToolIdentity & { environment_id: string; node_id: string; team_id: string }
        >(
          `SELECT g.*,n.node_id,COALESCE(n.team_id,teams.id) AS team_id FROM tool_grants g JOIN node_bindings n ON n.environment_id=g.environment_id
        JOIN teams ON teams.workspace_id=g.workspace_id AND teams.is_general WHERE g.id=$1 AND g.owner_id=$2 AND g.workspace_id=$3
        AND g.revoked_at IS NULL AND n.revoked_at IS NULL FOR SHARE OF g,n`,
          [input.grantId, scope.userId, scope.workspace.id],
        )
      ).rows[0]
      if (!grant) throw new HttpError(403, 'tool_grant_required')
      const taskId = randomUUID(),
        executionId = randomUUID(),
        operationId = randomUUID(),
        approvalId = randomUUID(),
        inputId = randomUUID()
      const identity = {
        tool: grant.tool,
        action: grant.action,
        target: grant.target,
        account: grant.account,
      }
      const digest = operationDigest({
        operationId,
        executionId,
        environmentId: grant.environment_id,
        grantId: input.grantId,
        identity,
        parameters: input.parameters,
      })
      await client.query(
        "INSERT INTO work_tasks(id,team_id,conversation_id,title,state) VALUES($1,$2,$3,$4,'waiting-approval')",
        [taskId, grant.team_id, conversationId, input.title],
      )
      await saveExecutionMessage(client, {
        id: inputId,
        workspaceId: scope.workspace.id,
        conversationId,
        executionId,
        role: 'user',
        text: input.title,
      })
      await client.query(
        `INSERT INTO executions(id,conversation_id,request_id,node_id,requested_environment,input_id,reply_id,state,task_id,workflow_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,'waiting-approval',$8,$9)`,
        [
          executionId,
          conversationId,
          input.requestId,
          grant.node_id,
          grant.environment_id,
          inputId,
          randomUUID(),
          taskId,
          'execution-' + executionId,
        ],
      )
      await client.query(
        'INSERT INTO work_operations(id,execution_id,grant_id,environment_id,identity,parameters,digest) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [
          operationId,
          executionId,
          input.grantId,
          grant.environment_id,
          identity,
          input.parameters,
          digest,
        ],
      )
      await client.query(
        "INSERT INTO work_approvals(id,operation_id,owner_id,expires_at) VALUES($1,$2,$3,now()+interval '1 day')",
        [approvalId, operationId, scope.userId],
      )
      await client.query(
        "INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title) VALUES($1,$2,$3,'tool-approval',$1,'approval',$4)",
        [approvalId, scope.userId, scope.workspace.id, input.title],
      )
      await appendWorkbenchChange(client, scope.workspace.id, { kind: 'attentionChanged' })
      await workflowNotice(client, executionId, 'start')
      const row = await lockOperation(client, executionId)
      if (separateParameters(row))
        await this.files.publish(
          client,
          row,
          executionId,
          operationId,
          { kind: 'parameters', operationId },
          Buffer.from(canonicalJson(row.parameters)),
        )
      return publicRecord(row)
    })
  }
  async list(scope: OwnerScope, conversationId?: string) {
    const result = await this.database.pool.query<HeldOperation>(
      operationRows +
        ' WHERE c.owner_id=$1 AND c.workspace_id=$2 AND ($3::text IS NULL OR e.conversation_id::text=$3) ORDER BY t.created_at,a.id',
      [scope.userId, scope.workspace.id, conversationId ?? null],
    )
    return result.rows.map(publicRecord)
  }
  async decide(scope: OwnerScope, id: string, input: ApprovalDecision) {
    return this.database.transaction(async (client) => {
      const record = (
        await client.query<{ execution_id: string }>(
          `SELECT o.execution_id FROM work_approvals a JOIN work_operations o ON o.id=a.operation_id
        JOIN executions e ON e.id=o.execution_id JOIN conversations c ON c.id=e.conversation_id WHERE a.id::text=$1 AND a.owner_id=$2 AND c.workspace_id=$3`,
          [id, scope.userId, scope.workspace.id],
        )
      ).rows[0]
      if (!record) throw new HttpError(404, 'approval_not_found')
      const row = await lockOperation(client, record.execution_id)
      if (input.digest !== row.digest || freshDigest(row) !== input.digest)
        throw new HttpError(409, 'approval_scope_changed')
      if (row.approval === input.decision) {
        if (row.decisionNote !== input.note) throw new HttpError(409, 'decision_conflict')
        return publicRecord(row)
      }
      const revoking = input.decision === 'revoked' && row.approval === 'approved'
      if (row.approval !== 'pending' && !revoking) throw new HttpError(409, 'decision_conflict')
      if (input.decision === 'approved' && (row.expired || !row.authorized))
        throw new HttpError(409, 'approval_inactive')
      if (input.decision === 'approved' && separateParameters(row))
        await this.files.verifyParameters(client, row.executionId, row.operationId, row.parameters)
      await client.query(
        'INSERT INTO approval_decisions(id,approval_id,decision,digest,actor_id,note) VALUES($1,$2,$3,$4,$5,$6)',
        [randomUUID(), id, input.decision, input.digest, scope.userId, input.note],
      )
      await client.query(
        'UPDATE work_approvals SET state=$2,decided_by=$3,decided_at=now(),decision_digest=$4,note=$5 WHERE id=$1',
        [id, input.decision, scope.userId, input.digest, input.note],
      )
      await client.query(
        'UPDATE attention_entries SET resolved_at=COALESCE(resolved_at,now()) WHERE id=$1',
        [id],
      )
      await appendWorkbenchChange(client, scope.workspace.id, { kind: 'attentionChanged' })
      await workflowNotice(client, row.executionId, 'refresh')
      return publicRecord(await lockOperation(client, row.executionId))
    })
  }
}
