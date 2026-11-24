import type { PoolClient } from 'pg'
import { sha256 } from '@teloa/protocol/node'
import type { MaterialMessageOrigin, OriginalMaterialMessage } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { requireConversation } from '../conversations/index.ts'
import { groupRecord } from '../groups/index.ts'
import { HttpError } from '../http/index.ts'

/** The saved passage and the original conversation have separate read permissions. */
export async function readOriginalMessage(
  client: PoolClient,
  owner: TeamScope,
  origin: MaterialMessageOrigin,
): Promise<OriginalMaterialMessage> {
  const { kind, parentId, messageId } = origin
  if (kind === 'group') await groupRecord(client, owner, parentId)
  else await requireConversation(client, owner, parentId)
  const query =
    kind === 'group'
      ? 'SELECT body,created_at AS "createdAt" FROM discussion_messages WHERE group_id=$1 AND id=$2 FOR SHARE'
      : 'SELECT body,created_at AS "createdAt" FROM conversation_messages WHERE conversation_id=$1 AND id=$2 FOR SHARE'
  const { rows } = await client.query<{ body: string; createdAt: Date }>(query, [
    parentId,
    messageId,
  ])
  const row = rows[0]
  if (!row) throw new HttpError(404, 'material_message_not_found')
  const digest = sha256(Buffer.from(row.body))
  if (digest !== origin.digest) throw new HttpError(409, 'material_message_changed')
  return {
    kind,
    parentId,
    messageId,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    digest,
  }
}
