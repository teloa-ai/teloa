export { runPrivateQuestion } from './private-question.ts'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  conversationFailureReasons,
  workFailureReasons,
  type AssistantMode,
  type ModelRoute,
} from '@teloa/protocol'
import {
  ControlError,
  canReportPrivateCapabilities,
  protocolVersion,
  privateCapabilitiesProtocolVersion,
  savedMaterialProtocolVersion,
  projectDialogReceiptProtocolVersion,
  canReportProjectReceipts,
  canReportSavedMaterial,
  toolActivityProtocolVersion,
  isCanonicalWorkingFile,
  canReportExecutionTeam,
  canReportChatTools,
  canReviewTurnFiles,
  encodeControl,
  type Binding,
  type ControlFrame,
  type ExecutionCommand,
  type ExecutionPlace,
  type PersistentEvent,
  type ReferencedEvent,
} from '@teloa/protocol/node'
import type { Database } from '../storage/index.ts'
import type { WorkspaceModelSettings } from '../models/index.ts'
import type { OwnerProfiles } from '../profiles/index.ts'
import { needsModelProvider, recordModelAttempt } from '../models/index.ts'
import { PersonalInputs } from './personal-input.ts'
import { requestDialogueStop } from './dialogue-stop.ts'
import { recordToolActivity } from './tool-activity.ts'
export type { PersonalInputs } from './personal-input.ts'
import {
  requireWritableConversation,
  requireConversation,
  saveExecutionMessage,
} from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { recordOperationOutcome } from '../orchestration/index.ts'
import { attachMessageFiles, readMessageUploadIds, type FileStore } from '../files/index.ts'
import { receiveTurn, blockTurn, type TurnState } from '../work-queue/index.ts'

type Scope = { userId: string; workspace: { id: string } }
type ConversationPolicy = {
  authorize: (client: PoolClient) => Promise<void>
  model: (client: PoolClient) => Promise<string | null>
} & (
  | { kind: 'question'; prompt: (client: PoolClient) => Promise<string> }
  | {
      kind: 'employee'
      employeeId: string
      pinRole: (c: PoolClient, execution: string) => Promise<void>
    }
)
interface PeerCapabilities {
  continuation: boolean
  toolActivity: boolean
  savedMaterial: boolean
  projectReceipts: boolean
  privateCapabilities: boolean
  executionTeam: boolean
  replyWorkingFiles: boolean
  turnReview: boolean
  composerCommands: boolean
  assistantCreator: boolean
  operations: boolean
  teamWork: boolean
  assistantReports: boolean
  teamActions: boolean
  mcpActions: boolean
  personalModels: boolean
  modelAttempts: boolean
  modelProviders: boolean
  modelDetails: boolean
  workspace: boolean
  questions: boolean
  questionModels: boolean
  employeeDialogues: boolean
  conversationAttachments: boolean
}
function missingCapability(
  command: ExecutionCommand,
  peer: PeerCapabilities,
  modelAccount: string | null,
) {
  if (command.composerCommand && !peer.composerCommands) return 'node_composer_commands_required'
  if (command.continueFrom && !peer.continuation) return 'node_continuation_capability_required'
  if (command.reviewFiles && !peer.turnReview) return 'node_turn_review_capability_required'
  const action = command.action
  if ('assistantMode' in action && action.assistantMode && !peer.assistantCreator)
    return 'node_creator_capability_required'
  if (command.attachments && !peer.conversationAttachments)
    return 'node_attachment_capability_required'
  if (
    action.kind === 'prepareOperation' &&
    action.route === 'team-mcp' &&
    (!peer.mcpActions || !peer.teamActions)
  )
    return 'team_mcp_action_node_required'
  if (action.kind === 'employeeDialogue' && !peer.employeeDialogues)
    return 'node_employee_dialogue_capability_required'
  if (action.kind === 'assistantReport' && !peer.assistantReports)
    return 'node_assistant_report_capability_required'
  if (command.questionOnly && !peer.questions) return 'node_question_capability_required'
  if ((command.place && !peer.workspace) || (command.reportWorkingFiles && !peer.replyWorkingFiles))
    return 'node_workspace_capability_required'
  const canUseModel =
    action.kind === 'employeeDialogue'
      ? peer.employeeDialogues
      : command.questionOnly
        ? peer.questionModels
        : peer.personalModels
  if ((modelAccount && !canUseModel) || (command.modelBackoff && !peer.modelAttempts))
    return 'node_model_capability_required'
  return null
}

