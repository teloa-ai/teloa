import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  assignGroupTask,
  assignGroupTasks,
  type AssignGroupTask,
  type AssignGroupTasks,
  type GroupMessageTasks,
  type GroupParticipant,
  type GroupTaskBatchReceipt,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { markTeamCoordinators, type TeamScope } from '../teams/index.ts'
import { groupRecord, memberHistoryFloor, participantColumns } from './access.ts'
import { linkTaskMessage } from './task-references.ts'

// Called after groupRecord checks ownership and locks membership changes for this transaction.
async function messagePosition(c: PoolClient, group: string, message: string) {
  const { rows } = await c.query<{ position: string }>(
    'SELECT position::text FROM discussion_messages WHERE group_id=$1 AND id::text=$2',
    [group, message],
  )
  if (!rows[0]) throw new HttpError(404, 'group_message_not_found')
  return rows[0].position
}
async function recipients(c: PoolClient, group: string, position: string, employee?: string) {
  return (
    await c.query<GroupParticipant>(
      'SELECT ' +
        participantColumns +
        ` FROM discussion_members member JOIN discussion_groups g ON g.id=member.group_id
     JOIN team_employees e ON e.id=member.employee_id JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=g.workspace_id
     WHERE g.id=$1 AND member.active AND NOT t.is_example AND e.status='active' AND e.retirement_request IS NULL
       AND ($3::uuid IS NOT NULL OR t.archived_at IS NULL)
       AND ($3::uuid IS NULL OR e.id=$3) AND $2::bigint>(${memberHistoryFloor}) ORDER BY t.name,e.name,e.id`,
      [group, position, employee ?? null],
    )
  ).rows
}
async function assign(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  group: string,
  message: string,
  input: AssignGroupTask,
) {
  const { requestId, ...fields } = input
  const digest = sha256(canonicalJson([group, message, fields]))
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':group-assignment:' + requestId,
  ])
  const source = await groupRecord(c, owner, group, true)
  const prior = (
    await c.query<{ digest: string; taskId: string; teamId: string }>(
      `SELECT s.digest,t.id AS "taskId",t.team_id AS "teamId" FROM discussion_task_sources s JOIN work_tasks t ON t.id=s.task_id
     WHERE s.workspace_id=$1 AND s.request_id=$2`,
      [owner.workspace.id, requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.digest !== digest) throw new HttpError(409, 'assignment_request_changed')
    return { taskId: prior.taskId, teamId: prior.teamId }
  }
  if (source.revision !== fields.expectedRevision) throw new HttpError(409, 'group_changed')
  const position = await messagePosition(c, group, message)
  const [recipient] = await recipients(c, group, position, fields.employeeId)
  if (!recipient) throw new HttpError(404, 'group_message_not_visible_to_employee')
  const task = await assignVisibleTask(
    ctx,
    c,
    owner,
    group,
    message,
    recipient,
    fields,
    requestId,
    digest,
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'groupChanged', groupId: group })
  return task
}
async function assignVisibleTask(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  group: string,
  message: string,
  recipient: GroupParticipant,
  fields: Pick<AssignGroupTask, 'title' | 'goal' | 'criteria' | 'budget'>,
  requestId: string,
  digest: string,
) {
  await ctx.teamAccess.employeeAccounts(c, owner, recipient.teamId, recipient.id)
  const task = await ctx.assignments.direct(
    c,
    owner,
    recipient.teamId,
    recipient.id,
    fields.title,
    {
      kind: 'group',
      projectId: null,
      goal: fields.goal,
      criteria: fields.criteria,
    },
    fields.budget,
  )
  // The queued turn may only be claimed after its selected reference and receipt are committed.
  await linkTaskMessage(c, owner, group, task.taskId, message)
  await c.query(
    'INSERT INTO discussion_task_sources(task_id,workspace_id,group_id,message_id,request_id,digest)VALUES($1,$2,$3,$4,$5,$6)',
    [task.taskId, owner.workspace.id, group, message, requestId, digest],
  )
  return { taskId: task.taskId, teamId: task.teamId }
}

async function findTaskBatch(c: PoolClient, owner: TeamScope, requestId: string) {
  return (
    await c.query<{ digest: string; receipt: GroupTaskBatchReceipt }>(
      'SELECT digest,receipt FROM discussion_task_batches WHERE workspace_id=$1 AND request_id::text=$2',
      [owner.workspace.id, requestId],
    )
  ).rows[0]
}

