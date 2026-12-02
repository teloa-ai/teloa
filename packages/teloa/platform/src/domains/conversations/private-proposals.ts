import type { PoolClient } from 'pg'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { requireConversation } from './index.ts'

export async function readPrivateProposalMessage(
  c: PoolClient,
  owner: TeamScope,
  conversation: string,
  message: string,
) {
  const { archived } = await requireConversation(c, owner, conversation)
  if (archived) throw new HttpError(409, 'conversation_archived')
  const { rows } = await c.query<{ body: string }>(
    `SELECT m.body FROM conversation_messages m JOIN conversations chat ON chat.id=m.conversation_id
      WHERE m.id::text=$1 AND m.conversation_id::text=$2 AND m.role='assistant' AND NOT chat.is_side
        AND chat.archived_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM employee_dialogues d WHERE d.conversation_id=chat.id) FOR SHARE OF m,chat`,
    [message, conversation],
  )
  if (!rows[0]) throw new HttpError(404, 'proposal_message_not_found')
  return rows[0].body
}
