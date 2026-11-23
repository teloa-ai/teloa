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
import { selection, defaultAssistantEnvironment } from '../environments/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { requireTeamIntake } from '../teams/index.ts'
import type { Database } from '../storage/index.ts'

export type OwnerScope = { userId: string; workspace: { id: string } }
type OperationTarget = ToolIdentity & { environment_id: string; node_id: string; team_id: string }
export type WorkActionOrigin = {
  taskId: string
  teamId: string
  employeeId: string
  actionId: string
  actionVersion: string
  applicationId: string
  applicationVersion: string
  connectionId: string
  accountId: string
  lookupTool: string
  requestId: string
  inputDigest: string
  origin: { kind: 'owner' | 'employee'; id: string }
  source: NonNullable<BackgroundRecord['source']>
}
export const operationRows = `SELECT t.id AS "taskId", e.id AS "executionId", e.workflow_id AS "workflowId",
  e.workflow_run_id AS "runId", e.conversation_id AS "conversationId", o.id AS "operationId",
  a.id AS "approvalId", COALESCE(b.title,t.title) AS title, CASE WHEN b.operation_id IS NULL THEN t.state ELSE e.state END AS state, b.source, o.reason, a.state AS approval, o.digest, o.identity AS tool,
  o.environment_id AS "environmentId", o.parameters, a.expires_at AS "expiresAt", a.note AS "decisionNote",
  o.receipt, o.state AS "operationState", COALESCE(o.grant_id,o.employee_grant_id) AS "grantId", c.owner_id AS "userId", c.workspace_id AS "workspaceId",
  e.node_id AS "nodeId", e.reply_id AS "replyId", e.requested_context_revision AS "requestedContextRevision", (a.expires_at<=clock_timestamp()) AS expired, a.decision_digest AS "decisionDigest",
  (n.revoked_at IS NULL AND CASE WHEN o.employee_grant_id IS NULL THEN g.id IS NOT NULL AND g.revoked_at IS NULL ELSE COALESCE(rights.may_write,false) END) AS authorized,
  (n.revoked_at IS NULL AND CASE WHEN o.employee_grant_id IS NULL THEN g.id IS NOT NULL AND g.revoked_at IS NULL ELSE COALESCE(rights.may_inspect,false) END) AS "lookupAuthorized"
  FROM work_operations o JOIN executions e ON e.id=o.execution_id JOIN work_tasks t ON t.id=e.task_id
  JOIN work_approvals a ON a.operation_id=o.id JOIN conversations c ON c.id=e.conversation_id
  LEFT JOIN tool_grants g ON g.id=o.grant_id JOIN node_bindings n ON n.node_id=e.node_id
  LEFT JOIN work_action_calls b ON b.operation_id=o.id LEFT JOIN work_action_rights rights ON rights.operation_id=o.id`
