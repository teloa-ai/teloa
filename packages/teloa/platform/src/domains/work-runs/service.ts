import { backgroundPaused } from '../background-control/index.ts'
import { randomUUID, type KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import {
  canonicalJson,
  sha256,
  checkRequestProof,
  requestProof,
  scopedPublicKey,
  sealScopedInput,
  assistantReportInput,
  isAssistantReport,
  teamWorkInput,
  workAnswer,
  type RuntimeModel,
  type ExecutionCommand,
  type Binding,
} from '@teloa/protocol/node'
import type { DeliveryCommand } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { saveExecutionMessage } from '../conversations/index.ts'
import { readFollowUp } from '../deliveries/index.ts'
import { blockTurn, releaseUnissued, signalTurn, type TurnState } from '../work-queue/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { reservationCurrent, estimatedInputTokens } from '../work-quotas/index.ts'
import { turnPrompt, turnScope } from './inputs.ts'
import { executionPlaceFor } from '../environments/index.ts'
import { needsModelProvider, withRuntimeModel } from '../models/index.ts'

export class TeamWorkRuns {
  private readonly ctx: Context
  private readonly key: KeyObject | undefined
  constructor(ctx: Context, key: KeyObject | undefined) {
    this.ctx = ctx
    this.key = key
  }
  async prepare(nodes: string[]) {
    if (!nodes.length) return false
    return this.ctx.database.transaction(async (client) => {
      const pick = (
        await client.query<
          TurnState &
            Binding & { directory: string | null; team_name: string; assignment_team: string }
        >(
          `SELECT u.*,CASE WHEN u.employee_id IS NULL THEN a.assistant_directory WHEN u.team_id=a.team_id THEN a.employee_directory ELSE review.directory END AS directory,
          team.name AS team_name,a.team_id AS assignment_team,n.platform_id AS "platformId",n.owner_id AS "userId",n.workspace_id AS "workspaceId",n.team_id AS "teamId",n.environment_id AS "environmentId",n.node_id AS "nodeId"
        FROM work_turns u JOIN work_assignments a ON a.task_id=u.task_id JOIN teams team ON team.id=a.team_id
        JOIN workspaces w ON w.id=u.workspace_id
        LEFT JOIN work_review_places review ON review.task_id=u.task_id AND review.team_id=u.team_id
        JOIN node_bindings n ON n.workspace_id=u.workspace_id AND n.owner_id=w.owner_id AND
          ((u.employee_id IS NOT NULL AND n.environment_id=CASE WHEN u.team_id=a.team_id THEN a.employee_environment ELSE review.environment_id END AND n.team_id=u.team_id) OR
           (u.employee_id IS NULL AND n.environment_id=a.assistant_environment AND n.team_id IS NULL))
        JOIN work_tasks t ON t.id=u.task_id JOIN conversations history ON history.id=t.conversation_id
          AND history.owner_id=w.owner_id AND history.workspace_id=u.workspace_id AND NOT history.is_side
        WHERE u.status='pending' AND NOT EXISTS(SELECT 1 FROM work_handoff_holds h WHERE h.source_task=t.id) AND NOT EXISTS(SELECT 1 FROM workspaces w WHERE w.id=u.workspace_id AND w.background_paused) AND t.state NOT IN('paused','completed','cancelled') AND n.revoked_at IS NULL AND n.node_id=ANY($1::uuid[])
        ORDER BY u.created_at,u.id LIMIT 1 FOR NO KEY UPDATE OF t,u SKIP LOCKED FOR SHARE OF history SKIP LOCKED`,
          [nodes],
        )
      ).rows[0]
      if (!pick) return false
      const binding: Binding = {
        platformId: pick.platformId,
        userId: pick.userId,
        workspaceId: pick.workspaceId,
        nodeId: pick.nodeId,
        environmentId: pick.environmentId,
        teamId: pick.teamId,
      }
      const owner = { userId: binding.userId, workspace: { id: binding.workspaceId } }
      let admitted
      try {
        const scope = await turnScope(this.ctx, client, owner, pick)
        const capabilities = this.ctx.nodes?.modelCapabilities(pick.nodeId) ?? {
          modelProviders: false,
          modelDetails: false,
          modelAttempts: false,
        }
        if (scope.model && needsModelProvider(scope.model, capabilities))
          throw new HttpError(409, 'node_model_capability_required')
        pick.owner_basics = await this.ctx.profiles.forWork(client, owner)
        const { prompt, handoffFiles } = await turnPrompt(
          this.ctx,
          client,
          owner,
          scope.task,
          pick,
          {
            wait: this.ctx.nodes?.supportsEvidenceWait(pick.nodeId) ?? false,
            material: this.ctx.nodes?.supportsMaterialRequests(pick.nodeId) ?? false,
            delegation: this.ctx.nodes?.supportsEmployeeHandoffs(pick.nodeId) ?? false,
            skills: this.ctx.nodes?.supportsTaskSkills(pick.nodeId) ?? false,
            skillDirectories: this.ctx.nodes?.supportsTaskSkillDirectories(pick.nodeId) ?? false,
          },
        )
        if (handoffFiles.length && !this.ctx.nodes?.supportsHandoffFiles(pick.nodeId))
          throw new HttpError(409, 'handoff_files_node_required')
        const backoff = await this.ctx.workspaceModels.policyForNode(
          client,
          owner,
          capabilities?.modelAttempts ?? false,
        )
        const place =
          pick.employee_id || !pick.directory
            ? await executionPlaceFor(
                client,
                owner,
                scope.task.conversationId,
                binding,
                binding.teamId,
                this.ctx.nodes?.supportsWorkspace(pick.nodeId) ?? false,
              )
            : { directory: pick.directory, team: { id: scope.task.teamId, name: pick.team_name } }
        if (place && pick.directory) place.directory = pick.directory
        admitted = { ...scope, estimate: estimatedInputTokens(prompt), backoff, place }
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        if (error.message === 'environment_profile_pending') return false
        await blockTurn(client, pick, error.message)
        return true
      }
      if (pick.employee_id && !pick.directory && admitted.place) {
        if (pick.team_id === pick.assignment_team)
          await client.query(
            'UPDATE work_assignments SET employee_directory=$2 WHERE task_id=$1 AND employee_directory IS NULL',
            [pick.task_id, admitted.place.directory],
          )
        else
          await client.query(
            'UPDATE work_review_places SET directory=$3 WHERE task_id=$1 AND team_id=$2 AND directory IS NULL',
            [pick.task_id, pick.team_id, admitted.place.directory],
          )
      }
      const inputId = randomUUID(),
        replyId = randomUUID(),
        command: ExecutionCommand = {
          type: 'command',
          commandId: randomUUID(),
          executionId: pick.id,
          binding,
          ...(admitted.place ? { place: admitted.place } : {}),
          ...(admitted.backoff ? { modelBackoff: admitted.backoff } : {}),
          action:
            pick.employee_id === null
              ? { kind: 'assistantReport', taskId: pick.task_id, purpose: 'submit' }
              : { kind: 'teamWork', taskId: pick.task_id, purpose: pick.purpose },
        }
      await saveExecutionMessage(client, {
        workspaceId: owner.workspace.id,
        id: inputId,
        conversationId: admitted.task.conversationId,
        executionId: pick.id,
        role: 'user',
        text: admitted.task.title,
      })
      await client.query(
        "INSERT INTO executions(id,conversation_id,request_id,node_id,requested_environment,input_id,reply_id,state,task_id,workflow_id,place)VALUES($1,$2,$1,$3,$4,$5,$6,'waiting',$7,$8,$9)",
        [
          pick.id,
          admitted.task.conversationId,
          binding.nodeId,
          binding.environmentId,
          inputId,
          replyId,
          pick.task_id,
          'team-turn-' + pick.id,
          admitted.place ?? null,
        ],
      )
      await client.query(
        'INSERT INTO execution_commands(id,execution_id,payload)VALUES($1,$2,$3)',
        [command.commandId, pick.id, command],
      )
      await client.query(
        "UPDATE work_turns SET execution_id=id,status='queued',node_id=$2,model_id=$3,account_id=$4,input_estimate=$5,price=$6,owner_basics=$7 WHERE id=$1",
        [
          pick.id,
          binding.nodeId,
          admitted.modelId,
          admitted.accountId,
          admitted.estimate,
          admitted.model?.price ?? null,
          pick.owner_basics,
        ],
      )
      await client.query(
        "INSERT INTO workflow_notifications(execution_id,kind)VALUES($1,'start')",
        [pick.id],
      )
      return true
    })
  }
  async input(id: string, raw: unknown, proof: unknown, binding?: Binding) {
    const key = scopedPublicKey.safeParse(raw)
    if (!key.success || typeof proof !== 'string' || !this.key)
      throw new HttpError(403, 'turn_proof_required')
    const path = '/node/turns/' + id + '/input',
      digest = sha256(canonicalJson(key.data))
    const response = await this.ctx.database.retryRolledBackTransaction(async (client) => {
      const row = (
        await client.query<
          TurnState & { node_key: string; token: string; owner: string; environment: string }
        >(
          `SELECT u.*,n.public_key AS node_key,c.id AS token,n.owner_id AS owner,n.environment_id AS environment FROM work_tasks t JOIN work_turns u ON u.task_id=t.id JOIN work_assignments a ON a.task_id=t.id
        LEFT JOIN work_review_places review ON review.task_id=u.task_id AND review.team_id=u.team_id
        JOIN node_bindings n ON n.node_id=u.node_id AND n.workspace_id=u.workspace_id AND n.revoked_at IS NULL AND
          ((u.employee_id IS NOT NULL AND n.team_id=u.team_id AND n.environment_id=CASE WHEN u.team_id=a.team_id THEN a.employee_environment ELSE review.environment_id END)
           OR (u.employee_id IS NULL AND n.team_id IS NULL AND n.environment_id=a.assistant_environment))
        JOIN execution_commands c ON c.execution_id=u.execution_id WHERE u.id::text=$1 FOR NO KEY UPDATE OF t FOR UPDATE OF u FOR SHARE OF n`,
          [id],
        )
      ).rows[0]
      if (
        !row ||
        (binding &&
          (row.node_id !== binding.nodeId ||
            row.owner !== binding.userId ||
            row.workspace_id !== binding.workspaceId ||
            row.environment !== binding.environmentId ||
            (row.employee_id ? row.team_id : null) !== binding.teamId)) ||
        !checkRequestProof(row.node_key, row.token, 'POST', path, digest, proof)
      )
        throw new HttpError(403, 'turn_proof_rejected')
      if (
        row.status === 'queued' ||
        (await backgroundPaused(client, row.workspace_id)) ||
        (await client.query('SELECT 1 FROM work_handoff_holds WHERE source_task=$1', [row.task_id]))
          .rowCount
      )
        throw new HttpError(425, 'turn_not_ready')
      if (
        !['ready', 'running'].includes(row.status) ||
        (row.claim_digest && row.claim_digest !== digest)
      )
        throw new HttpError(409, 'turn_claim_unavailable')
      if (
        !row.issued_at &&
        !(await reservationCurrent(client, row.task_id, row.workspace_id, row.admitted_versions))
      ) {
        await releaseUnissued(client, [row.id])
        await signalTurn(client, row.id)
        return null
      }
      const owner = { userId: row.owner, workspace: { id: row.workspace_id } }
      const { task, model, projectMembership } = await turnScope(this.ctx, client, owner, row)
      const supportsMaterialTools =
        row.employee_id !== null && (this.ctx.nodes?.supportsMaterialTools(row.node_id!) ?? false)
      const materialTools = row.issued_at ? row.material_tools : supportsMaterialTools
      const materialEdit = row.issued_at
        ? row.material_edit
        : materialTools &&
          row.purpose === 'submit' &&
          !!(
            await client.query(
              "SELECT 1 FROM material_employee_grants g JOIN material_team_uses u USING(team_id,document_id) WHERE g.employee_id=$1 AND g.team_id=$2 AND g.access='edit' AND u.active LIMIT 1",
              [row.employee_id, row.team_id],
            )
          ).rowCount
      if (materialTools && !supportsMaterialTools)
        throw new HttpError(409, 'turn_capability_changed')
      const supportsEntry =
        row.purpose === 'submit' &&
        !!row.employee_id &&
        (this.ctx.nodes?.supportsRecordEntry(row.node_id!) ?? false)
      const recordGrants = row.issued_at
        ? (row.record_entry_grants ?? [])
        : supportsEntry
          ? (await this.ctx.recordVisibility.entryGrants(client, row.team_id, row.employee_id!))
              .filter((grant) => grant.enabled)
              .map((grant) => grant.id)
          : []
      if (recordGrants.length && !supportsEntry) throw new HttpError(409, 'turn_capability_changed')
      const supportsChanges =
        row.purpose === 'submit' &&
        !!row.employee_id &&
        (this.ctx.nodes?.supportsRecordChanges(row.node_id!) ?? false)
      const changeGrants = row.issued_at
        ? (row.record_change_grants ?? [])
        : supportsChanges
          ? (
              await this.ctx.recordVisibility.localRecordReads(
                client,
                row.team_id,
                row.employee_id!,
              )
            ).map((g) => g.id)
          : []
      if (changeGrants.length && !supportsChanges)
        throw new HttpError(409, 'turn_capability_changed')
      const supportsWait = this.ctx.nodes?.supportsEvidenceWait(row.node_id!) ?? false
      const supportsMaterial = this.ctx.nodes?.supportsMaterialRequests(row.node_id!) ?? false
      const supportsHandoffs = this.ctx.nodes?.supportsEmployeeHandoffs(row.node_id!) ?? false
      if (
        row.issued_at &&
        ((row.delegation_rules && !supportsHandoffs) ||
          (row.wait_gaps && !supportsWait) ||
          (row.material_handoff && !supportsMaterial))
      )
        throw new HttpError(409, 'turn_capability_changed')
      const {
        prompt,
        publicBrief,
        skillResources,
        waitFor,
        handoffFiles,
        materialRequestFor,
        materialEdition,
        offers,
      } = await turnPrompt(this.ctx, client, owner, task, row, {
        wait: row.issued_at ? !!row.wait_gaps : supportsWait,
        material: row.issued_at ? !!row.material_handoff : supportsMaterial,
        delegation: row.issued_at ? !!row.delegation_rules : supportsHandoffs,
        skillDirectories: this.ctx.nodes?.supportsTaskSkillDirectories(row.node_id!) ?? false,
        skills:
          (!row.issued_at || row.skill_resources !== null) &&
          (this.ctx.nodes?.supportsTaskSkills(row.node_id!) ?? false),
      })
      if (handoffFiles.length && !this.ctx.nodes?.supportsHandoffFiles(row.node_id!))
        throw new HttpError(409, 'handoff_files_node_required')
      const estimate = estimatedInputTokens(prompt)
      if (!row.issued_at && estimate !== row.input_estimate) {
        await client.query('UPDATE work_turns SET input_estimate=$2 WHERE id=$1', [
          row.id,
          estimate,
        ])
        await releaseUnissued(client, [row.id])
        await signalTurn(client, row.id)
        return null
      }
      const inputDigest = sha256(
        canonicalJson({
          prompt,
          modelId: row.model_id,
          accountId: row.account_id,
          ...(handoffFiles.length ? { handoffFiles } : {}),
        }),
      )
      if (row.input_digest && row.input_digest !== inputDigest)
        throw new HttpError(409, 'turn_input_changed')
      const common = {
        executionId: row.id,
        nodeId: row.node_id!,
        taskId: row.task_id,
        prompt,
        ...(row.reservation
          ? {
              limits: {
                durationMs: row.reservation.durationMs,
                ...(row.reservation.limitOutput
                  ? { outputTokens: row.reservation.outputTokens }
                  : {}),
              },
            }
          : {}),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      }
      const deliveredFiles =
        binding && handoffFiles.length
          ? await this.ctx.files.attachHandoffInputs(client, binding, row.id, handoffFiles)
          : handoffFiles
      const seal = async (runtime?: RuntimeModel) => {
        if (row.employee_id === null && task.brief)
          return sealScopedInput(key.data, assistantReportInput, {
            ...common,
            environmentId: row.environment,
            briefId: task.brief.id,
            purpose: 'submit',
            ...(runtime ? { model: runtime } : {}),
          })
        if (!row.employee_id || !runtime) throw new HttpError(409, 'work_role_changed')
        return sealScopedInput(key.data, teamWorkInput, {
          ...common,
          teamId: row.team_id,
          employeeId: row.employee_id,
          purpose: row.purpose,
          model: runtime,
          ...(waitFor ? { evidenceWaitFor: waitFor } : {}),
          ...(offers ? { handoffRequestFor: task.taskId } : {}),
          ...(changeGrants.length ? { recordChanges: true as const } : {}),
          ...(recordGrants.length ? { recordEntry: true as const } : {}),
          ...(materialTools ? { materialTools: { canEdit: materialEdit } } : {}),
          ...(skillResources.length ? { readSkills: true as const } : {}),
          ...(materialRequestFor ? { materialRequestFor } : {}),
          ...(deliveredFiles.length ? { handoffFiles: deliveredFiles } : {}),
        })
      }
      const envelope = model
        ? await withRuntimeModel(
            this.ctx.credentials,
            client,
            owner,
            row.employee_id ? row.team_id : null,
            model,
            this.ctx.nodes?.modelCapabilities(row.node_id!) ?? {
              modelProviders: false,
              modelDetails: false,
            },
            seal,
          )
        : await seal()
      await client.query(
        `UPDATE work_turns SET status='running',issued_at=COALESCE(issued_at,clock_timestamp()),claim_digest=$2,input_digest=$3,
          wait_gaps=$4,material_handoff=$5,material_edition=$6,delegation_rules=$7,material_tools=$8,material_edit=$9,
          skill_resources=$10,record_entry_grants=$11,record_change_grants=$12,
          project_membership_id=CASE WHEN issued_at IS NULL THEN $13 ELSE project_membership_id END,
          public_settings=CASE WHEN issued_at IS NULL THEN $14 ELSE public_settings END WHERE id=$1`,
        [
          id,
          digest,
          inputDigest,
          waitFor,
          materialRequestFor,
          materialRequestFor ? materialEdition : null,
          offers ? JSON.stringify(offers) : null,
          materialTools,
          materialEdit,
          skillResources.length ? skillResources : null,
          recordGrants.length ? recordGrants : null,
          changeGrants.length ? changeGrants : null,
          projectMembership,
          { ...publicBrief, model: model?.model ?? null },
        ],
      )
      if (!row.issued_at && handoffFiles.length)
        await client.query('UPDATE work_turns SET handoff_files=$2 WHERE id=$1', [
          row.id,
          JSON.stringify(handoffFiles),
        ])
      if (row.purpose === 'submit')
        await client.query(
          "UPDATE work_tasks SET state='running' WHERE id=$1 AND state IN ('pending','waiting','blocked')",
          [row.task_id],
        )
      if (!row.issued_at)
        await appendWorkbenchChange(client, row.workspace_id, { kind: 'workChanged' })
      return {
        sealed: envelope,
        proof: requestProof(this.key!, row.token, 'RESPONSE', path, sha256(envelope)),
      }
    })
    if (!response) throw new HttpError(425, 'turn_limit_changed')
    return response
  }
  async finish() {
    return this.ctx.database.transaction(async (client) => {
      const turn = (
        await client.query<TurnState & { answer: unknown; owner: string }>(
          `SELECT u.*,w.owner_id AS owner FROM work_tasks t JOIN work_turns u ON u.task_id=t.id JOIN workspaces w ON w.id=u.workspace_id WHERE u.status='received' AND NOT EXISTS(SELECT 1 FROM work_handoff_holds h WHERE h.source_task=t.id) AND NOT w.background_paused AND t.state<>'paused' ORDER BY u.created_at,u.id LIMIT 1 FOR NO KEY UPDATE OF t,u SKIP LOCKED`,
        )
      ).rows[0]
      if (!turn) return false
      await client.query('SAVEPOINT apply_work_answer')
      try {
        const owner = { userId: turn.owner, workspace: { id: turn.workspace_id } }
        const { task } = await turnScope(this.ctx, client, owner, turn)
        const answer = workAnswer.parse(turn.answer)
        if (turn.employee_id === null && (!task.brief || !isAssistantReport(answer, task.brief.id)))
          throw new HttpError(403, 'work_role_changed')
        if (answer.action === 'request-team-handoff') {
          if (
            !turn.employee_id ||
            turn.purpose !== 'submit' ||
            turn.delegation_rules === null ||
            turn.task_id !== answer.taskId
          )
            throw new HttpError(403, 'handoff_turn_mismatch')
          await this.ctx.handoffDelegation.propose(
            client,
            owner,
            task,
            turn.id,
            turn.delegation_rules,
            answer,
          )
          await client.query(
            "UPDATE work_turns SET status='done',reason='handoff_requested',answer=NULL,decided_at=clock_timestamp() WHERE id=$1",
            [turn.id],
          )
          await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
          await signalTurn(client, turn.id)
          return true
        }
        if (answer.action === 'request-handoff-material') {
          if (
            !turn.employee_id ||
            turn.material_handoff !== answer.handoffId ||
            turn.material_edition === null
          )
            throw new HttpError(403, 'handoff_turn_mismatch')
          const reason = await this.ctx.handoffAccess.missing(
            client,
            owner,
            answer.handoffId,
            task.taskId,
            turn.employee_id,
            turn.id,
            turn.material_edition,
            answer.reason,
          )
          await client.query(
            "UPDATE work_turns SET status='done',reason=$2,answer=NULL,decided_at=clock_timestamp() WHERE id=$1",
            [turn.id, reason],
          )
          await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
          await signalTurn(client, turn.id)
          return true
        }
        if (answer.action === 'wait-for-evidence') {
          const latest = await this.ctx.workDeliveries.latest(client, turn.task_id)
          if (!task.parentTaskId || (latest?.version ?? 0) !== turn.base_version)
            throw new HttpError(409, 'follow_up_gap_changed')
          const follow = await readFollowUp(
            this.ctx.workDeliveries,
            client,
            owner,
            task,
            turn.employee_id,
          )
          // The owner can end individual gaps while this reply is in flight.
          if (follow.gaps.some((g) => g.status === 'open'))
            await client.query("UPDATE work_tasks SET state='waiting' WHERE id=$1", [task.taskId])
          await client.query(
            "UPDATE work_turns SET status='done',reason='waiting_for_evidence',decided_at=clock_timestamp() WHERE id=$1",
            [turn.id],
          )
          await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
          await signalTurn(client, turn.id)
          return true
        }
        const command: DeliveryCommand =
          answer.action === 'submit'
            ? {
                action: 'submit',
                report: answer.report,
                expectedVersion: turn.base_version,
                requestId: turn.id,
              }
            : {
                ...answer,
                reportId: turn.report_id!,
                version: turn.base_version,
                requestId: turn.id,
              }
        await this.ctx.workDeliveries.apply(
          client,
          owner,
          task.teamId,
          turn.task_id,
          turn.employee_id
            ? { kind: 'employee', id: turn.employee_id }
            : { kind: 'assistant', id: null },
          command,
        )
        let actionProblem: string | null = null
        if (answer.action === 'submit' && answer.request && turn.employee_id) {
          await client.query('SAVEPOINT optional_action')
          try {
            await this.ctx.workActions.propose(
              client,
              owner,
              task,
              { ...answer.request, requestId: turn.id },
              { kind: 'employee', id: turn.employee_id },
            )
          } catch (error) {
            if (!(error instanceof HttpError)) throw error
            await client.query('ROLLBACK TO SAVEPOINT optional_action')
            actionProblem = error.message
          }
        }
        await client.query(
          "UPDATE work_turns SET status='done',reason=$2,decided_at=clock_timestamp(),answer=NULL WHERE id=$1",
          [turn.id, actionProblem],
        )
        await signalTurn(client, turn.id)
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        await client.query('ROLLBACK TO SAVEPOINT apply_work_answer')
        await blockTurn(client, turn, error.message)
      }
      return true
    })
  }
}
