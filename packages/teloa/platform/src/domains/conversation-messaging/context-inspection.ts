import type { Context } from 'cordis'
import { z } from 'zod'
import { inspectionSchemas } from '@teloa/protocol'
import {
  contextPluginRead,
  contextView,
  type ContextPluginRead,
  type ContextView,
} from '@teloa/protocol/node'
import { HttpError, jsonBody, type RequestContext } from '../http/index.ts'

type Reader = Awaited<ReturnType<Context['identity']['requireOwnerView']>>

export function registerContextInspection(ctx: Context) {
  async function read(
    { request, url }: RequestContext,
    owner: Reader,
    conversationId: string,
    view: ContextView,
    query?: ContextPluginRead,
  ) {
    const source = async () => {
      const { rows } = await ctx.database.pool.query<{
        node: string | null
        executionId: string | null
        sessionId: string | null
        directory: string | null
      }>(
        `SELECT latest.* FROM directory_conversations c LEFT JOIN LATERAL (
           SELECT n.node_id AS node, e.id AS "executionId", e.engine_session_id AS "sessionId", e.place->>'directory' AS directory
           FROM conversation_messages m JOIN executions e ON e.id=m.execution_id AND e.conversation_id=c.id AND e.task_id IS NULL
           LEFT JOIN node_bindings n ON n.node_id=e.node_id AND n.workspace_id=c.workspace_id AND n.owner_id=c.owner_id AND n.team_id IS NULL AND n.revoked_at IS NULL
           WHERE m.conversation_id=c.id AND m.role='user' ORDER BY (e.engine_session_id IS NOT NULL) DESC,m.created_at DESC,m.id DESC LIMIT 1
         ) latest ON true WHERE c.id::text=$1 AND c.owner_id=$2 AND c.workspace_id=$3 AND NOT c.is_side
         AND NOT EXISTS(SELECT 1 FROM employee_dialogues d WHERE d.conversation_id=c.id)`,
        [conversationId, owner.userId, owner.workspace.id],
      )
      if (!rows[0]) throw new HttpError(404, 'private_conversation_not_found')
      return rows[0]
    }
    const original = await source()
    const { node, executionId, sessionId, directory } = original
    if (!executionId || !sessionId) return null
    if (!node) throw new HttpError(409, 'context_unavailable')
    const result = await ctx.nodes.readComposerContext(node, {
      conversationId,
      executionId,
      sessionId,
      directory,
      view,
      ...(query && { query }),
    })
    const reader = await ctx.identity.requireOwnerView(request, url)
    if (
      reader.sessionId !== owner.sessionId ||
      reader.userId !== owner.userId ||
      reader.workspace.id !== owner.workspace.id
    )
      throw new HttpError(403, 'owner_required')
    const current = await source()
    if (
      current.node !== node ||
      current.executionId !== executionId ||
      current.sessionId !== sessionId ||
      current.directory !== directory
    )
      throw new HttpError(409, 'context_unavailable')
    const parsed = inspectionSchemas[view].safeParse(result)
    if (!parsed.success) throw new HttpError(409, 'context_unavailable')
    return parsed.data
  }
  ctx.http.route(ctx, 'GET', '/conversations/:id/context-inspection', async (http) => {
    const owner = await ctx.identity.requireOwnerView(http.request, http.url)
    const view = contextView.safeParse(http.url.searchParams.get('view') ?? 'summary')
    if (!view.success || view.data === 'plugin') throw new HttpError(400, 'invalid_context_view')
    return { data: await read(http, owner, http.params.id!, view.data) }
  })
  for (const kind of ['delta', 'commands'] as const) {
    ctx.http.route(ctx, 'POST', '/api/dsh-context/' + kind, async (http) => {
      const owner = await ctx.identity.requireOwnerView(http.request, http.url)
      const { sessionId, ...options } = await jsonBody(http.request, 4096)
      const query = contextPluginRead.safeParse({ ...options, kind })
      if (!z.uuid().safeParse(sessionId).success || typeof sessionId !== 'string' || !query.success)
        throw new HttpError(400, 'invalid_context_query')
      const data = await read(http, owner, sessionId, 'plugin', query.data)
      return { ok: true, value: data && 'value' in data ? data.value : null }
    })
  }
}