export type HeldOperation = BackgroundRecord & {
  requestedContextRevision: number | null
  operationState: string
  grantId: string
  userId: string
  workspaceId: string
  nodeId: string
  replyId: string
  expired: boolean
  decisionDigest: string | null
  authorized: boolean
  lookupAuthorized: boolean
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
    ...(row.source ? { source: row.source } : {}),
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
  await client.query(
    'SELECT g.id FROM work_operations o JOIN tool_grants g ON g.id=o.grant_id WHERE o.execution_id=$1 FOR SHARE OF g',
    [executionId],
  )
  await client.query(
    `SELECT g.id FROM work_operations o JOIN work_action_calls b ON b.operation_id=o.id JOIN employee_tool_grants g
       ON g.employee_id=b.employee_id AND g.application_id=b.application_id AND g.account_id=b.account_id
       AND (g.id=o.employee_grant_id OR (g.tool=b.lookup_tool AND g.revoked_at IS NULL))
       WHERE o.execution_id=$1 ORDER BY g.id FOR SHARE OF g`,
    [executionId],
  )
  const row = (
    await client.query<HeldOperation>(
      operationRows + ' WHERE e.id=$1 FOR NO KEY UPDATE OF t,o,a,e FOR SHARE OF n',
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
          existing.source ||
          existing.grantId !== input.grantId ||
          existing.requestedContextRevision !== (input.contextRevision ?? null) ||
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
      const context = await selection(client, scope, conversationId)
      if (context.fixed) throw new HttpError(409, 'employee_environment_fixed')
      if (input.contextRevision !== undefined && context.revision !== input.contextRevision)
        throw new HttpError(409, 'context_revision_changed')
      const environment =
        context.environmentId ?? (await defaultAssistantEnvironment(client, scope))
      const grant = (
        await client.query<
          ToolIdentity & { environment_id: string; node_id: string; team_id: string }
        >(
          `SELECT g.*,n.node_id,t.id AS team_id FROM tool_grants g JOIN node_bindings n ON n.environment_id=g.environment_id
        JOIN visible_teams t ON t.workspace_id=g.workspace_id AND (($5::uuid IS NULL AND t.is_general) OR t.id=$5)
        WHERE g.id=$1 AND g.owner_id=$2 AND g.workspace_id=$3 AND n.environment_id=$4 AND n.team_id IS NULL
        AND g.revoked_at IS NULL AND n.revoked_at IS NULL AND NOT t.is_example FOR SHARE OF g,n,t`,
          [input.grantId, scope.userId, scope.workspace.id, environment, context.teamId],
        )
      ).rows[0]
      if (!grant) throw new HttpError(403, 'tool_grant_required')
      await requireTeamIntake(client, grant.team_id)
      return this.openOperation(client, scope, conversationId, input, grant)
    })
  }
  async openOperation(
    client: PoolClient,
    scope: OwnerScope,
    conversationId: string,
    input: BackgroundRequest,
    grant: OperationTarget,
    team?: WorkActionOrigin,
  ) {
    const taskId = team?.taskId ?? randomUUID(),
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
    if (!team)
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
      `INSERT INTO executions(id,conversation_id,request_id,node_id,requested_environment,input_id,reply_id,state,task_id,workflow_id,requested_context_revision)
        VALUES($1,$2,$3,$4,$5,$6,$7,'waiting-approval',$8,$9,$10)`,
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
        input.contextRevision ?? null,
      ],
    )
    await client.query(
      'INSERT INTO work_operations(id,execution_id,grant_id,environment_id,identity,parameters,digest,employee_grant_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [
        operationId,
        executionId,
        team ? null : input.grantId,
        grant.environment_id,
        identity,
        input.parameters,
        digest,
        team ? input.grantId : null,
      ],
    )
    if (team)
      await client.query(
        `INSERT INTO work_action_calls(operation_id,task_id,team_id,employee_id,action_id,action_version,application_id,application_version,connection_id,account_id,lookup_tool,title,origin,source,request_id,input_digest)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [
          operationId,
          taskId,
          team.teamId,
          team.employeeId,
          team.actionId,
          team.actionVersion,
          team.applicationId,
          team.applicationVersion,
          team.connectionId,
          team.accountId,
          team.lookupTool,
          input.title,
          team.origin,
          team.source,
          team.requestId,
          team.inputDigest,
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
  }
  async byExecution(client: PoolClient, id: string) {
    return publicRecord(await lockOperation(client, id))
  }
  async list(
    scope: OwnerScope,
    conversationId?: string,
    reader: Pick<PoolClient, 'query'> = this.database.pool,
  ) {
    if (conversationId) await requireConversation(reader, scope, conversationId)
    const result = await reader.query<HeldOperation>(
      operationRows +
        ' WHERE c.owner_id=$1 AND c.workspace_id=$2 AND ($3::text IS NULL OR e.conversation_id::text=$3) ORDER BY t.created_at,a.id',
      [scope.userId, scope.workspace.id, conversationId ?? null],
    )
    return result.rows.map(publicRecord)
  }
  async get(scope: OwnerScope, id: string) {
    const row = (
      await this.database.pool.query<HeldOperation>(
        operationRows + ' WHERE a.id::text=$1 AND c.owner_id=$2 AND c.workspace_id=$3',
        [id, scope.userId, scope.workspace.id],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'approval_not_found')
    return publicRecord(row)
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
      if (
        input.decision === 'approved' &&
        (row.expired || !row.authorized || !row.lookupAuthorized)
      )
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
