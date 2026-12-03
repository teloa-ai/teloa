import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  conversationFailureReasons,
  newConversationInput,
  turnReviewRetentionMs,
  type AssistantMode,
  type ConversationComposerState,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { registerConversationManagement } from './management.ts'
import { registerConversationCopies } from './copies.ts'
import { registerDialogueFolders } from './folders.ts'
import { registerConversationDirectory } from './directory.ts'
import { registerAssistantModes } from './assistant-modes.ts'
import { registerTurnOutcomes } from './turn-outcomes.ts'
import { registerConversationResourceRecovery } from './resource-recovery.ts'
import { registerConversationToolActivity } from './tool-activity.ts'
import { appendWorkbenchChange } from '../events/index.ts'

export { messageRange, messageSequence } from './message-range.ts'
export { requireWritableConversation } from './management.ts'
export { readAssistantMode } from './assistant-modes.ts'
export { readPrivateProposalMessage } from './private-proposals.ts'

export async function requireConversation(
  client: Pick<PoolClient, 'query'>,
  scope: { userId: string; workspace: { id: string } },
  id: string,
) {
  const row = await client.query<{ archived: boolean }>(
    `SELECT c.archived_at IS NOT NULL AS archived FROM conversations c JOIN directory_conversations d ON d.id=c.id
     WHERE d.id::text=$1 AND d.owner_id=$2 AND d.workspace_id=$3`,
    [id, scope.userId, scope.workspace.id],
  )
  if (!row.rowCount) throw new HttpError(404, 'conversation_not_found')
  return row.rows[0]!
}

async function readExecutionState(client: Pick<PoolClient, 'query'>, id: string) {
  const [latest, stoppable] = await Promise.all([
    client.query<NonNullable<ConversationComposerState['latestExecution']>>(
      `SELECT e.id,e.state,CASE WHEN e.state<>'failed' OR e.review_reason=ANY($2::text[]) THEN e.review_reason END AS reason
          FROM executions e JOIN conversation_messages input ON input.id=e.input_id
          WHERE e.conversation_id=$1 ORDER BY input.sequence DESC,e.continuation_of IS NOT NULL DESC LIMIT 1`,
      [id, conversationFailureReasons],
    ),
    client.query<NonNullable<ConversationComposerState['stopTarget']>>(
      `SELECT e.id AS "executionId",e.stop_command_id IS NOT NULL AS requested
         FROM executions e JOIN conversation_messages m ON m.id=e.input_id WHERE e.conversation_id=$1
         AND e.task_id IS NULL AND (e.state IN ('queued','accepted','running') OR (e.state='needs-review' AND e.stop_command_id IS NOT NULL))
         ORDER BY CASE e.state WHEN 'running' THEN 0 WHEN 'accepted' THEN 1 WHEN 'queued' THEN 2 ELSE 3 END,m.sequence LIMIT 1`,
      [id],
    ),
  ])
  return {
    latestExecution: latest.rows[0] ?? null,
    ...(stoppable.rows[0] && { stopTarget: stoppable.rows[0] }),
  }
}

export async function saveExecutionMessage(
  client: PoolClient,
  msg: {
    id: string
    workspaceId: string
    conversationId: string
    executionId: string | null
    role: 'user' | 'assistant'
    text: string
    workingFiles?: string[]
  },
) {
  await client.query(
    'INSERT INTO conversation_messages(id,conversation_id,role,body,execution_id,working_files) VALUES($1,$2,$3,$4,$5,$6)',
    [msg.id, msg.conversationId, msg.role, msg.text, msg.executionId, msg.workingFiles ?? null],
  )
  await appendWorkbenchChange(client, msg.workspaceId, {
    kind: 'messageChanged',
    conversationId: msg.conversationId,
    messageId: msg.id,
    executionId: msg.executionId,
  })
}

