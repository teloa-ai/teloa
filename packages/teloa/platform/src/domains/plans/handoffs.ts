import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { handOffPlan, type HandOffPlan, type PlanHandoffReceipt } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { requireFormalTeam, requireTeam, type TeamScope } from '../teams/index.ts'

const receipt = `plan_id AS "planId",revision,previous_employee AS "previousEmployeeId",employee_id AS "employeeId",note,changed_at AS "changedAt"`
async function requirePlan(c: PoolClient, team: string, plan: string, lock = false) {
  const item = (
    await c.query<{ enabled: boolean }>(
      "SELECT enabled FROM team_resources WHERE id::text=$1 AND team_id=$2 AND kind='plan'" +
        (lock ? ' FOR UPDATE' : ''),
      [plan, team],
    )
  ).rows[0]
  if (!item) throw new HttpError(404, 'plan_not_found')
  return item
}
async function saveHandoff(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  plan: string,
  input: HandOffPlan,
) {
  await requireFormalTeam(c, owner, team)
  const resource = await requirePlan(c, team, plan, true)
  const prior = (
    await c.query<PlanHandoffReceipt>(
      `SELECT ${receipt} FROM work_plan_handoffs WHERE plan_id=$1 AND request_id=$2 AND owner_id=$3`,
      [plan, input.requestId, owner.userId],
    )
  ).rows[0]
  if (prior) {
    if (
      prior.revision !== input.expectedRevision + 1 ||
      prior.employeeId !== input.employeeId ||
      prior.note !== input.note
    )
      throw new HttpError(409, 'plan_handoff_request_changed')
    return prior
  }
  const current = (
    await c.query<{ employee_id: string | null; revision: number }>(
      'SELECT employee_id,revision FROM team_plan_assignees WHERE plan_id=$1 AND team_id=$2',
      [plan, team],
    )
  ).rows[0]
  if (!current?.employee_id) throw new HttpError(409, 'plan_employee_missing')
  if (current.revision !== input.expectedRevision) throw new HttpError(409, 'plan_assignee_changed')
  if (current.employee_id === input.employeeId) throw new HttpError(409, 'plan_assignee_unchanged')
  const next = (
    await c.query<{ status: string }>(
      'SELECT status FROM team_employees WHERE id=$1 AND team_id=$2 AND retirement_request IS NULL FOR SHARE',
      [input.employeeId, team],
    )
  ).rows[0]
  if (!next) throw new HttpError(404, 'employee_not_found')
  if (next.status !== 'active') throw new HttpError(409, 'employee_unavailable')
  const saved = (
    await c.query<PlanHandoffReceipt>(
      `INSERT INTO work_plan_handoffs(plan_id,revision,request_id,owner_id,previous_employee,employee_id,note)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${receipt}`,
      [
        plan,
        current.revision + 1,
        input.requestId,
        owner.userId,
        current.employee_id,
        input.employeeId,
        input.note,
      ],
    )
  ).rows[0]!
  if (resource.enabled) await ctx.teamAccess.setEnabledIn(c, owner, team, plan, { enabled: false })
  else await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return saved
}
export function mountPlanHandoffs(ctx: Context, path: string) {
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url),
      input = handOffPlan.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_plan_handoff')
    return ctx.database.transaction((c) =>
      saveHandoff(ctx, c, owner, params.team!, params.plan!, input.data),
    )
  })
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url),
      team = params.team!,
      plan = params.plan!,
      before = url.searchParams.get('before')
    if (before !== null && (!/^[1-9]\d{0,9}$/.test(before) || Number(before) > 2147483647))
      throw new HttpError(400, 'invalid_plan_handoff_cursor')
    return ctx.database.transaction(async (c) => {
      await requireTeam(c, owner, team)
      await requirePlan(c, team, plan)
      const rows = (
        await c.query<PlanHandoffReceipt>(
          `SELECT ${receipt} FROM work_plan_handoffs WHERE plan_id=$1 AND ($2::int IS NULL OR revision<$2) ORDER BY revision DESC LIMIT 21`,
          [plan, before],
        )
      ).rows
      const items = rows.slice(0, 20)
      return { items, nextBefore: rows.length > 20 ? items.at(-1)!.revision : null }
    })
  })
}
