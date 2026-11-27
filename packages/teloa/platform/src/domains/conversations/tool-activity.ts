import type { Context } from 'cordis'
import type { ConversationToolCall, ConversationToolPage, ToolActivity } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { messageRange, messageSequence } from './message-range.ts'
import { requireConversation } from './index.ts'

export function registerConversationToolActivity(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/tool-activity',
    async ({ request, params, url }) => {
      const scope = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const id = params.id!
      await requireConversation(ctx.database.pool, scope, id)
      const { from, through } = messageRange(url)
      const after = url.searchParams.has('after')
        ? messageSequence(url.searchParams.get('after'))
        : '0'
      const { rows } = await ctx.database.pool.query<{
        cursor: string
        executionId: string
        messageId: string
        id: number
        group: number
        parent: number | null
        name: string
        category: ToolActivity['category']
        state: ToolActivity['state']
      }>(
        `SELECT c.cursor::text, e.id AS "executionId",m.id AS "messageId",
          c.position AS id,c.group_start AS "group",c.parent_position AS parent,c.tool_name AS name,c.category,c.state
       FROM directory_conversations d JOIN conversation_messages m ON m.conversation_id=d.id
       JOIN executions e ON e.input_id=m.id AND e.conversation_id=d.id AND e.id=m.execution_id
       JOIN conversation_tool_calls c ON c.execution_id=e.id
       WHERE d.id=$1 AND d.owner_id=$2 AND d.workspace_id=$3 AND e.task_id IS NULL AND m.role='user'
         AND m.sequence BETWEEN $4 AND $5 AND c.cursor>$6 ORDER BY c.cursor LIMIT 65`,
        [id, scope.userId, scope.workspace.id, from, through, after],
      )
      const page = rows.slice(0, 64)
      const items: ConversationToolCall[] = page.map(
        ({ messageId, executionId, id, group, parent, name, category, state }) => ({
          messageId,
          executionId,
          call: { id, group, ...(parent !== null && { parent }), name, category, state },
        }),
      )
      return {
        conversationId: id,
        items,
        next: page.length < rows.length ? page.at(-1)!.cursor : null,
      } satisfies ConversationToolPage
    },
  )
}
