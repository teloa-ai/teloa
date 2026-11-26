import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  planBudget,
  unlimitedResources,
  type AssignmentBudget,
  type PlanBudget,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireTeam, type TeamScope } from '../teams/index.ts'

import { readMeter } from './metering.ts'
export { readMeter, type ResourceReservation } from './metering.ts'
export { assessResources, applyAutomaticResources, estimatedInputTokens } from './reservations.ts'

/** Only a currently held turn can attach a quota notice to its task or source message. */
export const waitingWorkQuotas = `SELECT id,workspace_id,task_id,created_at,
   jsonb_build_object('turnId',id,'scope',quota_scope,'measure',quota_measure) AS notice
   FROM work_turns WHERE status='queued' AND reason IN ('work_quota','resource_busy')
     AND quota_scope IS NOT NULL AND quota_measure IS NOT NULL`

export async function wakeBudgetWaiters(
  client: PoolClient,
  workspace: string,
  task?: string,
  plan?: string,
) {
  await client.query(
    `UPDATE auxiliary_jobs SET due_at=clock_timestamp() WHERE id IN(
     SELECT id FROM auxiliary_jobs WHERE workspace_id=$1 AND purpose='memory' AND subject->>'trigger'='daily' AND status='waiting'
       AND starts_with(reason,'model_quota_workspace_') AND due_at>clock_timestamp() FOR UPDATE SKIP LOCKED)`,
    [workspace],
  )
  await client.query(
    `INSERT INTO workflow_notifications(execution_id,kind)
     SELECT u.execution_id,'refresh' FROM work_turns u JOIN work_assignments a ON a.task_id=u.task_id
     WHERE u.workspace_id=$1 AND ($2::uuid IS NULL OR u.task_id=$2) AND ($3::uuid IS NULL OR a.plan_id=$3)
     AND u.status='queued' AND u.execution_id IS NOT NULL`,
    [workspace, task ?? null, plan ?? null],
  )
}

/** An assignment and its first model limit commit together. Further turns retain the owner's policy. */
export async function initializeWorkBudget(
  client: PoolClient,
  workspace: string,
  task: string,
  chosen?: AssignmentBudget,
) {
  const plan = (
    await client.query<{ plan_id: string | null }>(
      'SELECT plan_id FROM work_assignments WHERE task_id=$1',
      [task],
    )
  ).rows[0]!.plan_id
  let defaults: AssignmentBudget = { rounds: 4, autoCeiling: null }
  if (plan) {
    await client.query('INSERT INTO work_plan_budgets(plan_id)VALUES($1) ON CONFLICT DO NOTHING', [
      plan,
    ])
    defaults = (
      await client.query<{ assignment: AssignmentBudget }>(
        'SELECT assignment FROM work_plan_budgets WHERE plan_id=$1 FOR SHARE',
        [plan],
      )
    ).rows[0]!.assignment
  }
  const policy = { ...defaults, ...chosen }
  const created = await client.query(
    'INSERT INTO work_budgets(task_id,rounds,auto_ceiling,resources) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
    [task, policy.rounds, policy.autoCeiling, policy.resources ?? unlimitedResources],
  )
  if (created.rowCount)
    await client.query(
      `INSERT INTO work_budget_decisions(task_id,workspace_id,plan_id,kind,next_value,policy,actor)
     SELECT $1,id,$2,$3,$4,$5,CASE WHEN $6 THEN owner_id END FROM workspaces WHERE id=$7`,
      [
        task,
        plan,
        chosen ? 'assignment_owner' : 'assignment_default',
        policy.rounds,
        policy,
        !!chosen,
        workspace,
      ],
    )
}

const budgetColumns = 'rounds,auto_ceiling AS "autoCeiling",resources,assignment,version'
/** A user may lower a limit between slot reservation and a signed Node request. */
export async function reservationCurrent(
  client: PoolClient,
  taskId: string,
  workspace: string,
  versions: number[] | null,
) {
  const r = await client.query<{ current: boolean }>(
    `SELECT ARRAY[c.version,COALESCE(p.version,0),b.version]=$3::integer[] AS current FROM work_capacity c,work_assignments a
     JOIN work_budgets b ON b.task_id=a.task_id LEFT JOIN LATERAL (SELECT version FROM work_plan_budgets WHERE plan_id=a.plan_id FOR SHARE) p ON true
     WHERE c.workspace_id=$1 AND a.task_id=$2 FOR SHARE OF c,b`,
    [workspace, taskId, versions],
  )
  return r.rows[0]?.current === true
}
async function readPlanBudget(
  client: PoolClient,
  scope: TeamScope,
  teamId: string,
  planId: string,
  change?: PlanBudget,
) {
  await requireTeam(client, scope, teamId)
  const instance = await client.query(
    "SELECT id FROM team_resources WHERE team_id=$1 AND id::text=$2 AND kind='plan'",
    [teamId, planId],
  )
  if (!instance.rowCount) throw new HttpError(404, 'plan_not_found')
  await client.query('INSERT INTO work_plan_budgets(plan_id)VALUES($1) ON CONFLICT DO NOTHING', [
    planId,
  ])
  if (change) {
    const updated = await client.query(
      'UPDATE work_plan_budgets SET rounds=$3,auto_ceiling=$4,assignment=assignment || $5::jsonb,resources=COALESCE($6,resources),version=version+1 WHERE plan_id=$1 AND version=$2',
      [
        planId,
        change.expectedVersion,
        change.rounds,
        change.autoCeiling,
        change.assignment,
        change.resources ?? null,
      ],
    )
    if (!updated.rowCount) throw new HttpError(409, 'plan_budget_changed')
    await client.query(
      "INSERT INTO work_budget_decisions(workspace_id,plan_id,kind,next_value,policy,actor) VALUES($1,$2,'owner_plan',$3,$4,$5)",
      [scope.workspace.id, planId, change.rounds, change, scope.userId],
    )
    await wakeBudgetWaiters(client, scope.workspace.id, undefined, planId)
  }
  const policy = (
    await client.query('SELECT ' + budgetColumns + ' FROM work_plan_budgets WHERE plan_id=$1', [
      planId,
    ])
  ).rows[0]
  const usage = (
    await client.query(
      `SELECT count(*) FILTER(WHERE u.issued_at IS NOT NULL)::int AS issued,
      count(*) FILTER(WHERE u.status='ready' AND u.issued_at IS NULL)::int AS reserved
     FROM work_turns u JOIN work_assignments a ON a.task_id=u.task_id WHERE a.team_id=$1 AND a.plan_id=$2`,
      [teamId, planId],
    )
  ).rows[0]
  return {
    ...policy,
    ...usage,
    meter: await readMeter(client, { workspace: scope.workspace.id, plan: planId }),
  }
}

export const workQuotaPlugin = {
  inject: ['database', 'http', 'identity'],
  apply(ctx: Context) {
    const path = '/api/teams/:team/plans/:plan/budget'
    ctx.http.route(ctx, 'GET', path, async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((client) =>
        readPlanBudget(client, owner, params.team!, params.plan!),
      )
    })
    ctx.http.route(ctx, 'PUT', path, async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        parsed = planBudget.safeParse(await jsonBody(request))
      if (!parsed.success) throw new HttpError(422, 'invalid_plan_budget')
      return ctx.database.transaction((client) =>
        readPlanBudget(client, owner, params.team!, params.plan!, parsed.data),
      )
    })
  },
}
