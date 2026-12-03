import type { Context } from 'cordis'
import { z } from 'zod'
import { privateFileToolName, privateShellName } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'

export function registerShellDetail(ctx: Context) {
  registerToolDetail(ctx, 'shell', privateShellName, ['commands'])
  registerToolDetail(ctx, 'file', privateFileToolName, ['read', 'write', 'edit'])
}

function registerToolDetail(
  ctx: Context,
  kind: 'shell' | 'file',
  names: typeof privateShellName | typeof privateFileToolName,
  categories: string[],
) {
  const unavailable = kind + '_detail_unavailable'
  ctx.http.route(
    ctx,
    'POST',
    '/conversations/:id/messages/:message/executions/:execution/tool-calls/:call/' +
      kind +
      '-detail',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      const { id: conversationId, message: messageId, execution: executionId } = params
      const position = Number(params.call)
      if (
        !conversationId ||
        !messageId ||
        !executionId ||
        ![conversationId, messageId, executionId].every((v) => z.uuid().safeParse(v).success) ||
        !Number.isSafeInteger(position) ||
        position < 1 ||
        position > 2147483647 ||
        String(position) !== params.call
      )
        throw new HttpError(404, unavailable)
      const input = z
        .strictObject({ offset: z.int().nonnegative() })
        .safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(400, 'invalid_' + kind + '_detail_page')
      const source = async () => {
        const { rows } = await ctx.database.pool.query<{
          node: string
          name: string
          state: string
        }>(
          `
        SELECT e.node_id AS node,tc.tool_name AS name,tc.state FROM directory_conversations c
        JOIN conversation_messages m ON m.conversation_id=c.id AND m.id=$4 AND m.role='user'
        JOIN executions e ON e.id=$5 AND e.input_id=m.id AND m.execution_id=e.id AND e.conversation_id=c.id AND e.task_id IS NULL
        JOIN node_bindings n ON n.node_id=e.node_id AND n.workspace_id=c.workspace_id AND n.owner_id=c.owner_id
          AND n.team_id IS NULL AND n.revoked_at IS NULL
        JOIN conversation_tool_calls tc ON tc.execution_id=e.id AND tc.position=$6 AND tc.parent_position IS NULL
          AND tc.category=ANY($7::text[]) AND tc.state IN ('succeeded','failed')
        WHERE c.id=$1 AND c.owner_id=$2 AND c.workspace_id=$3 AND NOT c.is_side
          AND NOT EXISTS(SELECT 1 FROM employee_dialogues d WHERE d.conversation_id=c.id)`,
          [
            conversationId,
            owner.userId,
            owner.workspace.id,
            messageId,
            executionId,
            position,
            categories,
          ],
        )
        const row = rows[0],
          name = names.safeParse(row?.name)
        if (!row || !name.success) throw new HttpError(404, unavailable)
        return { ...row, name: name.data }
      }
      const original = await source()
      const result = await ctx.nodes.readShellDetail(original.node, {
        conversationId,
        messageId,
        executionId,
        position,
        name: original.name,
        offset: input.data.offset,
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
        current.node !== original.node ||
        current.state !== original.state ||
        current.name !== original.name
      )
        throw new HttpError(409, unavailable)
      return result
    },
  )
}
