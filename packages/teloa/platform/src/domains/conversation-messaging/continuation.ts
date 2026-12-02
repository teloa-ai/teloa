import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  conversationContinuationInput,
  type ConversationContinuationReceipt,
  type ConversationContinuationStatus,
} from '@teloa/protocol'
import { requireConversation } from '../conversations/index.ts'
import { ConversationPlaces, executionPlaceFor } from '../environments/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

export function registerContinuation(ctx: Context) {
  const places = new ConversationPlaces(ctx)
  const source = async (c: PoolClient, owner: TeamScope, conversation: string) => {
    const { archived } = await requireConversation(c, owner, conversation)
    if (archived) return null
    const place = await places.read(c, owner, conversation)
    if (place.fixed || place.assistantMode?.mode !== 'standard' || !place.directory) return null
    const target = place.environments.find(
      (e) => e.id === place.environmentId && e.available && e.online,
    )
    if (!target) return null
    const latest = (
      await c.query<{
        id: string
        state: string
        node_id: string
        directory: string | null
        team_id: string | null
        stopped: boolean
        message: string
        body: string
        busy: boolean
      }>(
        `SELECT e.id,e.state,e.node_id,e.place->>'directory' AS directory,e.place#>>'{team,id}' AS team_id,
           e.stop_command_id IS NOT NULL AS stopped,m.id AS message,m.body,
           EXISTS(SELECT 1 FROM executions active WHERE active.conversation_id=$1
             AND (active.state IN ('queued','accepted','running','waiting','needs-review') OR active.continuation_of=e.id)) AS busy
         FROM conversation_messages m LEFT JOIN executions e ON e.id=m.execution_id
         AND e.input_id=m.id AND e.conversation_id=m.conversation_id AND e.task_id IS NULL
         WHERE m.conversation_id=$1 AND m.role='user' ORDER BY m.sequence DESC LIMIT 1`,
        [conversation],
      )
    ).rows[0]
    if (
      !latest ||
      latest.stopped ||
      latest.busy ||
      latest.state !== 'failed' ||
      latest.node_id !== target.nodeId ||
      latest.directory !== place.directory ||
      latest.team_id !== place.teamId
    )
      return null
    return {
      node: target.nodeId,
      environment: target.id,
      team: place.teamId,
      directory: place.directory,
      execution: latest.id,
      message: latest.message,
      body: latest.body,
      revision: place.revision,
    }
  }

  function inspect(owner: TeamScope, conversation: string) {
    return ctx.database.transaction((client) => source(client, owner, conversation))
  }

  async function receipt(owner: TeamScope, conversation: string, request: string) {
    await requireConversation(ctx.database.pool, owner, conversation)
    return (
      await ctx.database.pool.query<{
        receipt: ConversationContinuationReceipt
        prefixSha256: string
      }>(
        `SELECT jsonb_build_object('sessionId',e.conversation_id,'requestId',e.request_id,
           'sourceExecutionId',e.continuation_of,'messageId',e.input_id,'executionId',e.id,
           'replyMessageId',e.reply_id,'accepted',true) AS receipt,
           q.payload#>>'{continueFrom,prefixSha256}' AS "prefixSha256"
         FROM executions e JOIN execution_commands q ON e.id=q.execution_id
         WHERE e.conversation_id=$1 AND e.request_id::text=$2 AND e.continuation_of IS NOT NULL
           AND q.payload ? 'continueFrom'`,
        [conversation, request],
      )
    ).rows[0]
  }

  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/continuation',
    async ({ request, params, url }): Promise<ConversationContinuationStatus> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const conversation = params.id!
      const hidden = { sessionId: conversation, available: false } as const
      const original = await inspect(owner, conversation)
      if (!original) return hidden
      const prefixSha256 = await ctx.nodes.inspectContinuation(
        original.node,
        conversation,
        original.execution,
      )
      if (!prefixSha256) return hidden
      const current = await inspect(owner, conversation)
      return current?.node === original.node &&
        current.execution === original.execution &&
        current.revision === original.revision
        ? {
            sessionId: conversation,
            available: true,
            prefixSha256,
            executionId: original.execution,
            messageId: original.message,
          }
        : hidden
    },
  )
  ctx.http.route(ctx, 'GET', '/conversations/:id/continuation/:requestId', async (req) => {
    const owner = await ctx.identity.require(req.request)
    if (req.url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const saved = await receipt(owner, req.params.id!, req.params.requestId!)
    if (!saved) throw new HttpError(404, 'continuation_receipt_not_found')
    return saved.receipt
  })
  ctx.http.route(
    ctx,
    'POST',
    '/conversations/:id/continuation',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = conversationContinuationInput.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(400, 'invalid_continuation')
      const { requestId, executionId, prefixSha256 } = input.data
      const conversation = params.id!
      const replay = async () => {
        const saved = await receipt(owner, conversation, requestId)
        if (!saved) return
        if (saved.receipt.sourceExecutionId !== executionId || saved.prefixSha256 !== prefixSha256)
          throw new HttpError(409, 'request_conflict')
        return saved.receipt
      }
      const saved = await replay()
      if (saved) return saved

      const original = await inspect(owner, conversation)
      if (
        !original ||
        original.execution !== executionId ||
        prefixSha256 !==
          (await ctx.nodes.inspectContinuation(original.node, conversation, executionId))
      ) {
        const recent = await replay()
        if (recent) return recent
        throw new HttpError(409, 'continuation_source_changed')
      }

      const nodes = ctx.nodes
      const run = await ctx.executions.start(
        owner,
        conversation,
        requestId,
        original.body,
        original.environment,
        original.revision,
        async (client, model, mode) => {
          const current = await source(client, owner, conversation)
          if (
            mode !== 'standard' ||
            current?.execution !== original.execution ||
            current.node !== original.node ||
            current.revision !== original.revision ||
            current.directory !== original.directory
          )
            throw new HttpError(409, 'continuation_source_changed')
          const target = await nodes.registry.assistantTarget(client, owner, current.environment)
          if (model && !nodes.supportsPersonalModel(target.nodeId))
            throw new HttpError(409, 'node_model_capability_required')
          return {
            target,
            place: await executionPlaceFor(
              client,
              owner,
              conversation,
              target,
              current.team,
              nodes.supportsWorkspace(target.nodeId),
            ),
            reportWorkingFiles: nodes.supportsReplyWorkingFiles(target.nodeId),
          }
        },
        (node) => nodes.supportsModelAttempts(node),
        undefined,
        [],
        'standard',
        { continuation: { executionId, prefixSha256, inputMessageId: original.message } },
      )
      // Read the persisted proof before dispatch, including concurrent retries of the same request.
      const result = await replay()
      if (!result) throw new HttpError(409, 'continuation_source_changed')
      await nodes.dispatch(run.nodeId, run.executionId)
      return result
    },
  )
}
