import { referenceContextFor } from './reference-context.ts'
import { registerContextInspection } from './context-inspection.ts'
import { registerTurnFileReview } from './turn-file-review.ts'
import { registerShellDetail } from './shell-detail.ts'
import { checkConversationRecord } from '../records/index.ts'
import type { Context } from 'cordis'
import {
  assistantMessageInput,
  recordReferenceParts,
  nativeComposerCommand,
  conversationMentions,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { executionPlaceFor, selection } from '../environments/index.ts'
import { requireConversation } from '../conversations/index.ts'
import { startEmployeeDialogue } from '../employee-dialogues/index.ts'
import { registerContinuation } from './continuation.ts'
import { mountTaskDialogueDrafts, verifyTaskDrafts } from './task-drafts.ts'
import { mountEmployeeForward } from './employee-forward.ts'

export const conversationMessagingPlugin = {
  inject: [
    'identity',
    'http',
    'database',
    'nodes',
    'executions',
    'teamAccess',
    'employeeProfiles',
    'projectMemberInstructions',
    'workDeliveries',
    'files',
  ],
  apply(ctx: Context) {
    registerContinuation(ctx)
    mountEmployeeForward(ctx)
    mountTaskDialogueDrafts(ctx)
    registerContextInspection(ctx)
    registerShellDetail(ctx)
    registerTurnFileReview(ctx)
    ctx.http.route(
      ctx,
      'POST',
      '/conversations/:id/executions/:execution/stop',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        const { nodeId, ...receipt } = await ctx.executions.stopDialogue(
          owner,
          params.id!,
          params.execution!,
        )
        if (receipt.commandId) await ctx.nodes.dispatch(nodeId, receipt.executionId)
        return receipt
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      '/conversations/:id/message-requests/:requestId',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        await requireConversation(ctx.database.pool, owner, params.id!)
        const { rows } = await ctx.database.pool.query(
          `SELECT m.id AS "messageId", e.id AS "executionId", e.conversation_id AS "conversationId",
           e.request_id AS "requestId", m.body AS text,e.task_draft_ids AS "taskDraftIds",
           EXISTS(SELECT 1 FROM execution_commands cmd WHERE cmd.execution_id=e.id AND cmd.payload @> '{"reviewFiles":true}') AS "reviewFiles",
           COALESCE((SELECT jsonb_agg(jsonb_build_object('applicationId', sel.application_id, 'connectionId', sel.connection_id) ORDER BY sel.application_id)
             FROM dialogue_application_connections sel WHERE sel.execution_id=e.id AND sel.explicit), '[]'::jsonb) AS "applicationConnections",
           ARRAY(SELECT u.request_id FROM conversation_attachment_uploads u WHERE u.message_id=m.id ORDER BY u.position) AS "fileRequestIds"
         FROM executions e JOIN conversation_messages m ON m.id=e.input_id
         WHERE e.conversation_id=$1 AND e.request_id::text=$2 AND e.task_id IS NULL AND e.continuation_of IS NULL`,
          [params.id, params.requestId],
        )
        if (!rows.length) throw new HttpError(404, 'message_receipt_not_found')
        const { taskDraftIds, reviewFiles, applicationConnections, ...receipt } = rows[0]
        return {
          ...receipt,
          ...(taskDraftIds.length && { taskDraftIds }),
          ...(reviewFiles && { reviewFiles }),
          ...(applicationConnections.length && { applicationConnections }),
        }
      },
    )
    ctx.http.route(ctx, 'POST', '/conversations/:id/messages', async ({ request, params, url }) => {
      const scope = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const parsed = assistantMessageInput.safeParse(await jsonBody(request))
      if (!parsed.success) throw new HttpError(400, 'invalid_assistant_message')
      const employee = await ctx.database.pool.query(
        'SELECT 1 FROM employee_dialogues d JOIN conversations v ON v.id=d.conversation_id WHERE v.id::text=$1 AND v.workspace_id=$2 AND v.owner_id=$3',
        [params.id!, scope.workspace.id, scope.userId],
      )
      const references = recordReferenceParts(parsed.data.text).flatMap((part) =>
        part.reference ? [part.reference] : [],
      )
      if (references.length > 32) throw new HttpError(422, 'too_many_record_references')
      const mentions = conversationMentions(parsed.data.text)
      if (employee.rowCount) {
        if (mentions.length) throw new HttpError(422, 'private_reference_required')
        if (parsed.data.reviewFiles) throw new HttpError(409, 'turn_review_context_unavailable')
        if (parsed.data.expectedAssistantMode) throw new HttpError(422, 'employee_mode_fixed')
        if (references.length) throw new HttpError(409, 'record_conversation_team_changed')
        const run = await startEmployeeDialogue(ctx, scope, params.id!, parsed.data, (c) =>
          verifyTaskDrafts(ctx, c, scope, params.id!, parsed.data.taskDraftIds),
        )
        return { ...run, requestId: parsed.data.requestId }
      }
      if (parsed.data.applicationConnections)
        throw new HttpError(409, 'employee_application_connection_required')
      const nodes = ctx.nodes
      const {
        requestId,
        text,
        environmentId,
        contextRevision,
        attachments,
        taskDraftIds,
        reviewFiles,
      } = parsed.data
      const run = await ctx.executions.start(
        scope,
        params.id!,
        requestId,
        text,
        environmentId ?? null,
        contextRevision ?? null,
        async (client, modelId, mode) => {
          const context = await selection(client, scope, params.id!)
          await verifyTaskDrafts(ctx, client, scope, params.id!, taskDraftIds)
          for (const ref of references)
            await checkConversationRecord(client, scope, context.teamId, ref)
          if (context.fixed) throw new HttpError(409, 'employee_environment_fixed')
          if (contextRevision !== undefined && contextRevision !== context.revision)
            throw new HttpError(409, 'context_revision_changed')
          const target = await nodes.registry.assistantTarget(
            client,
            scope,
            environmentId ?? context.environmentId,
          )
          if (!nodes.online(target.nodeId)) throw new HttpError(503, 'node_offline')
          if (reviewFiles && !nodes.supportsTurnReview(target.nodeId))
            throw new HttpError(409, 'node_turn_review_capability_required')
          if (mode === 'creator' && !nodes.supportsAssistantCreator(target.nodeId))
            throw new HttpError(409, 'node_creator_capability_required')
          if (attachments?.length && !nodes.supportsConversationAttachments(target.nodeId))
            throw new HttpError(409, 'node_attachment_capability_required')
          if (modelId && !nodes.supportsPersonalModel(target.nodeId))
            throw new HttpError(409, 'node_model_capability_required')
          const native = nativeComposerCommand(text)
          if (native && (!nodes.supportsComposerCommands(target.nodeId) || target.teamId))
            throw new HttpError(409, 'node_composer_commands_required')
          if (native === 'compact' && (attachments?.length || mentions.length))
            throw new HttpError(422, 'composer_command_attachments')
          const referenceContext = mentions.length
            ? await referenceContextFor(
                client,
                scope,
                params.id!,
                mentions.map((item) => item.id),
              )
            : undefined
          return {
            ...(native && { composerCommand: true as const }),
            ...(referenceContext && { referenceContext }),
            target,
            reportWorkingFiles: nodes.supportsReplyWorkingFiles(target.nodeId),
            place: await executionPlaceFor(
              client,
              scope,
              params.id!,
              target,
              context.teamId,
              nodes.supportsWorkspace(target.nodeId),
            ),
          }
        },
        (id) => nodes.modelCapabilities(id),
        undefined,
        attachments,
        parsed.data.expectedAssistantMode,
        { taskDraftIds, reviewFiles },
      )
      await nodes.dispatch(run.nodeId, run.executionId)
      return { ...run, requestId }
    })
  },
}
