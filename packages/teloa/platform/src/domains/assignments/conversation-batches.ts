import { originalTurnConnections } from '../team-access/index.ts'
import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  assignDialogueTaskBatch,
  type AssignDialogueTaskBatch,
  type DialogueTaskBatchReceipt,
  type DialogueTaskBatchTargets,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { requireConversation, requireWritableConversation } from '../conversations/index.ts'
import { requireDialogueAssignee } from '../employee-dialogues/index.ts'
import { selection } from '../environments/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { Principal } from '../identity/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

async function requireMessage(
  c: PoolClient,
  owner: TeamScope,
  conversation: string,
  message: string,
) {
  const scope = await requireConversation(c, owner, conversation)
  if (
    !(
      await c.query(
        'SELECT 1 FROM conversation_messages WHERE conversation_id=$1 AND id::text=$2',
        [conversation, message],
      )
    ).rowCount
  )
    throw new HttpError(404, 'source_message_not_found')
  return scope
}

async function readTargets(c: PoolClient, owner: Principal, conversation: string) {
  const place = await selection(c, owner, conversation)
  const team = place.employee?.teamId ?? place.teamId ?? owner.workspace.generalTeamId
  const project = place.employee?.projectId ?? null
  const { rows } = await c.query<DialogueTaskBatchTargets['employees'][number]>(
    `SELECT e.id,e.name FROM team_employees e JOIN visible_teams t ON t.id=e.team_id
     WHERE t.id=$1 AND t.workspace_id=$2 AND NOT t.is_example AND t.archived_at IS NULL
       AND e.status='active' AND e.retirement_request IS NULL AND (
         $3::uuid IS NULL OR EXISTS(SELECT 1 FROM projects p JOIN project_members m ON m.project_id=p.id
           WHERE p.id=$3 AND p.workspace_id=$2 AND p.owner_id=$4 AND p.state NOT IN ('completed','archived') AND m.employee_id=e.id)
       ) ORDER BY e.name,e.id`,
    [team, owner.workspace.id, project, owner.userId],
  )
  return { teamId: team, revision: place.revision, project, employees: rows }
}

async function receipt(c: PoolClient, owner: TeamScope, requestId: string) {
  return (
    await c.query<{ digest: string; receipt: DialogueTaskBatchReceipt }>(
      'SELECT digest,receipt FROM conversation_task_batches WHERE workspace_id=$1 AND request_id::text=$2',
      [owner.workspace.id, requestId],
    )
  ).rows[0]
}

async function confirm(
  ctx: Context,
  c: PoolClient,
  owner: Principal,
  conversation: string,
  message: string,
  input: AssignDialogueTaskBatch,
) {
  const { requestId, ...fields } = input
  const digest = sha256(canonicalJson([conversation, message, fields]))
  await requireMessage(c, owner, conversation, message)
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':conversation-task-batch:' + requestId,
  ])
  const saved = await receipt(c, owner, requestId)
  if (saved) {
    if (saved.digest !== digest) throw new HttpError(409, 'assignment_request_changed')
    return saved.receipt
  }
  await requireWritableConversation(c, conversation)
  const targets = await readTargets(c, owner, conversation)
  const { teamId, project } = targets
  if (fields.expectedRevision !== targets.revision || fields.teamId !== teamId)
    throw new HttpError(409, 'context_revision_changed')
  await requireFormalTeam(c, owner, teamId)
  const available = new Set(targets.employees.map((employee) => employee.id))
  if (fields.employeeIds.some((id) => !available.has(id)))
    throw new HttpError(404, 'employee_not_found')

  const result: DialogueTaskBatchReceipt = {
    requestId,
    conversationId: conversation,
    messageId: message,
    teamId,
    tasks: [],
  }
  const connections = await originalTurnConnections(c, message)
  for (const employeeId of fields.employeeIds) {
    await requireDialogueAssignee(ctx, c, owner, teamId, employeeId, project)
    const task = await ctx.assignments.direct(
      c,
      owner,
      teamId,
      employeeId,
      fields.title,
      {
        kind: project ? 'project' : 'conversation',
        projectId: project,
        goal: fields.goal,
        criteria: fields.criteria,
      },
      fields.budget,
      undefined,
      undefined,
      connections,
    )
    await c.query(
      'INSERT INTO conversation_task_sources(task_id,workspace_id,request_id,digest,message_id)VALUES($1,$2,$3,$4,$5)',
      [task.taskId, owner.workspace.id, randomUUID(), digest, message],
    )
    result.tasks.push({ employeeId, taskId: task.taskId })
  }
  await c.query(
    'INSERT INTO conversation_task_batches(workspace_id,request_id,message_id,digest,receipt) VALUES($1,$2,$3,$4,$5)',
    [owner.workspace.id, requestId, message, digest, result],
  )
  return result
}

export function registerDialogueTaskBatches(ctx: Context) {
  const path = '/conversations/:id/messages/:message/task-batches'
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const conversation = params.id!,
      message = params.message!
    return ctx.database.transaction(async (c): Promise<DialogueTaskBatchTargets> => {
      const { archived } = await requireMessage(c, owner, conversation, message)
      const { teamId, revision, employees } = await readTargets(c, owner, conversation)
      return {
        conversationId: conversation,
        messageId: message,
        teamId,
        revision,
        employees: archived ? [] : employees,
      }
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = assignDialogueTaskBatch.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_conversation_assignment')
    return ctx.database.transaction((c) =>
      confirm(ctx, c, owner, params.id!, params.message!, input.data),
    )
  })
  ctx.http.route(ctx, 'GET', path + '/:requestId', async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return ctx.database.transaction(async (c) => {
      await requireMessage(c, owner, params.id!, params.message!)
      const saved = await receipt(c, owner, params.requestId!)
      if (
        !saved ||
        saved.receipt.conversationId !== params.id ||
        saved.receipt.messageId !== params.message
      )
        throw new HttpError(404, 'conversation_task_batch_not_found')
      return saved.receipt
    })
  })
}
