import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  retireEmployee,
  type RetireEmployee,
  type EmployeeRetirement,
  type EmployeeRetirementReview,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { retirementImpact } from './retirement-impact.ts'
import type { TeamAccess } from './store.ts'

const retirementFields =
  'request_id AS "requestId",expected_revision AS "expectedRevision",confirmed_name AS "confirmName",reason,requested_at AS "requestedAt",completed_at AS "completedAt"'

async function review(
  c: PoolClient,
  team: string,
  employee: string,
): Promise<EmployeeRetirementReview> {
  const person = (
    await c.query<Pick<EmployeeRetirementReview, 'employeeId' | 'revision' | 'status' | 'name'>>(
      'SELECT id AS "employeeId",name,status,lifecycle_revision AS revision FROM team_employees WHERE team_id=$1 AND id::text=$2 FOR SHARE',
      [team, employee],
    )
  ).rows[0]
  if (!person) throw new HttpError(404, 'employee_not_found')
  const saved = (
    await c.query<EmployeeRetirement>(
      `SELECT ${retirementFields} FROM employee_retirements WHERE employee_id=$1`,
      [employee],
    )
  ).rows[0]
  return { ...person, retirement: saved ?? null, impact: await retirementImpact(c, team, employee) }
}

async function settle(
  ctx: Context,
  access: TeamAccess,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
  input: RetireEmployee | string,
) {
  await requireFormalTeam(c, owner, team)
  // All status entry points lock the adopted resource before its employee.
  const resource = (
    await c.query<{ id: string }>(
      'SELECT r.id FROM team_employees e JOIN team_resources r ON r.id=e.resource_id WHERE e.id::text=$1 AND e.team_id=$2 FOR UPDATE OF r',
      [employee, team],
    )
  ).rows[0]
  if (!resource) throw new HttpError(404, 'employee_not_found')
  await c.query('SELECT id FROM team_employees WHERE id=$1 FOR UPDATE', [employee])
  const before = await review(c, team, employee)
  const request = before.retirement
  if (typeof input === 'string') {
    if (!request || request.requestId !== input) throw new HttpError(404, 'retirement_not_found')
  } else if (request) {
    if (
      request.requestId !== input.requestId ||
      request.expectedRevision !== input.expectedRevision ||
      request.confirmName !== input.confirmName ||
      request.reason !== input.reason
    )
      throw new HttpError(409, 'employee_retirement_request_changed')
  } else {
    if (
      before.status === 'retired' ||
      before.name !== input.confirmName ||
      before.revision !== input.expectedRevision
    )
      throw new HttpError(409, 'employee_state_changed')
    await c.query(
      `INSERT INTO employee_retirements(employee_id,request_id,owner_id,expected_revision,confirmed_name,reason)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [
        employee,
        input.requestId,
        owner.userId,
        input.expectedRevision,
        input.confirmName,
        input.reason,
      ],
    )
    await c.query(
      'UPDATE team_employees SET retirement_request=$2,lifecycle_revision=lifecycle_revision+1 WHERE id=$1',
      [employee, input.requestId],
    )
    await ctx.parallel('employee-paused', c, owner, employee)
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'conversationDirectoryChanged' })
  }
  if (request?.completedAt) return before
  const { tasks, plans, reviews, executions } = before.impact
  if (tasks || plans || reviews || executions) {
    await c.query(
      'UPDATE employee_retirements SET checked_at=clock_timestamp() WHERE employee_id=$1',
      [employee],
    )
  } else {
    // Stop the original resource and close its enabled period in the same transaction as the receipt.
    const revision = before.revision + (request ? 1 : 2)
    await access.setEnabledIn(c, owner, team, resource.id, { enabled: false })
    await c.query("UPDATE team_employees SET status='retired',lifecycle_revision=$2 WHERE id=$1", [
      employee,
      revision,
    ])
    await c.query(
      'UPDATE employee_retirements SET completed_at=clock_timestamp(),checked_at=clock_timestamp() WHERE employee_id=$1',
      [employee],
    )
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'conversationDirectoryChanged' })
  }
  return review(c, team, employee)
}

export function mountEmployeeRetirement(ctx: Context, access: TeamAccess) {
  const path = '/api/teams/:team/employees/:employee/retirement'
  async function ownerOf(request: Parameters<typeof ctx.identity.require>[0], url: URL) {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return owner
  }
  ctx.http.route(ctx, 'GET', path, async ({ request, url, params }) => {
    const owner = await ownerOf(request, url)
    return ctx.database.transaction(async (c) => {
      await requireFormalTeam(c, owner, params.team!)
      return review(c, params.team!, params.employee!)
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, url, params }) => {
    const owner = await ownerOf(request, url),
      input = retireEmployee.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_employee_retirement')
    return ctx.database.transaction((c) =>
      settle(ctx, access, c, owner, params.team!, params.employee!, input.data),
    )
  })
  ctx.http.route(ctx, 'POST', path + '/:id/check', async ({ request, url, params }) => {
    const owner = await ownerOf(request, url)
    return ctx.database.transaction((c) =>
      settle(ctx, access, c, owner, params.team!, params.employee!, params.id!),
    )
  })
  let checking: Promise<void> | undefined
  async function checkPending() {
    const { rows } = await ctx.database.pool.query<{
      employee: string
      team: string
      workspace: string
      owner: string
      id: string
    }>(
      `SELECT r.employee_id AS employee,e.team_id AS team,t.workspace_id AS workspace,r.owner_id AS owner,r.request_id AS id
         FROM employee_retirements r JOIN team_employees e ON e.id=r.employee_id JOIN teams t ON t.id=e.team_id
         WHERE r.completed_at IS NULL AND r.checked_at < clock_timestamp()-interval '5 seconds'
         ORDER BY r.checked_at,r.employee_id LIMIT 16`,
    )
    for (const row of rows)
      await ctx.database.transaction((c) =>
        settle(
          ctx,
          access,
          c,
          { userId: row.owner, workspace: { id: row.workspace } },
          row.team,
          row.employee,
          row.id,
        ),
      )
  }
  const clock = setInterval(() => {
    if (!ctx.database.ready) return
    checking ??= checkPending()
      .catch((error) =>
        ctx.logger.warn(
          'Employee retirement check failed: %s',
          error instanceof Error ? error.message : error,
        ),
      )
      .finally(() => {
        checking = undefined
      })
  }, 5000)
  clock.unref()
  ctx.on('dispose', async () => {
    clearInterval(clock)
    await checking
  })
}