type Ack = Extract<ControlFrame, { type: 'ack' }>
type Delta = Extract<ControlFrame, { type: 'messageDelta' }>
type Snapshot = Extract<ControlFrame, { type: 'snapshot' }>
interface RunRow {
  stop_command_id: string | null
  stop_receipt: Ack['status'] | null
  composer_effort: string | null
  composer_team_enabled: boolean
  model_account_id: string | null
  task_id: string | null
  continuation_of: string | null
  task_draft_ids: string[]
  id: string
  conversation_id: string
  input_id: string
  reply_id: string
  node_id: string
  requested_environment: string | null
  requested_context_revision: number | null
  place: ExecutionPlace | null
  state: string
  through_seq: string
  review_reason: string | null
}
const terminal = ['completed', 'failed', 'cancelled']
const runAccess = `SELECT e.* FROM executions e JOIN node_bindings n ON n.node_id=e.node_id
 WHERE e.id=$1 AND n.node_id=$2 AND n.platform_id=$3 AND n.owner_id=$4 AND n.workspace_id=$5
 AND n.environment_id=$6 AND n.team_id IS NOT DISTINCT FROM $7::uuid AND n.revoked_at IS NULL`
function targetParams(b: Binding, id: string) {
  return [id, b.nodeId, b.platformId, b.userId, b.workspaceId, b.environmentId, b.teamId]
}
function response(row: RunRow) {
  const visibleReasons: readonly string[] = row.task_id
    ? workFailureReasons
    : conversationFailureReasons
  return {
    executionId: row.id,
    conversationId: row.conversation_id,
    inputMessageId: row.input_id,
    replyMessageId: row.reply_id,
    nodeId: row.node_id,
    state: row.state,
    through: Number(row.through_seq),
    reviewReason:
      row.state === 'failed' &&
      row.review_reason !== null &&
      !visibleReasons.includes(row.review_reason)
        ? null
        : row.review_reason,
    ...(row.stop_command_id ? { stopCommandId: row.stop_command_id } : {}),
    ...(row.stop_receipt ? { stopReceipt: row.stop_receipt } : {}),
    modelAccountId: row.model_account_id,
    ...(row.place ? { place: row.place } : {}),
  }
}
export interface ExecutionUpdate {
  userId: string
  workspaceId: string
  conversationId: string
  executionId: string
  update: PersistentEvent['data'] | Delta | { kind: 'executionChanged' }
}
export class Executions {
  readonly personalInputs: PersonalInputs
  readonly updates = new EventEmitter<{ update: [ExecutionUpdate] }>()
  private readonly db: Database
  private readonly files: FileStore
  private readonly models: WorkspaceModelSettings
  constructor(
    db: Database,
    files: FileStore,
    models: WorkspaceModelSettings,
    private readonly profiles: OwnerProfiles,
  ) {
    this.personalInputs = new PersonalInputs(db)
    this.db = db
    this.files = files
    this.models = models
  }
  async start(
    scope: Scope,
    conversationId: string,
    requestId: string,
    text: string,
    requested: string | null,
    requestedRevision: number | null,
    resolve: (
      client: PoolClient,
      modelId: string | null,
      mode: AssistantMode,
    ) => Promise<{
      target: Binding
      place: ExecutionPlace | undefined
      composerCommand?: true
      referenceContext?: string
      reportWorkingFiles?: boolean
    }>,
    modelCapabilities: (
      nodeId: string,
    ) => Pick<PeerCapabilities, 'modelAttempts' | 'modelProviders' | 'modelDetails'>,
    policy?: ConversationPolicy,
    attachments: string[] = [],
    expectedMode?: AssistantMode,
    options?: {
      continuation?: { executionId: string; prefixSha256: string; inputMessageId: string }
      taskDraftIds?: string[] | undefined
      reviewFiles?: true | undefined
      applicationConnections?: import('@teloa/protocol').ApplicationConnectionChoice[] | undefined
    },
  ) {
    const {
      continuation,
      taskDraftIds = [],
      reviewFiles,
      applicationConnections = [],
    } = options ?? {}
    const orderedConnections = [...applicationConnections].sort((a, b) =>
      a.applicationId.localeCompare(b.applicationId),
    )
    return this.db.transaction(async (client) => {
      if (policy) await policy.authorize(client)
      else await requireConversation(client, scope, conversationId)
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        conversationId + ':' + requestId,
      ])
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'conversation-admission:' + conversationId,
      ])
      const prior = (
        await client.query<
          RunRow & {
            body: string
            mode: AssistantMode
            reviewFiles: boolean
            connections: import('@teloa/protocol').ApplicationConnectionChoice[]
          }
        >(
          `SELECT e.*,m.body,c.assistant_mode AS mode,
           e.requested_file_review AS "reviewFiles",
           COALESCE((SELECT jsonb_agg(jsonb_build_object('applicationId', sel.application_id, 'connectionId', sel.connection_id) ORDER BY sel.application_id)
             FROM dialogue_application_connections sel WHERE sel.execution_id=e.id AND sel.explicit), '[]'::jsonb) AS connections
           FROM executions e JOIN conversation_messages m ON m.id=e.input_id
           JOIN conversations c ON c.id=e.conversation_id WHERE e.conversation_id=$1 AND e.request_id=$2`,
          [conversationId, requestId],
        )
      ).rows[0]
      if (prior) {
        if (
          prior.task_id ||
          prior.continuation_of !== (continuation?.executionId ?? null) ||
          !isDeepStrictEqual(prior.task_draft_ids, taskDraftIds) ||
          (expectedMode !== undefined && expectedMode !== prior.mode) ||
          prior.body !== text ||
          prior.reviewFiles !== Boolean(reviewFiles) ||
          !isDeepStrictEqual(prior.connections, orderedConnections) ||
          prior.requested_environment !== requested ||
          prior.requested_context_revision !== requestedRevision ||
          (!continuation &&
            JSON.stringify(await readMessageUploadIds(client, prior.input_id)) !==
              JSON.stringify(attachments))
        )
          throw new HttpError(409, 'request_conflict')
        return response(prior)
      }
      const recordedMode = await requireWritableConversation(client, conversationId)
      const mode = policy ? 'standard' : recordedMode
      if (expectedMode !== undefined && mode !== expectedMode)
        throw new HttpError(409, 'assistant_mode_changed')
      const primary = policy ? null : await this.models.primary(client, scope, conversationId)
      if (primary && !primary.available) throw new HttpError(409, 'execution_model_unavailable')
      const modelId = policy ? await policy.model(client) : (primary?.id ?? null)
      if (policy?.kind === 'employee' && !modelId)
        throw new HttpError(409, 'employee_binding_missing')
      const basics = policy ? null : await this.profiles.forWork(client, scope)
      const { target, place, reportWorkingFiles, composerCommand, referenceContext } =
        await resolve(client, modelId, mode)
      const userPrompt = referenceContext ? referenceContext + '\n\nUser message:\n' + text : text
      const prompt =
        policy?.kind === 'question'
          ? await policy.prompt(client)
          : composerCommand
            ? referenceContext
              ? JSON.stringify({ line: text, referenceContext })
              : text
            : basics
              ? 'Current owner settings (quoted metadata): ' +
                JSON.stringify(basics) +
                '\n\nUser message:\n' +
                userPrompt
              : userPrompt
      if (reviewFiles && (!place || target.teamId || policy || mode !== 'standard' || continuation))
        throw new HttpError(409, 'turn_review_context_unavailable')
      if (mode === 'creator' && (!place || target.teamId))
        throw new HttpError(409, 'creator_environment_required')
      const capabilities = modelCapabilities(target.nodeId)
      if (
        modelId &&
        !capabilities.modelDetails &&
        (primary?.effort ||
          (await this.requiresProvider(client, scope.workspace.id, capabilities, modelId)))
      )
        throw new HttpError(409, 'node_model_capability_required')
      const backoff = await this.models.policyForNode(client, scope, capabilities.modelAttempts)
      // Lock the real binding through admission so revocation cannot race ownership validation.
      const bound = await client.query(
        `SELECT node_id FROM node_bindings WHERE node_id=$1 AND owner_id=$2 AND workspace_id=$3
        AND team_id IS NOT DISTINCT FROM $5::uuid AND revoked_at IS NULL AND environment_id=$4 FOR SHARE`,
        [
          target.nodeId,
          scope.userId,
          scope.workspace.id,
          target.environmentId,
          policy ? target.teamId : null,
        ],
      )
      if (!bound.rowCount) throw new HttpError(409, 'environment_unavailable')
      const id = randomUUID(),
        inputId = continuation?.inputMessageId ?? randomUUID(),
        replyId = randomUUID()
      const command: ExecutionCommand = {
        type: 'command',
        executionId: id,
        commandId: randomUUID(),
        binding: target,
        ...(composerCommand && { composerCommand }),
        ...(continuation && {
          continueFrom: {
            executionId: continuation.executionId,
            prefixSha256: continuation.prefixSha256,
          },
        }),
        ...(policy?.kind === 'question' ? { questionOnly: true as const } : {}),
        ...(place ? { place } : {}),
        ...(reviewFiles && { reviewFiles }),
        ...(place && reportWorkingFiles && policy?.kind !== 'question'
          ? { reportWorkingFiles: true }
          : {}),
        ...(backoff ? { modelBackoff: backoff } : {}),
        action:
          policy?.kind === 'employee' && modelId
            ? {
                kind: 'employeeDialogue',
                conversationId,
                inputMessageId: inputId,
                replyMessageId: replyId,
                employeeId: policy.employeeId,
                modelAccountId: modelId,
              }
            : {
                kind: 'start',
                ...(mode === 'creator' && { assistantMode: mode }),
                conversationId,
                inputMessageId: inputId,
                replyMessageId: replyId,
                ...(modelId ? { modelAccountId: modelId } : {}),
                text: continuation
                  ? 'Continue the verified native conversation.'
                  : prompt || 'The user sent the attached files.',
              },
      }
      if (!continuation)
        await saveExecutionMessage(client, {
          workspaceId: scope.workspace.id,
          id: inputId,
          conversationId,
          executionId: id,
          role: 'user',
          text,
        })
      const row = await client.query<RunRow>(
        `INSERT INTO executions(id,conversation_id,request_id,node_id,requested_environment,input_id,reply_id,model_account_id,model_price,requested_context_revision,place,continuation_of,task_draft_ids,composer_effort,composer_team_enabled,requested_file_review)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,(SELECT settings->'price' FROM team_accounts WHERE id=$8),$9,$10,$11,$12,$13,coalesce((SELECT composer_team_enabled FROM conversations WHERE id=$2),true),$14) RETURNING *`,
        [
          id,
          conversationId,
          requestId,
          target.nodeId,
          requested,
          inputId,
          replyId,
          modelId,
          requestedRevision,
          place ?? null,
          continuation?.executionId ?? null,
          taskDraftIds,
          primary?.effort ?? null,
          Boolean(reviewFiles),
        ],
      )
      if (attachments.length) {
        if (policy?.kind === 'question')
          throw new HttpError(403, 'question_attachments_unavailable')
        command.attachments = await attachMessageFiles(
          this.files,
          client,
          target,
          conversationId,
          id,
          inputId,
          attachments,
        )
      }
      if (policy?.kind === 'employee') await policy.pinRole(client, id)
      try {
        encodeControl(command)
      } catch (error) {
        if (
          command.action.kind !== 'start' ||
          !(error instanceof ControlError) ||
          error.closeCode !== 1009
        )
          throw error
        const file = await this.files.publish(
          client,
          target,
          id,
          inputId,
          { kind: 'input', messageId: inputId },
          Buffer.from(prompt),
        )
        command.action = {
          kind: 'startWithFile',
          ...(mode === 'creator' && { assistantMode: mode }),
          conversationId,
          inputMessageId: inputId,
          replyMessageId: replyId,
          ...(modelId ? { modelAccountId: modelId } : {}),
          file,
        }
      }
      await client.query(
        'INSERT INTO execution_commands(id,execution_id,payload) VALUES($1,$2,$3)',
        [command.commandId, id, command],
      )
      if (continuation)
        await appendWorkbenchChange(client, scope.workspace.id, {
          kind: 'executionChanged',
          conversationId,
          executionId: id,
          state: 'queued',
        })
      return response(row.rows[0]!)
    })
  }
  async get(scope: Scope, id: string) {
    const row = (
      await this.db.pool.query<RunRow>(
        `SELECT e.* FROM executions e JOIN main_conversations c ON c.id=e.conversation_id
      WHERE e.id::text=$1 AND c.owner_id=$2 AND c.workspace_id=$3`,
        [id, scope.userId, scope.workspace.id],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'execution_not_found')
    return response(row)
  }
  async live(binding: Binding) {
    const rows = await this.db.pool.query<{ id: string }>(
      `SELECT id FROM executions WHERE node_id=$1 AND NOT(state=ANY($2::text[])) ORDER BY id`,
      [binding.nodeId, terminal],
    )
    return rows.rows
  }
  stopDialogue(owner: Scope, conversation: string, execution: string) {
    return this.db.transaction((client) =>
      requestDialogueStop(client, owner, conversation, execution),
    )
  }
  async dueDialogueStops(online: string[]) {
    const result = await this.db.pool.query<{ id: string; node_id: string }>(
      `WITH due AS (SELECT id FROM executions WHERE stop_command_id IS NOT NULL AND node_id=ANY($1::uuid[])
         AND state IN ('queued','accepted','running') AND stop_next_check<=clock_timestamp()
         ORDER BY stop_next_check,id LIMIT 32 FOR UPDATE SKIP LOCKED)
       UPDATE executions e SET stop_next_check=clock_timestamp()+interval '3 seconds'
         FROM due WHERE e.id=due.id RETURNING e.id,e.node_id`,
      [online],
    )
    return result.rows
  }
  private async requiresProvider(
    c: PoolClient,
    workspace: string,
    support: Pick<PeerCapabilities, 'modelProviders' | 'modelDetails'>,
    account: string | null,
    workExecution: string | null = null,
  ) {
    const { rows } = await c.query<{ settings: ModelRoute }>(
      `SELECT a.settings FROM team_accounts a WHERE a.workspace_id=$1 AND a.kind='model'
       AND a.id=COALESCE($2::uuid,(SELECT model_id FROM work_turns WHERE execution_id=$3 AND workspace_id=$1))`,
      [workspace, account, workExecution],
    )
    return !!rows[0] && needsModelProvider(rows[0].settings, support)
  }
  private async locked(client: PoolClient, b: Binding, id: string) {
    const row = (
      await client.query<RunRow>(runAccess + ' FOR UPDATE OF e FOR SHARE OF n', targetParams(b, id))
    ).rows[0]
    if (!row) throw new ControlError('execution_scope_rejected')
    return row
  }
  async dispatch(
    b: Binding,
    id: string,
    knownByNode: boolean,
    peer: PeerCapabilities,
  ): Promise<ControlFrame | undefined> {
    return this.db.transaction(async (client) => {
      const run = await this.locked(client, b, id)
      if (terminal.includes(run.state) || run.state === 'waiting') return
      if (run.stop_command_id) {
        if (!knownByNode)
          return { type: 'reconcile', executionId: id, through: Number(run.through_seq) }
        return {
          type: 'command',
          executionId: id,
          binding: b,
          commandId: run.stop_command_id,
          action: { kind: 'cancel' },
        }
      }
      const row = (
        await client.query<{
          id: string
          payload: ExecutionCommand
          first_dispatch: Date | null
          receipt: string | null
        }>('SELECT * FROM execution_commands WHERE execution_id=$1 ORDER BY id LIMIT 1', [id])
      ).rows[0]
      if (!row) return
      if (row.payload.action.kind === 'employeeDialogue' || row.payload.questionOnly) {
        const inactive = await client.query(
          `SELECT 1 FROM employee_dialogues d WHERE d.conversation_id=
          COALESCE((SELECT parent_id FROM side_chats WHERE id=$1),$1) AND NOT EXISTS(SELECT 1 FROM active_employee_dialogues live WHERE live.conversation_id=d.conversation_id)`,
          [run.conversation_id],
        )
        if (inactive.rowCount) {
          if (row.first_dispatch)
            return { type: 'reconcile', executionId: id, through: Number(run.through_seq) }
          await client.query(
            "UPDATE executions SET state='cancelled',review_reason='employee_dialogue_unavailable' WHERE id=$1",
            [id],
          )
          await appendWorkbenchChange(client, b.workspaceId, {
            kind: 'executionChanged',
            conversationId: run.conversation_id,
            executionId: id,
            state: 'cancelled',
          })
          return
        }
      }
      if (row.payload.questionOnly) {
        const review = (
          await client.query<{ active: boolean; inactive_reason: string }>(
            `SELECT j.inactive_reason,EXISTS(SELECT 1 FROM active_private_questions permitted
          WHERE permitted.conversation_id=j.conversation_id AND permitted.request_id=j.request_id AND permitted.environment_id=$2) AS active
          FROM private_question_runs j WHERE j.conversation_id=$1`,
            [run.conversation_id, b.environmentId],
          )
        ).rows[0]
        if (review && !review.active) {
          if (row.first_dispatch)
            return { type: 'reconcile', executionId: id, through: Number(run.through_seq) }
          await client.query(
            "UPDATE executions SET state='cancelled',review_reason=$2 WHERE id=$1",
            [id, review.inactive_reason],
          )
          return
        }
      }
      const capabilityProblem =
        missingCapability(row.payload, peer, run.model_account_id) ??
        (!peer.modelDetails &&
        (run.composer_effort ||
          ((run.model_account_id || run.task_id) &&
            (await this.requiresProvider(
              client,
              b.workspaceId,
              peer,
              run.model_account_id,
              run.task_id ? run.id : null,
            ))))
          ? 'node_model_capability_required'
          : null)
      if (capabilityProblem) {
        // Keep the chosen model, directory and application transport when an older peer connects.
        if (!row.first_dispatch && run.review_reason !== capabilityProblem) {
          await client.query("UPDATE executions SET state='queued',review_reason=$2 WHERE id=$1", [
            id,
            capabilityProblem,
          ])
          await appendWorkbenchChange(client, b.workspaceId, {
            kind: 'executionChanged',
            conversationId: run.conversation_id,
            executionId: id,
            state: 'queued',
          })
        }
        if (!row.first_dispatch || knownByNode) return
        return { type: 'reconcile', executionId: id, through: Number(run.through_seq) }
      }
      if (
        (row.payload.action.kind === 'prepareOperation' &&
          !(row.payload.action.route ? peer.teamActions : peer.operations)) ||
        (row.payload.action.kind === 'teamWork' && !peer.teamWork)
      )
        return
      if (!row.first_dispatch) {
        if (
          run.review_reason === 'node_model_capability_required' ||
          run.review_reason === 'node_continuation_capability_required' ||
          run.review_reason === 'node_workspace_capability_required' ||
          run.review_reason === 'node_turn_review_capability_required' ||
          run.review_reason === 'node_question_capability_required' ||
          run.review_reason === 'team_mcp_action_node_required' ||
          run.review_reason === 'node_employee_dialogue_capability_required' ||
          run.review_reason === 'node_assistant_report_capability_required'
        )
          await client.query('UPDATE executions SET review_reason=NULL WHERE id=$1', [id])
        if (run.composer_team_enabled && peer.executionTeam && canReportExecutionTeam(row.payload))
          row.payload.reportExecutionTeam = true
        if (peer.toolActivity && canReportChatTools(row.payload))
          row.payload.reportToolActivity = true
        if (!run.task_id && peer.turnReview && canReviewTurnFiles(row.payload))
          row.payload.reviewFiles = true
        if (peer.savedMaterial && canReportSavedMaterial(row.payload))
          row.payload.reportSavedMaterial = true
        if (peer.projectReceipts && canReportProjectReceipts(row.payload))
          row.payload.reportProjectReceipts = true
        if (peer.privateCapabilities && canReportPrivateCapabilities(row.payload))
          row.payload.reportCapabilityObservation = true
        await client.query(
          'UPDATE execution_commands SET first_dispatch=now(),payload=$2 WHERE id=$1',
          [row.id, row.payload],
        )
        return row.payload
      }
      if (
        knownByNode &&
        row.receipt !== 'rejected' &&
        (!row.payload.reportExecutionTeam || peer.executionTeam) &&
        (!row.payload.reportToolActivity || peer.toolActivity) &&
        (!row.payload.reportSavedMaterial || peer.savedMaterial) &&
        (!row.payload.reportProjectReceipts || peer.projectReceipts) &&
        (!row.payload.reportCapabilityObservation || peer.privateCapabilities)
      )
        return row.payload
      return { type: 'reconcile', executionId: id, through: Number(run.through_seq) }
    })
  }
  async ack(b: Binding, frame: Ack) {
    await this.db.transaction(async (client) => {
      const run = await this.locked(client, b, frame.executionId)
      if (run.stop_command_id === frame.commandId) {
        await client.query(
          "UPDATE executions SET stop_receipt=$2 WHERE id=$1 AND (stop_receipt IS NULL OR stop_receipt='rejected')",
          [run.id, frame.status],
        )
        return
      }
      const result = await client.query(
        'UPDATE execution_commands SET receipt=COALESCE(receipt,$3) WHERE id=$1 AND execution_id=$2',
        [frame.commandId, run.id, frame.status],
      )
      if (!result.rowCount) throw new ControlError('command_scope_rejected')
      if (
        frame.status === 'rejected' &&
        !terminal.includes(run.state) &&
        run.state !== 'needs-review'
      ) {
        await client.query(
          "UPDATE executions SET state='needs-review', review_reason='node_rejected_command' WHERE id=$1",
          [run.id],
        )
        const turn = (
          await client.query<TurnState>(
            'SELECT * FROM work_turns WHERE execution_id=$1 FOR UPDATE',
            [run.id],
          )
        ).rows[0]
        if (turn && !['done', 'blocked', 'cancelled'].includes(turn.status))
          await blockTurn(client, turn, 'node_rejected_command')
        await appendWorkbenchChange(client, b.workspaceId, {
          kind: 'executionChanged',
          conversationId: run.conversation_id,
          executionId: run.id,
          state: 'needs-review',
        })
      } else if (run.state === 'queued') {
        await client.query("UPDATE executions SET state='accepted' WHERE id=$1", [run.id])
        await appendWorkbenchChange(client, b.workspaceId, {
          kind: 'executionChanged',
          conversationId: run.conversation_id,
          executionId: run.id,
          state: 'accepted',
        })
      }
    })
  }
  async snapshot(b: Binding, frame: Snapshot) {
    return this.db.transaction(async (client) => {
      const row = await this.locked(client, b, frame.executionId)
      if (terminal.includes(row.state)) return false
      // The Node replays its durable terminal events after the snapshot; a stop receipt cannot replace them.
      if (
        row.stop_command_id &&
        frame.state === 'finished' &&
        frame.lastSeq >= Number(row.through_seq)
      )
        return false
      // Re-sending this preparation only requests a fresh platform check. An issued operation can only be inspected.
      if (
        row.task_id &&
        frame.lastSeq >= Number(row.through_seq) &&
        (await client.query('SELECT 1 FROM work_operations WHERE execution_id=$1', [row.id]))
          .rowCount
      )
        return true
      if (
        frame.state === 'unknown' ||
        frame.state === 'needs-review' ||
        frame.lastSeq < Number(row.through_seq)
      ) {
        const turn = (
          await client.query<TurnState>(
            'SELECT * FROM work_turns WHERE execution_id=$1 FOR UPDATE',
            [row.id],
          )
        ).rows[0]
        // A missing command can be sent again only when the platform proves no model input was issued.
        if (turn && !turn.issued_at && frame.state === 'unknown' && Number(row.through_seq) === 0)
          return turn.status === 'ready'
        if (row.state === 'needs-review' && row.review_reason === 'node_history_unavailable')
          return false
        await client.query(
          "UPDATE executions SET state='needs-review',review_reason='node_history_unavailable' WHERE id=$1",
          [row.id],
        )
        if (turn && !['done', 'blocked', 'cancelled'].includes(turn.status))
          await blockTurn(client, turn, 'node_history_unavailable')
        await appendWorkbenchChange(client, b.workspaceId, {
          kind: 'executionChanged',
          conversationId: row.conversation_id,
          executionId: row.id,
          state: 'needs-review',
        })
        return false
      }
      return frame.state === 'accepted' || frame.state === 'running' || frame.state === 'finished'
    })
  }
  async delta(b: Binding, frame: Delta) {
    const run = (await this.db.pool.query<RunRow>(runAccess, targetParams(b, frame.executionId)))
      .rows[0]
    if (!run || run.reply_id !== frame.messageId) throw new ControlError('message_scope_rejected')
    if (!terminal.includes(run.state)) this.notify(b, run, frame)
  }
  async transferProblem(b: Binding, frame: Extract<ControlFrame, { type: 'fileProblem' }>) {
    await this.db.transaction(async (client) => {
      // An unavailable optional tool input does not invalidate delivery of the employee's report.
      if (await this.files.isProgramInput(client, b, frame.executionId, frame.fileId)) return
      const row = await this.locked(client, b, frame.executionId)
      if (terminal.includes(row.state) || row.review_reason === frame.reason) return
      await client.query(
        "UPDATE executions SET state='needs-review',review_reason=$2 WHERE id=$1",
        [row.id, frame.reason],
      )
      await appendWorkbenchChange(client, b.workspaceId, {
        kind: 'executionChanged',
        conversationId: row.conversation_id,
        executionId: row.id,
        state: 'needs-review',
      })
    })
  }
  async record(
    b: Binding,
    frame: PersistentEvent | ReferencedEvent,
    version: number = protocolVersion,
  ) {
    const checkToolReceipt = (data: Extract<PersistentEvent['data'], { kind: 'toolActivity' }>) => {
      if (data.call.savedMaterial && (version < savedMaterialProtocolVersion || !b.teamId))
        throw new ControlError('saved_material_not_negotiated')
      if (data.call.projectReceipt && (version < projectDialogReceiptProtocolVersion || !b.teamId))
        throw new ControlError('project_receipt_not_negotiated')
      if (version < toolActivityProtocolVersion)
        throw new ControlError('tool_activity_not_negotiated')
      if (
        data.call.capabilities &&
        (version < privateCapabilitiesProtocolVersion || b.teamId !== null)
      )
        throw new ControlError('capability_observation_not_negotiated')
    }
    if (frame.data.kind === 'toolActivity') checkToolReceipt(frame.data)
    // The Worker can hold this turn while its durable Node receipt is being applied.
    // Retry a database-confirmed rollback before acknowledging the original event.
    const result = await this.db.retryRolledBackTransaction(async (client) => {
      const run = await this.locked(client, b, frame.executionId)
      const unpack = async (item: PersistentEvent | ReferencedEvent) =>
        item.data.kind === 'fileRef'
          ? (await this.files.resolve(client, b, item as ReferencedEvent)).data
          : item.data
      const prior = (
        await client.query<{ payload: PersistentEvent }>(
          'SELECT payload FROM execution_events WHERE (execution_id=$1 AND seq=$2) OR id=$3',
          [run.id, frame.seq, frame.eventId],
        )
      ).rows
      if (prior.length && (prior.length !== 1 || !isDeepStrictEqual(prior[0]!.payload, frame)))
        throw new ControlError('conflicting_event')
      if (!prior.length) {
        const data = await unpack(frame)
        if (data.kind === 'toolActivity') {
          checkToolReceipt(data)
          const admitted = await client.query(
            `SELECT 1 FROM execution_commands WHERE execution_id=$1 AND first_dispatch IS NOT NULL AND payload @> $2::jsonb`,
            [
              run.id,
              {
                reportToolActivity: true,
                ...(data.call.capabilities && { reportCapabilityObservation: true }),
                ...(data.call.savedMaterial && { reportSavedMaterial: true }),
                ...(data.call.projectReceipt && { reportProjectReceipts: true }),
              },
            ],
          )
          if (!admitted.rowCount) throw new ControlError('tool_activity_not_negotiated')
        }
        if (data.kind === 'executionTeam') {
          const admitted = await client.query(
            `SELECT 1 FROM execution_commands WHERE execution_id=$1 AND first_dispatch IS NOT NULL AND payload @> '{"reportExecutionTeam":true}'::jsonb`,
            [run.id],
          )
          if (!admitted.rowCount) throw new ControlError('execution_team_not_negotiated')
        }
        if (data.kind === 'messageCommitted' && data.workingFiles) {
          const place = run.place
          if (
            run.task_id ||
            !place ||
            data.messageId !== run.reply_id ||
            !data.workingFiles.every((path) => isCanonicalWorkingFile(place.directory, path))
          )
            throw new ControlError('working_file_scope_rejected')
          const permitted = await client.query(
            'SELECT 1 FROM execution_commands WHERE execution_id=$1 AND first_dispatch IS NOT NULL AND payload @> \'{"reportWorkingFiles":true}\'::jsonb',
            [run.id],
          )
          if (!permitted.rowCount) throw new ControlError('working_files_not_negotiated')
        }
        await client.query(
          'INSERT INTO execution_events(execution_id,seq,id,payload) VALUES($1,$2,$3,$4)',
          [run.id, frame.seq, frame.eventId, frame],
        )
      }
      let through = Number(run.through_seq)
      const applied: PersistentEvent['data'][] = []
      // Each query reads only the immediately following sequence. A gap stays durable and unacknowledged.
      for (;;) {
        const next = (
          await client.query<{ payload: PersistentEvent | ReferencedEvent }>(
            'SELECT payload FROM execution_events WHERE execution_id=$1 AND seq=$2',
            [run.id, through + 1],
          )
        ).rows[0]
        if (!next) break
        const data = await unpack(next.payload)
        if (terminal.includes(run.state)) throw new ControlError('event_after_completion')
        if (data.kind === 'modelAttempt') {
          if (await recordModelAttempt(client, run.id, data.attempt))
            await appendWorkbenchChange(client, b.workspaceId, {
              kind: 'modelAttemptChanged',
              conversationId: run.conversation_id,
              executionId: run.id,
            })
        } else if (data.kind === 'toolActivity') {
          if (await recordToolActivity(client, run.id, data.call))
            await appendWorkbenchChange(client, b.workspaceId, {
              kind: 'toolActivityChanged',
              conversationId: run.conversation_id,
              executionId: run.id,
            })
        } else if (data.kind === 'executionTeam') {
          await client.query('UPDATE executions SET team_snapshot=$2 WHERE id=$1', [
            run.id,
            data.view,
          ])
          await appendWorkbenchChange(
            client,
            b.workspaceId,
            run.task_id
              ? { kind: 'workChanged' }
              : {
                  kind: 'executionTeamChanged',
                  conversationId: run.conversation_id,
                  executionId: run.id,
                },
          )
        } else if (data.kind === 'engineSession') {
          const associated = await client.query(
            `UPDATE executions e SET engine_session_id=$2 WHERE e.id=$1 AND (e.engine_session_id IS NULL OR e.engine_session_id=$2)
             AND EXISTS(SELECT 1 FROM execution_commands m WHERE m.execution_id=e.id AND m.first_dispatch IS NOT NULL AND m.payload ? 'modelBackoff')`,
            [run.id, data.sessionId],
          )
          if (!associated.rowCount) throw new ControlError('engine_session_conflict')
        } else if (data.kind === 'operationOutcome') {
          run.state = await recordOperationOutcome(client, b, run.id, data)
        } else if (data.kind === 'workAnswer') {
          if (!(await receiveTurn(client, b, run.id, data)))
            throw new ControlError('turn_scope_rejected')
          run.state = 'completed'
          await appendWorkbenchChange(client, b.workspaceId, {
            kind: 'executionChanged',
            conversationId: run.conversation_id,
            executionId: run.id,
            state: run.state,
          })
        } else if (data.kind === 'outputCommitted') {
          await this.files.link(client, b, run.id, data.file)
          await appendWorkbenchChange(client, b.workspaceId, {
            kind: 'conversationFilesChanged',
            conversationId: run.conversation_id,
          })
        } else if (data.kind === 'messageCommitted') {
          if (run.task_id) throw new ControlError('unexpected_background_message')
          if (data.messageId !== run.reply_id) throw new ControlError('message_scope_rejected')
          await saveExecutionMessage(client, {
            workspaceId: b.workspaceId,
            id: data.messageId,
            conversationId: run.conversation_id,
            executionId: run.id,
            role: 'assistant',
            text: data.text,
            ...(data.workingFiles ? { workingFiles: [...new Set(data.workingFiles)] } : {}),
          })
        } else {
          const teamStopped =
            run.task_id &&
            (data.kind === 'failed' || data.kind === 'cancelled') &&
            (await receiveTurn(client, b, run.id, data))
          if (run.task_id && !teamStopped && !['started', 'progress'].includes(data.kind))
            throw new ControlError('operation_receipt_required')
          run.state = data.kind === 'started' || data.kind === 'progress' ? 'running' : data.kind
          if (data.kind === 'failed') run.review_reason = data.reason
          await appendWorkbenchChange(client, b.workspaceId, {
            kind: 'executionChanged',
            conversationId: run.conversation_id,
            executionId: run.id,
            state: run.state,
          })
        }
        through += 1
        applied.push(data)
      }
      if (applied.length)
        await client.query(
          "UPDATE executions SET through_seq=$2,state=$3,review_reason=CASE WHEN $3='failed' THEN $4 WHEN $3='needs-review' THEN review_reason END WHERE id=$1",
          [run.id, through, run.state, run.review_reason],
        )
      return { run, through, applied }
    })
    for (const event of result.applied) this.notify(b, result.run, event)
    return result.through
  }
  private notify(b: Binding, run: RunRow, update: ExecutionUpdate['update']) {
    // Call receipts have a separate, scoped view. Conversation subscribers receive conversational events.
    if (
      'kind' in update &&
      (update.kind === 'engineSession' ||
        update.kind === 'modelAttempt' ||
        update.kind === 'toolActivity' ||
        update.kind === 'executionTeam')
    )
      return
    this.updates.emit('update', {
      userId: b.userId,
      workspaceId: b.workspaceId,
      conversationId: run.conversation_id,
      executionId: run.id,
      update,
    })
  }
}
declare module 'cordis' {
  interface Context {
    executions: Executions
  }
}
export const executionsPlugin = {
  inject: ['database', 'files', 'workspaceModels', 'profiles'],
  apply(ctx: Context) {
    ctx.set(
      'executions',
      new Executions(ctx.database, ctx.files, ctx.workspaceModels, ctx.profiles),
    )
  },
}
