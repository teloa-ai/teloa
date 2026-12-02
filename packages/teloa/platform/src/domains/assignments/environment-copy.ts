import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { taskEnvironmentCopy, type TaskEnvironmentCopyReceipt } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { workspaceTarget } from '../environments/index.ts'
import type { Assignments } from './index.ts'

async function original(c: PoolClient, owner: TeamScope, task: string) {
  const { rows } = await c.query<{
    teamId: string
    environmentId: string
    directory: string
  }>(
    `SELECT t.team_id AS "teamId",a.assistant_environment AS "environmentId",a.assistant_directory AS directory
     FROM work_assignments a JOIN work_tasks t ON t.id=a.task_id
     JOIN conversations chat ON chat.id=t.conversation_id
     JOIN work_briefs b ON b.id=a.brief_id
     JOIN visible_teams team ON team.id=t.team_id AND team.workspace_id=chat.workspace_id
     WHERE t.id::text=$1 AND chat.workspace_id=$2 AND chat.owner_id=$3 AND a.employee_id IS NULL
       AND a.assistant_environment IS NOT NULL AND b.kind='conversation'
     FOR SHARE OF a,chat`,
    [task, owner.workspace.id, owner.userId],
  )
  if (!rows[0]) throw new HttpError(404, 'task_environment_copy_unavailable')
  return rows[0]
}

async function saved(c: PoolClient, owner: TeamScope, request: string) {
  return (
    await c.query<Omit<TaskEnvironmentCopyReceipt, 'proof'> & { digest: string }>(
      `SELECT r.request_id AS "requestId",r.source_task_id AS "sourceTaskId",r.task_id AS "taskId",
         a.assistant_environment AS "environmentId",a.assistant_directory AS directory,r.digest
       FROM task_environment_copy_requests r JOIN work_assignments a ON a.task_id=r.task_id
       WHERE r.workspace_id=$1 AND r.request_id=$2`,
      [owner.workspace.id, request],
    )
  ).rows[0]
}

function receipt({
  requestId,
  sourceTaskId,
  taskId,
  environmentId,
  directory,
}: Omit<TaskEnvironmentCopyReceipt, 'proof'>) {
  return { requestId, sourceTaskId, taskId, environmentId, directory }
}

function registerTaskEnvironmentCopies(ctx: Context, assignments: Assignments) {
  const path = '/api/work/tasks/:task/environment-copies'
  ctx.http.route(ctx, 'GET', path + '/:requestId', async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const key = taskEnvironmentCopy.shape.requestId.safeParse(params.requestId)
    if (!key.success) throw new HttpError(422, 'invalid_environment_copy')
    return ctx.database.transaction(async (c) => {
      const source = params.task!
      await original(c, owner, source)
      await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))', [
        owner.workspace.id + ':task-environment-copy:' + key.data,
      ])
      const result = await saved(c, owner, key.data)
      if (result?.sourceTaskId !== source)
        throw new HttpError(404, 'environment_copy_receipt_not_found')
      return { ...receipt(result), proof: result.digest }
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = taskEnvironmentCopy.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_environment_copy')
    const source = params.task!
    const { requestId, environmentId } = input.data
    const digest = sha256(canonicalJson([source, input.data]))
    const before = await ctx.database.transaction(async (c) => {
      await original(c, owner, source)
      const result = await saved(c, owner, requestId)
      if (result && result.digest !== digest) throw new HttpError(409, 'environment_copy_changed')
      return result
        ? { result, target: null }
        : { result: null, target: await workspaceTarget(c, owner, environmentId, true) }
    })
    if (before.result) return { ...receipt(before.result), proof: digest }
    const target = before.target!
    const directory =
      input.data.directory === null
        ? target.profile?.directory
        : (
            await ctx.nodes.readDirectory(target.nodeId, {
              path: input.data.directory,
              after: null,
              entries: false,
            })
          ).path
    if (!directory) throw new HttpError(409, 'environment_profile_pending')
    return ctx.database.transaction(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        owner.workspace.id + ':task-environment-copy:' + requestId,
      ])
      const snapshot = await original(c, owner, source)
      const prior = await saved(c, owner, requestId)
      if (prior) {
        if (prior.digest !== digest) throw new HttpError(409, 'environment_copy_changed')
        return { ...receipt(prior), proof: digest }
      }
      const current = await workspaceTarget(c, owner, environmentId, true)
      if (
        current.nodeId !== target.nodeId ||
        (input.data.directory === null && current.profile?.directory !== directory)
      )
        throw new HttpError(409, 'environment_copy_changed')
      if (snapshot.environmentId === environmentId && snapshot.directory === directory)
        throw new HttpError(409, 'task_environment_unchanged')
      if (ctx.nodes.online(current.nodeId) && !ctx.nodes.supportsAssistantReports(current.nodeId))
        throw new HttpError(409, 'node_assistant_report_capability_required')
      const assignment = await assignments.get(c, owner, snapshot.teamId, source)
      const { kind, projectId, goal, criteria } = assignment.brief!
      const task = await assignments.direct(
        c,
        owner,
        snapshot.teamId,
        { environmentId, directory },
        assignment.title,
        { kind, projectId, goal, criteria },
        undefined,
        { kind: 'owner' },
        assignment,
      )
      await c.query(
        'INSERT INTO task_environment_copy_requests(workspace_id,request_id,source_task_id,task_id,digest) VALUES($1,$2,$3,$4,$5)',
        [owner.workspace.id, requestId, source, task.taskId, digest],
      )
      await c.query(
        `INSERT INTO conversation_task_sources(task_id,workspace_id,request_id,digest,message_id)
         SELECT $1,workspace_id,$2,$3,message_id FROM conversation_task_sources WHERE task_id=$4`,
        [task.taskId, requestId, digest, source],
      )
      return {
        requestId,
        sourceTaskId: source,
        taskId: task.taskId,
        environmentId,
        directory,
        proof: digest,
      }
    })
  })
}

export const taskEnvironmentCopiesPlugin = {
  inject: ['assignments', 'database', 'http', 'identity', 'nodes'],
  apply(ctx: Context) {
    registerTaskEnvironmentCopies(ctx, ctx.assignments)
  },
}
