import type { Context } from 'cordis'
import { turnReviewPage, turnReviewSource } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'

export function registerTurnFileReview(ctx: Context) {
  ctx.http.route(
    ctx,
    'POST',
    '/conversations/:id/messages/:message/executions/:execution/turn-review',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      const source = turnReviewSource.safeParse({
        conversationId: params.id,
        messageId: params.message,
        executionId: params.execution,
      })
      if (!source.success) throw new HttpError(404, 'turn_review_unavailable')
      const page = turnReviewPage.safeParse(await jsonBody(request))
      if (!page.success) throw new HttpError(400, 'invalid_turn_review_page')
      const readNode = async () => {
        const { rows } = await ctx.database.pool.query<{ node: string; state: string }>(
          `SELECT e.node_id AS node,e.state FROM directory_conversations c
           JOIN conversation_messages m ON m.conversation_id=c.id AND m.id=$4 AND m.role='assistant' AND m.copied_from IS NULL
           JOIN executions e ON e.id=$5 AND e.id=m.execution_id AND e.reply_id=m.id AND e.conversation_id=c.id
             AND e.task_id IS NULL
           JOIN node_bindings n ON n.node_id=e.node_id AND n.workspace_id=c.workspace_id AND n.owner_id=c.owner_id
             AND n.team_id IS NULL AND n.revoked_at IS NULL
           WHERE c.id=$1 AND c.owner_id=$2 AND c.workspace_id=$3 AND NOT c.is_side
             AND EXISTS(SELECT 1 FROM execution_commands cmd WHERE cmd.execution_id=e.id AND cmd.payload @> '{"reviewFiles":true}')
             AND NOT EXISTS(SELECT 1 FROM employee_dialogues d WHERE d.conversation_id=c.id)`,
          [
            source.data.conversationId,
            owner.userId,
            owner.workspace.id,
            source.data.messageId,
            source.data.executionId,
          ],
        )
        const run = rows[0]
        if (run && ['queued', 'accepted', 'running'].includes(run.state))
          throw new HttpError(409, 'turn_review_pending')
        if (run?.state !== 'completed') throw new HttpError(404, 'turn_review_unavailable')
        return run.node
      }
      const original = await readNode()
      const review = await ctx.nodes.readTurnReview(original, source.data, page.data)
      const current = await ctx.identity.requireOwnerView(request, url)
      if (
        current.sessionId !== owner.sessionId ||
        current.userId !== owner.userId ||
        current.workspace.id !== owner.workspace.id
      )
        throw new HttpError(403, 'owner_required')
      if ((await readNode()) !== original) throw new HttpError(404, 'turn_review_unavailable')
      return review
    },
  )
}
