import type { Context } from 'cordis'
import { inspectionSchemas } from '@teloa/protocol'
import { contextView } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

export function registerContextInspection(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/context-inspection',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      const conversationId = params.id!
      const parsedView = contextView.safeParse(url.searchParams.get('view') ?? 'summary')
      if (!parsedView.success) throw new HttpError(400, 'invalid_context_view')
      const view = parsedView.data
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
      if (!executionId || !sessionId) return { data: null }
      if (!node) throw new HttpError(409, 'context_unavailable')
      const result = await ctx.nodes.readComposerContext(node, {
        conversationId,
        executionId,
        sessionId,
        directory,
        view,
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
      return { data: parsed.data }
    },
  )
}
