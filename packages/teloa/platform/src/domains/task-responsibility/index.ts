import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  changeTaskResponsibility,
  taskCommandInputJson,
  type AssignmentSummary,
  type ChangeTaskResponsibility,
  type ReviewMethod,
  type TaskAssigneeReceipt,
  type TaskResponsibility,
  type TaskSuccessor,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireEmployeeIntake, type TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { retireTurns } from '../work-queue/index.ts'
import { registerTaskReceipt } from '../deliveries/index.ts'

/** Node turns and external writes retain the identity under which they were admitted. */
async function current(c: PoolClient, task: AssignmentSummary) {
  const { rows } = await c.query<{
    revision: number
    updated: string
    employeeName: string | null
    priorReviewer: ReviewMethod | null
    unsettled: boolean
    needsSuccessor: boolean
    departureReason: string | null
  }>(
    `SELECT a.responsibility_revision AS revision,t.updated_at::text AS updated,
    p.name AS "employeeName",EXISTS(SELECT 1 FROM workbench_attention notice WHERE notice.source_kind='task-assignee' AND notice.source_id=t.id) AS "needsSuccessor",
    COALESCE((SELECT reason FROM employee_retirements er WHERE er.employee_id=p.id AND er.request_id=p.retirement_request),
      (SELECT why.reason FROM employee_lifecycle_requests why WHERE why.employee_id=p.id AND why.revision=p.lifecycle_revision AND why.status='paused')) AS "departureReason",a.reviewer_before_takeover AS "priorReviewer",
    (EXISTS(SELECT 1 FROM work_turns u LEFT JOIN executions x ON x.id=u.execution_id WHERE u.task_id=t.id
        AND (u.status='received' OR (u.issued_at IS NOT NULL AND (u.finished_at IS NULL OR x.state='needs-review'))))
     OR EXISTS(SELECT 1 FROM work_action_calls call JOIN work_operations op ON op.id=call.operation_id
        WHERE call.task_id=t.id AND op.state IN('waiting','ready','issued','unverified'))
     OR EXISTS(SELECT 1 FROM work_handoff_holds h WHERE h.source_task=t.id)) AS unsettled
    FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id LEFT JOIN team_employees p ON p.id=a.employee_id
    WHERE t.id=$1`,
    [task.taskId],
  )
  const row = rows[0]!
  const expected = sha256(
    canonicalJson([
      task.taskId,
      row.updated,
      row.revision,
      task.employeeId,
      task.ownerHandles,
      task.reviewer,
      task.state,
    ]),
  )
  let reason: TaskResponsibility['reason'] = null
  if (task.state === 'completed' || task.state === 'cancelled') reason = 'closed'
  else if (!task.employeeId || task.brief?.kind === 'external' || task.brief?.kind === 'handoff')
    reason = 'scope'
  else if (row.unsettled) reason = 'reconcile'
  return { ...row, expected, reason }
}

async function choices(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  task: AssignmentSummary,
  reviewer: ReviewMethod,
) {
  let allowed: string[] | null = null
  if (task.factId) {
    const fact = await ctx.businessRecords.fact(c, owner, task.teamId, task.factId)
    allowed = (
      await ctx.recordVisibility.assignees(c, owner, task.teamId, fact.recordTypeId, fact.sourceId)
    )
      .filter((person) => person.available)
      .map((person) => person.id)
  }
  // A designated reviewer becoming the author would silently grant self-review.
  const reviewerOnly =
    reviewer.kind === 'employee' && reviewer.employeeId !== task.employeeId
      ? reviewer.employeeId
      : null
  return (
    await c.query<TaskSuccessor>(
      `SELECT e.id AS "employeeId",e.name,e.profile_revision AS "profileRevision",e.lifecycle_revision AS "lifecycleRevision"
     FROM team_employees e WHERE e.team_id=$1 AND e.status='active' AND e.retirement_request IS NULL
       AND e.id IS DISTINCT FROM $2::uuid AND e.id IS DISTINCT FROM $3::uuid
       AND ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM project_members m WHERE m.project_id=$4 AND m.employee_id=e.id))
       AND ($5::uuid[] IS NULL OR e.id=ANY($5::uuid[])) ORDER BY e.name,e.id`,
      [
        task.teamId,
        task.ownerHandles ? null : task.employeeId,
        reviewerOnly,
        task.brief?.projectId ?? null,
        allowed,
      ],
    )
  ).rows
}

async function read(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  task: AssignmentSummary,
  before: number | null,
): Promise<TaskResponsibility> {
  const value = await current(c, task)
  const rows = (
    await c.query<{ receipt: TaskAssigneeReceipt }>(
      'SELECT receipt FROM work_assignee_changes WHERE task_id=$1 AND ($2::integer IS NULL OR revision<$2) ORDER BY revision DESC LIMIT 26',
      [task.taskId, before],
    )
  ).rows
  const history = rows.slice(0, 25).map((row) => row.receipt)
  return {
    expected: value.expected,
    ownerHandles: task.ownerHandles,
    employeeId: task.employeeId,
    employeeName: value.employeeName,
    needsSuccessor: value.needsSuccessor,
    departureReason: value.needsSuccessor ? value.departureReason : null,
    canChange: value.reason === null,
    reason: value.reason,
    candidates: value.reason
      ? []
      : await choices(
          ctx,
          c,
          owner,
          task,
          task.ownerHandles ? (value.priorReviewer ?? task.reviewer) : task.reviewer,
        ),
    history,
    nextBefore: rows.length > 25 ? history.at(-1)!.revision : null,
  }
}

