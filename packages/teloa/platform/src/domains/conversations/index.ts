import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

export async function requireConversation(
  client: Pick<PoolClient, 'query'>,
  scope: { userId: string; workspace: { id: string } },
  id: string,
) {
  const row = await client.query(
    'SELECT id FROM main_conversations WHERE id::text=$1 AND owner_id=$2 AND workspace_id=$3',
    [id, scope.userId, scope.workspace.id],
  )
  if (!row.rowCount) throw new HttpError(404, 'conversation_not_found')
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
  },
) {
  await client.query(
    'INSERT INTO conversation_messages(id,conversation_id,role,body,execution_id) VALUES($1,$2,$3,$4,$5)',
    [msg.id, msg.conversationId, msg.role, msg.text, msg.executionId],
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
    ctx.http.route(ctx, 'POST', '/conversations/assistant', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const result = await ctx.database.pool.query<{ id: string }>(
        `INSERT INTO conversations(id,owner_id,workspace_id,is_primary_assistant) VALUES($1,$2,$3,true)
         ON CONFLICT(owner_id,workspace_id) WHERE is_primary_assistant DO UPDATE SET is_primary_assistant=true
         RETURNING id`,
        [randomUUID(), scope.userId, scope.workspace.id],
      )
      return result.rows[0]
    })
    ctx.http.route(ctx, 'POST', '/conversations', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const id = randomUUID()
      await ctx.database.pool.query(
        'INSERT INTO conversations(id,owner_id,workspace_id) VALUES ($1,$2,$3)',
        [id, scope.userId, scope.workspace.id],
      )
      return { id }
    })
    ctx.http.route(ctx, 'GET', '/conversations', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const result = await ctx.database.pool.query(
        `SELECT c.id,c.created_at AS "createdAt",c.is_primary_assistant AS "isPrimary",
          COALESCE((SELECT a.content#>>'{}' FROM conversation_assistance a WHERE a.conversation_id=c.id AND a.purpose='title'),
             (SELECT left(m.body,80) FROM conversation_messages m WHERE m.conversation_id=c.id AND m.role='user' ORDER BY m.sequence LIMIT 1)) AS title
          FROM main_conversations c WHERE c.owner_id=$1 AND c.workspace_id=$2 ORDER BY c.created_at DESC,c.id`,
        [scope.userId, scope.workspace.id],
      )
      return { conversations: result.rows }
    })
    ctx.http.route(ctx, 'GET', '/conversations/:id/messages', async ({ request, params, url }) => {
      const scope = await ctx.identity.require(request)
      const after = url.searchParams.get('after') ?? '0'
      if (!/^\d{1,19}$/.test(after) || BigInt(after) > 9223372036854775807n)
        throw new HttpError(400, 'invalid_cursor')
      await requireConversation(ctx.database.pool, scope, params.id!)
      const { rows } = await ctx.database.pool.query(
        `SELECT id,role,body,execution_id AS "executionId",sequence::text AS cursor,created_at AS "createdAt"
         FROM conversation_messages WHERE conversation_id=$1 AND sequence>$2 ORDER BY sequence LIMIT 101`,
        [params.id, after],
      )
      const messages = rows.slice(0, 100)
      const latest = await ctx.database.pool.query(
        `SELECT e.id,e.state,e.review_reason AS reason FROM executions e JOIN conversation_messages input ON input.id=e.input_id
          WHERE e.conversation_id=$1 ORDER BY input.sequence DESC LIMIT 1`,
        [params.id],
      )
      const suggestion = (
        await ctx.database.pool.query<{ content: string[]; anchor: string }>(
          `SELECT a.content,a.anchor FROM conversation_assistance a JOIN main_conversations v ON v.id=a.conversation_id JOIN workspace_model_settings s ON s.workspace_id=v.workspace_id
         WHERE a.conversation_id=$1 AND a.purpose='suggestions' AND (s.preferences->>'suggestions')::boolean
         AND a.anchor=(SELECT id FROM conversation_messages WHERE conversation_id=$1 ORDER BY sequence DESC LIMIT 1)`,
          [params.id],
        )
      ).rows[0]
      return {
        ...(suggestion
          ? { suggestions: suggestion.content, suggestionAnchor: suggestion.anchor }
          : {}),
        conversationId: params.id,
        messages,
        cursor: messages.at(-1)?.cursor ?? after,
        hasMore: rows.length > 100,
        latestExecution: latest.rows[0] ?? null,
      }
    })
  },
}
