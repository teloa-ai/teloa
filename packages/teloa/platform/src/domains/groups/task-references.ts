import type { PoolClient } from 'pg'
import type { GroupTaskReference } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { groupRecord, visibleGroups } from './access.ts'
import { appendWorkbenchChange } from '../events/index.ts'

export async function shareWithTask(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  input: GroupTaskReference,
) {
  await groupRecord(client, owner, group, true)
  const previous = (
    await client.query<{ task_id: string; message_id: string }>(
      'SELECT task_id,message_id FROM discussion_task_requests WHERE group_id=$1 AND request_id=$2',
      [group, input.requestId],
    )
  ).rows[0]
  if (previous) {
    if (previous.task_id !== input.taskId || previous.message_id !== input.messageId)
      throw new HttpError(409, 'group_request_changed')
    return { taskId: previous.task_id, messageId: previous.message_id }
  }
  await linkTaskMessage(client, owner, group, input.taskId, input.messageId)
  await client.query(
    'INSERT INTO discussion_task_requests(group_id,request_id,task_id,message_id)VALUES($1,$2,$3,$4)',
    [group, input.requestId, input.taskId, input.messageId],
  )
  return { taskId: input.taskId, messageId: input.messageId }
}

/** Both entry points lock the group first, keeping membership and its history floor stable. */
export async function linkTaskMessage(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  taskId: string,
  messageId: string,
) {
  const { rows } = await client.query<{
    employee_id: string | null
    state: string
    owner_handles: boolean
  }>(
    `SELECT a.employee_id,t.state,a.owner_handles FROM work_assignments a JOIN work_tasks t ON t.id=a.task_id JOIN visible_teams d ON d.id=a.team_id
    JOIN workspaces w ON w.id=d.workspace_id WHERE a.task_id=$1 AND w.id=$2 AND w.owner_id=$3 AND NOT d.is_example FOR UPDATE OF t`,
    [taskId, owner.workspace.id, owner.userId],
  )
  const task = rows[0]
  if (!task) throw new HttpError(404, 'task_not_found')
  if (!task.employee_id || task.owner_handles || ['completed', 'cancelled'].includes(task.state))
    throw new HttpError(409, 'task_not_accepting_context')
  const visible = await client.query(
    visibleGroups + ' SELECT id FROM visible_messages WHERE group_id=$4 AND id=$5',
    [owner.workspace.id, owner.userId, task.employee_id, group, messageId],
  )
  if (!visible.rowCount) throw new HttpError(404, 'group_message_not_visible')
  await client.query(
    'INSERT INTO discussion_task_references(task_id,group_id,message_id)VALUES($1,$2,$3) ON CONFLICT(task_id,message_id) DO UPDATE SET active=true',
    [taskId, group, messageId],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
}
export async function unshareTaskMessage(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  task: string,
  message: string,
) {
  await groupRecord(client, owner, group, true)
  const receipt = await client.query(
    'UPDATE discussion_task_references SET active=false WHERE group_id=$1 AND task_id::text=$2 AND message_id::text=$3 RETURNING task_id',
    [group, task, message],
  )
  if (!receipt.rowCount) throw new HttpError(404, 'group_reference_not_found')
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
  return { withdrawn: true }
}

/** The runtime supplies the verified employee and task. Only explicitly selected group messages enter this turn. */
export async function readTaskMessages(
  client: PoolClient,
  owner: TeamScope,
  task: string,
  employee: string,
) {
  const { rows } = await client.query<{
    groupId: string
    messageId: string
    excerpt: string
    truncated: boolean
    createdAt: string
    total: number
  }>(
    visibleGroups +
      ` SELECT m.group_id AS "groupId",m.id AS "messageId",left(m.body,2048) AS excerpt,length(m.body)>2048 AS truncated,m.created_at AS "createdAt",count(*) OVER()::int AS total
    FROM discussion_task_references r JOIN visible_messages m ON m.group_id=r.group_id AND m.id=r.message_id
    WHERE r.task_id=$4 AND r.active ORDER BY m.created_at DESC,m.id LIMIT 24`,
    [owner.workspace.id, owner.userId, employee, task],
  )
  return {
    total: rows[0]?.total ?? 0,
    messages: rows
      .map(({ groupId, messageId, excerpt, truncated, createdAt }) => ({
        groupId,
        messageId,
        excerpt,
        truncated,
        createdAt,
      }))
      .reverse(),
  }
}
