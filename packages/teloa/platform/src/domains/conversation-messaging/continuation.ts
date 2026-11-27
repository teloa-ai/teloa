import type { Context } from 'cordis'
import type { ConversationContinuationStatus } from '@teloa/protocol'
import { requireConversation } from '../conversations/index.ts'
import { ConversationPlaces } from '../environments/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

export function registerContinuationRead(ctx: Context) {
  const places = new ConversationPlaces(ctx)
  const source = (owner: TeamScope, conversation: string) =>
    ctx.database.transaction(async (c) => {
      const { archived } = await requireConversation(c, owner, conversation)
      if (archived) return null
      const latest = (
        await c.query<{
          id: string
          state: string
          node_id: string
          directory: string | null
          team_id: string | null
          stopped: boolean
        }>(
          `SELECT e.id,e.state,e.node_id,e.place->>'directory' AS directory,e.place#>>'{team,id}' AS team_id,
         e.stop_command_id IS NOT NULL AS stopped FROM conversation_messages m
       LEFT JOIN executions e ON e.input_id=m.id AND e.conversation_id=m.conversation_id AND e.task_id IS NULL
       WHERE m.conversation_id=$1 AND m.role='user' ORDER BY m.sequence DESC LIMIT 1`,
          [conversation],
        )
      ).rows[0]
      if (!latest || latest.stopped || latest.state !== 'failed') return null
      const place = await places.read(c, owner, conversation)
      if (place.fixed || place.assistantMode?.mode !== 'standard' || !place.directory) return null
      const target = place.environments.find(
        (e) => e.id === place.environmentId && e.available && e.online,
      )
      if (!target) return null
      if (
        latest.node_id !== target.nodeId ||
        latest.directory !== place.directory ||
        latest.team_id !== place.teamId
      )
        return null
      return { node: target.nodeId, execution: latest.id, revision: place.revision }
    })
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/continuation',
    async ({ request, params, url }): Promise<ConversationContinuationStatus> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const conversation = params.id!
      const hidden = { sessionId: conversation, available: false } as const
      const original = await source(owner, conversation)
      if (!original) return hidden
      const prefixSha256 = await ctx.nodes.inspectContinuation(
        original.node,
        conversation,
        original.execution,
      )
      if (!prefixSha256) return hidden
      const current = await source(owner, conversation)
      return current?.node === original.node &&
        current.execution === original.execution &&
        current.revision === original.revision
        ? { sessionId: conversation, available: true, prefixSha256 }
        : hidden
    },
  )
}