async function change(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  task: AssignmentSummary,
  input: ChangeTaskResponsibility,
) {
  const { taskId, teamId } = task
  const digest = sha256(
    taskCommandInputJson('responsibility', { kind: 'owner', id: owner.userId }, taskId, input),
  )
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':task-assignee:' + input.requestId,
  ])
  const prior = (
    await c.query<{ input_digest: string; receipt: TaskAssigneeReceipt }>(
      'SELECT input_digest,receipt FROM work_assignee_changes WHERE workspace_id=$1 AND request_id=$2',
      [owner.workspace.id, input.requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.input_digest !== digest) throw new HttpError(409, 'assignee_request_changed')
    return prior.receipt
  }
  const value = await current(c, task)
  if (value.expected !== input.expected) throw new HttpError(409, 'task_changed')
  if (value.reason)
    throw new HttpError(
      409,
      value.reason === 'reconcile' ? 'turn_needs_reconciliation' : 'task_owner_change_unavailable',
    )
  const oldEmployee = task.ownerHandles ? null : task.employeeId
  let next: string | null = null
  let nextName: string | null = null
  let state = task.state
  if (input.target.kind === 'owner') {
    if (task.ownerHandles) throw new HttpError(409, 'task_owner_unchanged')
    state = (
      await ctx.workDeliveries.apply(
        c,
        owner,
        teamId,
        taskId,
        { kind: 'owner', id: owner.userId },
        { action: 'take-over', requestId: input.requestId },
      )
    ).state
  } else {
    const target = input.target
    next = target.employeeId
    await requireEmployeeIntake(c, owner, teamId, next)
    const reviewer = task.ownerHandles ? (value.priorReviewer ?? task.reviewer) : task.reviewer
    const options = await choices(ctx, c, owner, task, reviewer)
    const candidate = options.find((row) => row.employeeId === next)
    if (
      !candidate ||
      candidate.profileRevision !== target.profileRevision ||
      candidate.lifecycleRevision !== target.lifecycleRevision
    )
      throw new HttpError(409, 'successor_changed')
    nextName = candidate.name
    if (task.brief?.projectId)
      await ctx.projectAssignments.requireMember(c, owner, task.brief.projectId, next, teamId)
    if (task.factId) {
      const fact = await ctx.businessRecords.fact(c, owner, teamId, task.factId)
      await ctx.recordVisibility.require(c, owner, teamId, next, fact.recordTypeId, fact.sourceId)
    }
    await ctx.teamAccess.employeeAccounts(c, owner, teamId, next)
    await retireTurns(c, taskId, 'submit', 'responsibility_transferred')
    await c.query(
      'UPDATE work_assignments SET employee_id=$2,owner_handles=false,reviewer=$3 WHERE task_id=$1',
      [taskId, next, reviewer],
    )
    // Keep submitted reports with their designated reviewer. The owner resumes unfinished work explicitly.
    if (state === 'pending' || state === 'running') state = 'paused'
    await c.query('UPDATE work_tasks SET state=$2,updated_at=clock_timestamp() WHERE id=$1', [
      taskId,
      state,
    ])
  }
  const stamp = (
    await c.query<{ revision: number; at: Date }>(
      'SELECT responsibility_revision AS revision,clock_timestamp() AS at FROM work_assignments WHERE task_id=$1',
      [taskId],
    )
  ).rows[0]!
  const receipt: TaskAssigneeReceipt = {
    taskId,
    previousEmployeeId: oldEmployee,
    previousEmployeeName: oldEmployee ? value.employeeName : null,
    employeeId: next,
    employeeName: nextName,
    revision: stamp.revision,
    state,
    note: input.note,
    changedAt: stamp.at.toISOString(),
  }
  await c.query(
    'INSERT INTO work_assignee_changes(workspace_id,request_id,task_id,owner_id,revision,input_digest,receipt)VALUES($1,$2,$3,$4,$5,$6,$7)',
    [owner.workspace.id, input.requestId, taskId, owner.userId, receipt.revision, digest, receipt],
  )
  if (next !== null) await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return receipt
}

export const taskResponsibilityPlugin = {
  inject: [
    'http',
    'database',
    'identity',
    'workDeliveries',
    'businessRecords',
    'recordVisibility',
    'teamAccess',
    'projectAssignments',
  ],
  apply(ctx: Context) {
    const path = '/api/teams/:team/assignments/:task/responsibility'
    registerTaskReceipt(
      ctx,
      ctx.workDeliveries,
      path,
      'responsibility',
      async (client, owner, _team, task, requestId) => {
        const saved = await client.query<{ proof: string; result: TaskAssigneeReceipt }>(
          `SELECT input_digest AS proof, receipt AS result FROM work_assignee_changes
         WHERE workspace_id=$1 AND owner_id=$2 AND task_id=$3 AND request_id=$4`,
          [owner.workspace.id, owner.userId, task, requestId],
        )
        return saved.rows[0]
      },
    )
    ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const cursor = url.searchParams.get('before')
      if (cursor !== null && !/^[1-9]\d{0,8}$/.test(cursor))
        throw new HttpError(400, 'invalid_history_position')
      return ctx.database.transaction(async (c) =>
        read(
          ctx,
          c,
          owner,
          await ctx.workDeliveries.task(c, owner, params.team!, params.task!, null),
          cursor === null ? null : Number(cursor),
        ),
      )
    })
    ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = changeTaskResponsibility.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_task_owner_change')
      return ctx.database.transaction(async (c) =>
        change(
          ctx,
          c,
          owner,
          await ctx.workDeliveries.task(c, owner, params.team!, params.task!, null, true),
          input.data,
        ),
      )
    })
  },
}
