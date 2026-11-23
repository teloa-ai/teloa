import { requireWritableConversation } from '../conversations/index.ts'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { assignDialogueTask, type AssignDialogueTask, type DialogueTaskLink } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { activeMember, dialogue } from './store.ts'

async function source(c: PoolClient, owner: TeamScope, id: string, message: string) {
  const actor = await dialogue(c, owner, id)
  const saved = await c.query(
    'SELECT id FROM conversation_messages WHERE conversation_id=$1 AND id::text=$2',
    [id, message],
  )
  if (!saved.rowCount) throw new HttpError(404, 'source_message_not_found')
  return actor
}
async function assign(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  id: string,
  message: string,
  input: AssignDialogueTask,
) {
  const actor = await source(c, owner, id, message)
  const { requestId, ...brief } = input,
    digest = sha256(canonicalJson([id, message, brief]))
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':conversation-assignment:' + requestId,
  ])
  const prior = (
    await c.query<{ digest: string; taskId: string; teamId: string }>(
      'SELECT l.digest,t.id AS "taskId",t.team_id AS "teamId" FROM conversation_task_sources l JOIN work_tasks t ON t.id=l.task_id WHERE l.workspace_id=$1 AND l.request_id=$2',
      [owner.workspace.id, requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.digest !== digest) throw new HttpError(409, 'assignment_request_changed')
    return { taskId: prior.taskId, teamId: prior.teamId }
  }
  await requireWritableConversation(c, id)
  const { project } = await activeMember(c, owner, actor.team, actor.employee, actor.project)
  if (project?.state === 'completed') throw new HttpError(409, 'project_closed')
  await ctx.teamAccess.employeeAccounts(c, owner, actor.team, actor.employee)
  const task = await ctx.assignments.direct(
    c,
    owner,
    actor.team,
    actor.employee,
    brief.title,
    {
      kind: project ? 'project' : 'conversation',
      projectId: project?.id ?? null,
      goal: brief.goal,
      criteria: brief.criteria,
    },
    brief.budget,
  )
  await c.query(
    'INSERT INTO conversation_task_sources(task_id,workspace_id,request_id,digest,message_id)VALUES($1,$2,$3,$4,$5)',
    [task.taskId, owner.workspace.id, requestId, digest, message],
  )
  return { taskId: task.taskId, teamId: task.teamId }
}
export function registerDialogueTasks(ctx: Context) {
  const path = '/conversations/:id/messages/:message/tasks'
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const input = assignDialogueTask.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_conversation_assignment')
    return ctx.database.transaction((c) =>
      assign(ctx, c, owner, params.id!, params.message!, input.data),
    )
  })
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const cursor = url.searchParams.get('cursor')
    return ctx.database.transaction(async (c) => {
      await source(c, owner, params.id!, params.message!)
      if (cursor !== null) {
        const valid = await c.query(
          'SELECT 1 FROM conversation_task_sources WHERE workspace_id=$1 AND message_id=$2 AND task_id::text=$3',
          [owner.workspace.id, params.message, cursor],
        )
        if (!valid.rowCount) throw new HttpError(400, 'invalid_conversation_task_cursor')
      }
      const result = await c.query<DialogueTaskLink>(
        `SELECT t.id,t.team_id AS "teamId",t.title,t.state FROM conversation_task_sources l JOIN work_tasks t ON t.id=l.task_id
         WHERE l.workspace_id=$1 AND l.message_id=$2 AND ($3::uuid IS NULL OR (t.created_at,t.id)<(SELECT created_at,id FROM work_tasks WHERE id=$3))
         ORDER BY t.created_at DESC,t.id DESC LIMIT 41`,
        [owner.workspace.id, params.message, cursor],
      )
      const items = result.rows.slice(0, 40)
      const count = await c.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM conversation_task_sources WHERE workspace_id=$1 AND message_id=$2',
        [owner.workspace.id, params.message],
      )
      return {
        items,
        total: count.rows[0]!.n,
        next: result.rows.length > 40 ? items.at(-1)!.id : null,
      }
    })
  })
}