async function assignBatch(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  group: string,
  message: string,
  input: AssignGroupTasks,
): Promise<GroupTaskBatchReceipt> {
  const { requestId, ...fields } = input
  const digest = sha256(canonicalJson([group, message, fields]))
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':discussion-task-batch:' + requestId,
  ])
  const source = await groupRecord(c, owner, group, true)
  const saved = await findTaskBatch(c, owner, requestId)
  if (saved) {
    if (saved.digest !== digest) throw new HttpError(409, 'assignment_request_changed')
    return saved.receipt
  }
  if (source.revision !== fields.expectedRevision) throw new HttpError(409, 'group_changed')
  const position = await messagePosition(c, group, message)
  const candidates = new Map(
    (await recipients(c, group, position))
      .filter((p) => p.teamId === fields.teamId)
      .map((p) => [p.id, p]),
  )
  const selected = fields.employeeIds.map((id) => {
    const candidate = candidates.get(id)
    if (!candidate) throw new HttpError(404, 'group_message_not_visible_to_employee')
    return candidate
  })
  const result: GroupTaskBatchReceipt = {
    requestId,
    groupId: group,
    messageId: message,
    teamId: fields.teamId,
    tasks: [],
  }
  for (const employee of selected) {
    const task = await assignVisibleTask(
      ctx,
      c,
      owner,
      group,
      message,
      employee,
      fields,
      randomUUID(),
      digest,
    )
    result.tasks.push({ employeeId: employee.id, taskId: task.taskId })
  }
  await c.query(
    'INSERT INTO discussion_task_batches(workspace_id,request_id,group_id,message_id,digest,receipt) VALUES($1,$2,$3,$4,$5,$6)',
    [owner.workspace.id, requestId, group, message, digest, result],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'groupChanged', groupId: group })
  return result
}
async function list(
  c: PoolClient,
  owner: TeamScope,
  group: string,
  message: string,
  cursor: string | null,
): Promise<GroupMessageTasks> {
  const { revision } = await groupRecord(c, owner, group)
  const position = await messagePosition(c, group, message)
  if (cursor !== null) {
    const known = await c.query(
      'SELECT 1 FROM discussion_task_sources WHERE group_id=$1 AND message_id=$2 AND task_id::text=$3',
      [group, message, cursor],
    )
    if (!known.rowCount) throw new HttpError(400, 'invalid_group_task_cursor')
  }
  const { rows } = await c.query<GroupMessageTasks['tasks'][number]>(
    `SELECT t.id,t.team_id AS "teamId",t.title,t.state,e.name AS "employeeName" FROM discussion_task_sources s JOIN work_tasks t ON t.id=s.task_id
     JOIN work_assignments a ON a.task_id=t.id LEFT JOIN team_employees e ON e.id=a.employee_id
     WHERE s.group_id=$1 AND s.message_id=$2 AND ($3::uuid IS NULL OR (t.created_at,t.id)<(SELECT created_at,id FROM work_tasks WHERE id=$3))
     ORDER BY t.created_at DESC,t.id DESC LIMIT 41`,
    [group, message, cursor],
  )
  const tasks = rows.slice(0, 40)
  const candidates = await markTeamCoordinators(c, await recipients(c, group, position))
  return { revision, candidates, tasks, next: rows.length > 40 ? tasks.at(-1)!.id : null }
}
export function registerGroupTasks(ctx: Context) {
  const path = '/api/groups/:group/messages/:message/tasks'
  const batches = '/api/groups/:group/messages/:message/task-batches'
  ctx.http.route(ctx, 'POST', batches, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = assignGroupTasks.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_group_assignment')
    return ctx.database.transaction((c) =>
      assignBatch(ctx, c, owner, params.group!, params.message!, input.data),
    )
  })
  ctx.http.route(ctx, 'GET', batches + '/:id', async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return ctx.database.transaction(async (c) => {
      await groupRecord(c, owner, params.group!)
      const saved = await findTaskBatch(c, owner, params.id!)
      if (
        !saved ||
        saved.receipt.groupId !== params.group ||
        saved.receipt.messageId !== params.message
      )
        throw new HttpError(404, 'group_task_batch_not_found')
      return saved.receipt
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const input = assignGroupTask.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_group_assignment')
    return ctx.database.transaction((c) =>
      assign(ctx, c, owner, params.group!, params.message!, input.data),
    )
  })
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return ctx.database.transaction((c) =>
      list(c, owner, params.group!, params.message!, url.searchParams.get('cursor')),
    )
  })
}
