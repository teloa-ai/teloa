import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  parseDialogueCardCursor,
  readProjectProposal,
  type ProjectConversationOrigin,
  type ProjectConversationReceipt,
} from '@teloa/protocol'
import { sha256 } from '@teloa/protocol/node'
import { messageRange, requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

export async function confirmProjectSource(
  c: PoolClient,
  owner: TeamScope,
  origin: ProjectConversationOrigin,
) {
  const { archived } = await requireConversation(c, owner, origin.conversationId)
  if (archived) throw new HttpError(409, 'conversation_archived')
  const { rows } = await c.query<{ body: string }>(
    `SELECT m.body FROM conversation_messages m JOIN conversations chat ON chat.id=m.conversation_id
      WHERE m.id=$1 AND m.conversation_id=$2 AND m.role='assistant' AND NOT chat.is_side AND chat.archived_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM employee_dialogues d WHERE d.conversation_id=chat.id) FOR SHARE OF m,chat`,
    [origin.messageId, origin.conversationId],
  )
  const body = rows[0]?.body
  if (!body) throw new HttpError(404, 'project_proposal_not_found')
  if (sha256(Buffer.from(body)) !== origin.digest || !readProjectProposal(body))
    throw new HttpError(409, 'project_proposal_changed')
}

export function registerProjectCreationReceipts(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/project-creation',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      const range = messageRange(url)
      const cursor = url.searchParams.get('after')
      const after = cursor === null ? null : parseDialogueCardCursor(cursor)
      if (cursor !== null && !after) throw new HttpError(400, 'project_receipt_cursor_invalid')
      const id = params.id!
      return ctx.database.transaction(async (c) => {
        await requireConversation(c, owner, id)
        const { rows } = await c.query<ProjectConversationReceipt>(
          `SELECT s.project_id AS "projectId",s.message_id AS "messageId",s.title
         FROM project_creation_sources s JOIN projects p ON p.id=s.project_id
         JOIN conversation_messages m ON m.id=s.message_id AND m.conversation_id=s.conversation_id
         WHERE s.conversation_id=$1 AND p.workspace_id=$2 AND p.owner_id=$3
           AND m.sequence BETWEEN $4 AND $5 AND ($6::uuid IS NULL OR (s.project_id,s.message_id)>($6::uuid,$7::uuid))
         ORDER BY s.project_id,s.message_id LIMIT 65`,
          [id, owner.workspace.id, owner.userId, range.from, range.through, after?.[0], after?.[1]],
        )
        const items = rows.slice(0, 64),
          last = items.at(-1)
        return {
          conversationId: id,
          items,
          next: rows.length > items.length && last ? last.projectId + '.' + last.messageId : null,
        }
      })
    },
  )
}