export const conversationsPlugin = {
  inject: ['http', 'identity', 'database'],
  apply(ctx: Context) {
    registerConversationDirectory(ctx)
    registerConversationManagement(ctx)
    registerConversationCopies(ctx)
    registerDialogueFolders(ctx)
    registerAssistantModes(ctx)
    registerTurnOutcomes(ctx)
    registerConversationResourceRecovery(ctx)
    registerConversationToolActivity(ctx)
    ctx.http.route(
      ctx,
      'GET',
      '/conversations/:id/executions/:execution/team',
      async ({ request, params, url }) => {
        const scope = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        await requireConversation(ctx.database.pool, scope, params.id!)
        const row = (
          await ctx.database.pool.query(
            `SELECT e.id AS "executionId", e.team_snapshot AS view FROM executions e
         JOIN conversation_messages m ON m.id=e.input_id AND m.conversation_id=e.conversation_id
         WHERE e.id::text=$1 AND e.conversation_id=$2 AND e.task_id IS NULL`,
            [params.execution, params.id],
          )
        ).rows[0]
        if (!row) throw new HttpError(404, 'execution_not_found')
        return row
      },
    )
    ctx.http.route(ctx, 'GET', '/conversations/assistant', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const result = await ctx.database.pool.query<{ id: string }>(
        'SELECT id FROM main_conversations WHERE is_primary_assistant AND owner_id=$1 AND workspace_id=$2',
        [scope.userId, scope.workspace.id],
      )
      return { id: result.rows[0]?.id ?? null }
    })
    ctx.http.route(ctx, 'POST', '/conversations/assistant', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const result = await ctx.database.pool.query<{ id: string }>(
        `INSERT INTO conversations(id,owner_id,workspace_id,is_primary_assistant,assistant_mode,initial_assistant_mode)
         SELECT $1,owner_id,id,true,private_assistant_default_mode,private_assistant_default_mode FROM workspaces WHERE id=$3 AND owner_id=$2
         ON CONFLICT(owner_id,workspace_id) WHERE is_primary_assistant DO UPDATE SET is_primary_assistant=true
         RETURNING id`,
        [randomUUID(), scope.userId, scope.workspace.id],
      )
      return result.rows[0]
    })
    ctx.http.route(ctx, 'POST', '/conversations', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const hasBody =
        Boolean(request.headers['transfer-encoding']) ||
        Number(request.headers['content-length']) > 0
      const input = newConversationInput.safeParse(hasBody ? await jsonBody(request) : {})
      if (!input.success) throw new HttpError(422, 'invalid_new_conversation')
      const proposed = randomUUID()
      return ctx.database.transaction(async (client) => {
        const {
          rows: [conversation],
        } = await client.query<{ id: string; initialMode: AssistantMode }>(
          `INSERT INTO conversations(id,owner_id,workspace_id,creation_request,assistant_mode,initial_assistant_mode)
           SELECT $1,owner_id,id,$4,coalesce($5,private_assistant_default_mode),coalesce($5,private_assistant_default_mode) FROM workspaces WHERE id=$3 AND owner_id=$2
           ON CONFLICT(owner_id,workspace_id,creation_request) WHERE creation_request IS NOT NULL DO UPDATE SET creation_request=excluded.creation_request
           RETURNING id,initial_assistant_mode AS "initialMode"`,
          [
            proposed,
            scope.userId,
            scope.workspace.id,
            input.data.requestId ?? null,
            input.data.assistantMode ?? null,
          ],
        )
        if (
          input.data.assistantMode !== undefined &&
          conversation!.initialMode !== input.data.assistantMode
        )
          throw new HttpError(409, 'request_conflict')
        if (conversation!.id === proposed)
          await appendWorkbenchChange(client, scope.workspace.id, {
            kind: 'conversationDirectoryChanged',
          })
        return { id: conversation!.id }
      })
    })
    ctx.http.route(ctx, 'GET', '/conversations', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const result = await ctx.database.pool.query(
        `SELECT id,created_at AS "createdAt",is_primary_assistant AS "isPrimary",title
          FROM conversation_directory_titles WHERE owner_id=$1 AND workspace_id=$2 AND archived_at IS NULL ORDER BY created_at DESC,id`,
        [scope.userId, scope.workspace.id],
      )
      return { conversations: result.rows }
    })
    ctx.http.route(
      ctx,
      'GET',
      '/conversations/:id/composer-state',
      async ({ request, params, url }) => {
        const scope = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
        const id = params.id!
        const current = await requireConversation(ctx.database.pool, scope, id)
        const state = await readExecutionState(ctx.database.pool, id)
        const { rows } = await ctx.database.pool.query<
          Pick<ConversationComposerState, 'hasMessages' | 'failedInput'>
        >(
          `SELECT EXISTS(SELECT 1 FROM conversation_messages WHERE conversation_id=$1) AS "hasMessages",
          CASE WHEN $2::boolean THEN (
            SELECT json_build_object('id',id,'executionId',execution_id) FROM conversation_messages
            WHERE conversation_id=$1 AND role='user' ORDER BY sequence DESC LIMIT 1
          ) END AS "failedInput"`,
          [id, state.latestExecution?.state === 'failed'],
        )
        return {
          ...(current.archived && { archived: true as const }),
          ...state,
          ...rows[0]!,
        } satisfies ConversationComposerState
      },
    )
    ctx.http.route(ctx, 'GET', '/conversations/:id/messages', async ({ request, params, url }) => {
      const scope = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const before = url.searchParams.get('before')
      const cursor = before ?? url.searchParams.get('after') ?? '0'
      const tail = before === 'latest'
      if (
        (before !== null && url.searchParams.has('after')) ||
        (!tail && (!/^\d{1,19}$/.test(cursor) || BigInt(cursor) > 9223372036854775807n))
      )
        throw new HttpError(400, 'invalid_cursor')
      const current = await requireConversation(ctx.database.pool, scope, params.id!)
      const direction =
        before === null
          ? 'sequence>$2 ORDER BY sequence ASC'
          : '($2::bigint IS NULL OR sequence<$2) ORDER BY sequence DESC'
      const { rows } = await ctx.database.pool.query(
        `SELECT id,role,body,execution_id AS "executionId",sequence::text AS cursor,created_at AS "createdAt",
         (SELECT jsonb_agg(jsonb_build_object('id',u.file_id,'name',u.name,'mediaType',u.media_type,'bytes',u.bytes,'digest',u.digest) ORDER BY u.position)
          FROM conversation_attachment_uploads u WHERE u.message_id=COALESCE(m.copied_from,m.id)
            AND (u.conversation_id=m.conversation_id OR (m.copied_from IS NOT NULL AND EXISTS(
              SELECT 1 FROM execution_files f JOIN executions e ON e.id=f.execution_id
              JOIN main_conversations original ON original.id=e.conversation_id AND original.id=u.conversation_id
              WHERE f.id=u.file_id AND original.workspace_id=$3 AND original.owner_id=$4
                AND f.complete AND f.linked_at IS NOT NULL AND f.purpose->>'kind'='attachment'
            )))) AS attachments
         ,CASE WHEN m.working_files IS NOT NULL THEN (
            SELECT jsonb_build_object('environmentId',n.environment_id,'directory',e.place->>'directory','paths',m.working_files)
            FROM executions e JOIN node_bindings n ON n.node_id=e.node_id
            WHERE e.id=m.execution_id AND e.reply_id=m.id AND e.conversation_id=m.conversation_id
          ) END AS "workingFiles"
         ,(SELECT jsonb_strip_nulls(jsonb_build_object(
             'input',sum((a.usage->>'input')::bigint),'output',sum((a.usage->>'output')::bigint),
             'cacheRead',sum((a.usage->>'cacheRead')::bigint),'cacheWrite',sum((a.usage->>'cacheWrite')::bigint),
             'models',array_agg(DISTINCT coalesce(a.actual_model,a.requested_model) ORDER BY coalesce(a.actual_model,a.requested_model))))
           FROM executions e JOIN agent_model_attempts a ON a.execution_id=e.id
           WHERE e.id=m.execution_id AND e.reply_id=m.id AND e.conversation_id=m.conversation_id
           HAVING count(*)>0 AND bool_and(a.finished_at IS NOT NULL AND a.usage IS NOT NULL)) AS "turnUsage"
         ,EXISTS(SELECT 1 FROM executions e WHERE e.id=m.execution_id AND e.reply_id=m.id
           AND (jsonb_array_length(e.team_snapshot->'members')>1 OR jsonb_array_length(e.team_snapshot->'tasks')>0)) AS "hasExecutionTeam"
         ,(m.created_at > now() - $5::double precision * interval '1 millisecond' AND EXISTS(
           SELECT 1 FROM executions e JOIN execution_commands cmd ON cmd.execution_id=e.id
           WHERE e.id=m.execution_id AND e.reply_id=m.id AND e.conversation_id=m.conversation_id
             AND cmd.payload @> '{"reviewFiles":true}')) AS "hasTurnReview"
         FROM conversation_messages m WHERE conversation_id=$1 AND ` +
          direction +
          ' LIMIT 101',
        [params.id, tail ? null : cursor, scope.workspace.id, scope.userId, turnReviewRetentionMs],
      )
      const messages = rows
        .slice(0, 100)
        .map(
          ({ attachments, workingFiles, turnUsage, hasExecutionTeam, hasTurnReview, ...row }) => ({
            ...row,
            ...(attachments && { attachments }),
            ...(workingFiles && { workingFiles }),
            ...(turnUsage && { turnUsage }),
            ...(hasExecutionTeam && { hasExecutionTeam: true }),
            ...(hasTurnReview && { hasTurnReview: true }),
          }),
        )
      if (before !== null) messages.reverse()
      const executionState = await readExecutionState(ctx.database.pool, params.id!)
      const suggestion = (
        await ctx.database.pool.query<{ content: string[]; anchor: string }>(
          `SELECT a.content,a.anchor FROM conversation_assistance a JOIN main_conversations v ON v.id=a.conversation_id JOIN workspace_model_settings s ON s.workspace_id=v.workspace_id
         WHERE a.conversation_id=$1 AND a.purpose='suggestions' AND (s.preferences->>'suggestions')::boolean
         AND a.anchor=(SELECT id FROM conversation_messages WHERE conversation_id=$1 ORDER BY sequence DESC LIMIT 1)`,
          [params.id],
        )
      ).rows[0]
      return {
        ...(current.archived ? { archived: true } : {}),
        ...executionState,
        ...(suggestion
          ? { suggestions: suggestion.content, suggestionAnchor: suggestion.anchor }
          : {}),
        conversationId: params.id,
        messages,
        cursor: messages.at(-1)?.cursor ?? (tail ? '0' : cursor),
        hasMore: rows.length > 100,
      }
    })
  },
}
