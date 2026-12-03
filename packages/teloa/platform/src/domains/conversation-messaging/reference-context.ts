import type { PoolClient } from 'pg'
import { HttpError } from '../http/index.ts'

/** Resolve explicit private references at admission, before persisting the execution input. */
export async function referenceContextFor(
  client: PoolClient,
  scope: { userId: string; workspace: { id: string } },
  conversation: string,
  mentions: string[],
) {
  const ids = [...new Set(mentions)]
  if (ids.length > 3) throw new HttpError(422, 'too_many_conversation_references')
  if (ids.includes(conversation)) throw new HttpError(422, 'private_reference_unavailable')
  const { rows } = await client.query<{
    id: string
    title: string | null
    messages: unknown[]
    truncated: boolean
  }>(
    `SELECT v.id, d.title, recent.messages, recent.truncated FROM conversations v
     JOIN conversation_directory_titles d ON d.id=v.id
     CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(jsonb_build_object('role',role,'text',left(body,2048)) ORDER BY sequence) FILTER (WHERE n<=20),'[]') AS messages,
       coalesce(bool_or(n>20 OR length(body)>2048), false) AS truncated FROM
       (SELECT role,body,sequence,row_number() OVER (ORDER BY sequence DESC) AS n FROM conversation_messages WHERE conversation_id=v.id ORDER BY sequence DESC LIMIT 21) picked) recent
     WHERE v.owner_id=$1 AND v.workspace_id=$2 AND v.id=ANY($3::uuid[]) AND NOT v.is_side AND v.archived_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM employee_dialogues e WHERE e.conversation_id=v.id) FOR SHARE OF v`,
    [scope.userId, scope.workspace.id, ids],
  )
  if (rows.length !== ids.length) throw new HttpError(404, 'private_reference_unavailable')
  return (
    'Referenced conversations (quoted visible messages; truncated indicates a partial transcript):\n' +
    JSON.stringify(ids.map((id) => rows.find((row) => row.id === id)))
  )
}
