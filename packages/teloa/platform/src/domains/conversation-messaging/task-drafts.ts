import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  prepareTaskDialogueDraft,
  type DraftTaskField,
  type TaskDialogueDraft,
  type TaskDialogueDraftRecipients,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { requireConversation } from '../conversations/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { readWorkDirectoryItem } from '../work-directory/index.ts'

async function draftRecipient(c: PoolClient, owner: TeamScope, conversation: string) {
  const info = await requireConversation(c, owner, conversation)
  if (info.archived) throw new HttpError(409, 'conversation_archived')
  const { rows } = await c.query<{ employee: string }>(
    'SELECT employee_id AS employee FROM employee_dialogues WHERE conversation_id=$1 FOR SHARE',
    [conversation],
  )
  return rows[0]?.employee ?? null
}

async function selectedFields(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  taskId: string,
  employee: string | null,
  keys: DraftTaskField[],
  lock = false,
) {
  const task = await readWorkDirectoryItem(c, owner, 'tasks', taskId)
  if (!('goal' in task)) throw new HttpError(404, 'work_item_not_found')
  await ctx.workDeliveries.task(c, owner, task.teamId, taskId, employee, lock)
  const current = lock ? await readWorkDirectoryItem(c, owner, 'tasks', taskId) : task
  if (!('goal' in current)) throw new HttpError(404, 'work_item_not_found')
  return keys.map((key) => {
    const text = current[key]
    if (!text) throw new HttpError(409, 'task_draft_source_changed')
    return { key, text }
  })
}

export async function verifyTaskDrafts(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  conversation: string,
  ids: string[] | undefined,
) {
  if (!ids?.length) return
  const employee = await draftRecipient(c, owner, conversation)
  const { rows } = await c.query<{ task_id: string; fields: DraftTaskField[]; digest: string }>(
    'SELECT task_id,fields,digest FROM task_dialogue_drafts WHERE workspace_id=$1 AND conversation_id=$2 AND id=ANY($3::uuid[]) ORDER BY task_id,id FOR SHARE',
    [owner.workspace.id, conversation, ids],
  )
  if (rows.length !== ids.length) throw new HttpError(409, 'task_draft_source_changed')
  for (const row of rows) {
    let fields: TaskDialogueDraft['fields']
    try {
      fields = await selectedFields(ctx, c, owner, row.task_id, employee, row.fields, true)
    } catch (error) {
      if (error instanceof HttpError && [403, 404, 409].includes(error.status))
        throw new HttpError(409, 'task_draft_source_changed')
      throw error
    }
    if (row.digest !== sha256(canonicalJson(fields)))
      throw new HttpError(409, 'task_draft_source_changed')
  }
}

export function mountTaskDialogueDrafts(ctx: Context) {
  const path = '/api/work/tasks/:id/dialogue-drafts'
  ctx.http.route(ctx, 'GET', path, async ({ request, url, params }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return ctx.database.transaction(async (c): Promise<TaskDialogueDraftRecipients> => {
      const task = await readWorkDirectoryItem(c, owner, 'tasks', params.id!)
      if (!('goal' in task)) throw new HttpError(404, 'work_item_not_found')
      const ids = [
        task.employeeId,
        task.reviewer?.kind === 'employee' ? task.reviewer.employeeId : null,
      ]
      const { rows } = await c.query<{ id: string; name: string }>(
        `SELECT e.id,e.name FROM team_employees e JOIN visible_teams t ON t.id=e.team_id
        WHERE e.team_id=$1 AND e.id=ANY($2::uuid[]) AND e.status='active' AND e.retirement_request IS NULL AND t.archived_at IS NULL
        ORDER BY e.name,e.id`,
        [task.teamId, ids],
      )
      const employees = []
      for (const person of rows) {
        try {
          await ctx.workDeliveries.task(c, owner, task.teamId, task.id, person.id)
          employees.push(person)
        } catch (error) {
          if (!(error instanceof HttpError) || ![403, 404, 409].includes(error.status)) throw error
        }
      }
      return { taskId: task.id, teamId: task.teamId, employees }
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, url, params }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = prepareTaskDialogueDraft.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_task_draft')
    const { conversationId, requestId, fields: keys } = input.data
    const taskId = params.id!
    return ctx.database.transaction(async (c): Promise<TaskDialogueDraft> => {
      const employee = await draftRecipient(c, owner, conversationId)
      const fields = await selectedFields(ctx, c, owner, taskId, employee, keys)
      const digest = sha256(canonicalJson(fields))
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        owner.workspace.id + ':task-dialogue-draft:' + requestId,
      ])
      const saved = (
        await c.query<{ id: string; conversation_id: string; task_id: string; digest: string }>(
          'SELECT id,conversation_id,task_id,digest FROM task_dialogue_drafts WHERE workspace_id=$1 AND request_id=$2',
          [owner.workspace.id, requestId],
        )
      ).rows[0]
      if (
        saved &&
        (saved.conversation_id !== conversationId ||
          saved.task_id !== taskId ||
          saved.digest !== digest)
      )
        throw new HttpError(409, 'request_conflict')
      const id = saved?.id ?? randomUUID()
      if (!saved)
        await c.query(
          'INSERT INTO task_dialogue_drafts(id,workspace_id,conversation_id,task_id,request_id,fields,digest) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [id, owner.workspace.id, conversationId, taskId, requestId, keys, digest],
        )
      return { id, conversationId, requestId, taskId, fields }
    })
  })
}
