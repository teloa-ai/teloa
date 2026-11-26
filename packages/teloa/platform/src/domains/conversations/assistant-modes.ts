import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { changeAssistantMode, type AssistantModeState } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

export async function readAssistantMode(
  client: Pick<PoolClient, 'query'>,
  owner: TeamScope,
  id: string,
) {
  const result = await client.query<AssistantModeState>(
    `SELECT c.assistant_mode AS mode,c.assistant_mode_revision AS revision,
       c.archived_at IS NOT NULL OR EXISTS (SELECT 1 FROM conversation_messages m WHERE m.conversation_id=c.id) AS locked
     FROM conversations c JOIN directory_conversations visible ON visible.id=c.id
     WHERE c.id::text=$1 AND c.owner_id=$2 AND c.workspace_id=$3
       AND NOT EXISTS(SELECT 1 FROM employee_dialogues e WHERE e.conversation_id=c.id)`,
    [id, owner.userId, owner.workspace.id],
  )
  if (!result.rows[0]) throw new HttpError(404, 'private_conversation_not_found')
  return result.rows[0]
}

export function registerAssistantModes(ctx: Context) {
  const route = '/conversations/:id/assistant-mode'
  ctx.http.route(ctx, 'GET', route, async ({ request, params }) =>
    readAssistantMode(ctx.database.pool, await ctx.identity.require(request), params.id!),
  )
  ctx.http.route(ctx, 'PUT', route, async ({ request, params }) => {
    const owner = await ctx.identity.require(request)
    const input = changeAssistantMode.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_assistant_mode')
    const { mode, expectedRevision } = input.data
    const id = params.id!
    return ctx.database.transaction(async (client) => {
      // Admission takes the corresponding shared lock before recording the first message.
      await client.query(
        'SELECT id FROM conversations WHERE id::text=$1 AND owner_id=$2 AND workspace_id=$3 FOR UPDATE',
        [id, owner.userId, owner.workspace.id],
      )
      const current = await readAssistantMode(client, owner, id)
      if (
        current.mode === mode &&
        (current.revision === expectedRevision || current.revision === expectedRevision + 1)
      )
        return current
      if (current.locked) throw new HttpError(409, 'assistant_mode_locked')
      if (current.revision !== expectedRevision) throw new HttpError(409, 'assistant_mode_changed')
      await client.query(
        'UPDATE conversations SET assistant_mode=$2,assistant_mode_revision=assistant_mode_revision+1 WHERE id=$1',
        [id, mode],
      )
      await appendWorkbenchChange(client, owner.workspace.id, {
        kind: 'conversationDirectoryChanged',
        editedConversationId: id,
      })
      return { mode, revision: current.revision + 1, locked: false }
    })
  })
}
