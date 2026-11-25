import type { PoolClient } from 'pg'
import type { GroupReactionChange } from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { groupRecord } from './access.ts'

// Only the page's visible messages reach this projection. Count everyone but bound the
// tooltip to 64 names, including past employees whose display name is no longer available.
export const messageReactions = `COALESCE((
  SELECT jsonb_agg(jsonb_build_object('emoji', emoji, 'count', count, 'mine', mine, 'actors', actors)
                   ORDER BY first_at, emoji)
  FROM (
    SELECT emoji, count(*) AS count, bool_or(actor_id=coalesce($3::uuid,$2::uuid)) AS mine,
           min(created_at) AS first_at,
           jsonb_agg(jsonb_build_object('kind',kind,'name',name) ORDER BY ordinal)
             FILTER (WHERE ordinal<=64) AS actors
    FROM (
      SELECT r.emoji,r.actor_id,r.created_at,CASE WHEN r.owner_id IS NULL THEN 'employee' ELSE 'owner' END AS kind,
             e.name, row_number() OVER (PARTITION BY r.emoji ORDER BY r.created_at,r.actor_id) AS ordinal
      FROM discussion_reactions r
      LEFT JOIN discussion_members member ON member.group_id=r.group_id AND member.employee_id=r.employee_id AND member.active
      LEFT JOIN (team_employees e JOIN visible_teams t ON t.id=e.team_id AND NOT t.is_example)
        ON e.id=member.employee_id AND e.status<>'retired'
      WHERE r.message_id=m.id
    ) actor GROUP BY emoji
  ) totals
),'[]'::jsonb)`

export async function changeOwnerReaction(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  message: string,
  input: GroupReactionChange,
) {
  await groupRecord(client, owner, group, true)
  const selected = await client.query(
    'SELECT id FROM discussion_messages WHERE group_id=$1 AND id::text=$2',
    [group, message],
  )
  if (!selected.rowCount) throw new HttpError(404, 'group_message_not_found')
  const { rows } = await client.query<{ message_id: string; emoji: string; active: boolean }>(
    'SELECT message_id,emoji,active FROM discussion_reaction_requests WHERE group_id=$1 AND actor_id=$2 AND request_id=$3',
    [group, owner.userId, input.requestId],
  )
  const prior = rows[0]
  if (prior) {
    if (
      prior.message_id !== message ||
      prior.emoji !== input.emoji ||
      prior.active !== input.active
    )
      throw new HttpError(409, 'group_request_changed')
    return { messageId: message, emoji: input.emoji, active: input.active }
  }
  const args = [group, message, input.emoji, owner.userId]
  const result = input.active
    ? await client.query(
        'INSERT INTO discussion_reactions(group_id,message_id,emoji,owner_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
        args,
      )
    : await client.query(
        'DELETE FROM discussion_reactions WHERE group_id=$1 AND message_id=$2 AND emoji=$3 AND owner_id=$4',
        args,
      )
  await client.query(
    'INSERT INTO discussion_reaction_requests(group_id,actor_id,request_id,message_id,emoji,active) VALUES($1,$2,$3,$4,$5,$6)',
    [group, owner.userId, input.requestId, message, input.emoji, input.active],
  )
  if (result.rowCount)
    await appendWorkbenchChange(client, owner.workspace.id, {
      kind: 'groupChanged',
      groupId: group,
    })
  return { messageId: message, emoji: input.emoji, active: input.active }
}
