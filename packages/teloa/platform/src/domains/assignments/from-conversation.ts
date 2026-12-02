import { originalTurnConnections } from '../team-access/index.ts'
import { registerMessageTaskCards } from './message-cards.ts'
import { registerDialogueTaskBatches } from './conversation-batches.ts'
import { requireWritableConversation } from '../conversations/index.ts'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { assignDialogueTask, type AssignDialogueTask, type DialogueTaskLink } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { Principal } from '../identity/index.ts'
import { employeeAssignmentTarget } from '../employee-dialogues/index.ts'
import {
  selection,
  defaultAssistantEnvironment,
  directoryFor,
  workspaceTarget,
} from '../environments/index.ts'

async function source(c: PoolClient, owner: TeamScope, id: string, message: string) {
  const saved = await c.query(
    `SELECT d.employee_id FROM directory_conversations v JOIN conversation_messages m ON m.conversation_id=v.id
     LEFT JOIN employee_dialogues d ON d.conversation_id=v.id WHERE v.id::text=$1 AND m.id::text=$2 AND v.owner_id=$3 AND v.workspace_id=$4`,
    [id, message, owner.userId, owner.workspace.id],
  )
  if (!saved.rowCount) throw new HttpError(404, 'source_message_not_found')
  return saved.rows[0].employee_id !== null
}
async function assign(
  ctx: Context,
  c: PoolClient,
  owner: Principal,
  id: string,
  message: string,
  input: AssignDialogueTask,
) {
  const fromEmployee = await source(c, owner, id, message)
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
  let team: string, assignee: string | { environmentId: string; directory: string }
  let projectId: string | null = null
  if (fromEmployee) {
    if (input.place) throw new HttpError(409, 'employee_environment_fixed')
    const actor = await employeeAssignmentTarget(ctx, c, owner, id)
    team = actor.team
    assignee = actor.employee
    projectId = actor.project
  } else {
    const current = await selection(c, owner, id)
    const env = current.environmentId ?? (await defaultAssistantEnvironment(c, owner))
    if (
      !input.place ||
      current.fixed ||
      input.place.revision !== current.revision ||
      input.place.environmentId !== env
    )
      throw new HttpError(409, 'context_revision_changed')
    const target = await workspaceTarget(c, owner, env, true)
    if (ctx.nodes.online(target.nodeId) && !ctx.nodes.supportsAssistantReports(target.nodeId))
      throw new HttpError(409, 'node_assistant_report_capability_required')
    const directory = (await directoryFor(c, id, env)) ?? target.profile?.directory
    if (!directory || directory !== input.place.directory)
      throw new HttpError(409, 'context_revision_changed')
    team = current.teamId ?? owner.workspace.generalTeamId
    assignee = { environmentId: env, directory }
  }
  const task = await ctx.assignments.direct(
    c,
    owner,
    team,
    assignee,
    brief.title,
    {
      kind: projectId ? 'project' : 'conversation',
      projectId,
      goal: brief.goal,
      criteria: brief.criteria,
    },
    brief.budget,
    undefined,
    undefined,
    fromEmployee ? await originalTurnConnections(c, message) : undefined,
  )
  await c.query(
    'INSERT INTO conversation_task_sources(task_id,workspace_id,request_id,digest,message_id)VALUES($1,$2,$3,$4,$5)',
    [task.taskId, owner.workspace.id, requestId, digest, message],
  )
  return { taskId: task.taskId, teamId: task.teamId }
}
function registerDialogueTasks(ctx: Context) {
  registerMessageTaskCards(ctx)
  registerDialogueTaskBatches(ctx)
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

export const conversationAssignmentsPlugin = {
  inject: ['http', 'identity', 'database', 'nodes', 'teamAccess', 'assignments'],
  apply: registerDialogueTasks,
}
