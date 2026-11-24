import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  changeEmployeeStatus,
  type ChangeEmployeeStatus,
  type EmployeeLifecycle,
  type EmployeeStatusReceipt,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireFormalTeam, requireTeam, type TeamScope } from '../teams/index.ts'
import type { TeamAccess } from './store.ts'

const receiptFields = 'employee_id AS "employeeId",revision,status,reason,changed_at AS "changedAt"'
async function readEmployee(c: PoolClient, team: string, employee: string) {
  const row = (
    await c.query<Omit<EmployeeLifecycle, 'lastChange'>>(
      'SELECT id AS "employeeId",status,lifecycle_revision AS revision FROM team_employees WHERE id::text=$1 AND team_id=$2',
      [employee, team],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'employee_not_found')
  return row
}

async function change(
  c: PoolClient,
  access: TeamAccess,
  owner: TeamScope,
  team: string,
  employee: string,
  input: ChangeEmployeeStatus,
) {
  await requireFormalTeam(c, owner, team)
  // Preparation and the employee page serialize through the same resource before touching the employee.
  const resource = (
    await c.query<{ id: string }>(
      'SELECT r.id FROM team_employees e JOIN team_resources r ON r.id=e.resource_id WHERE e.id::text=$1 AND e.team_id=$2 FOR UPDATE OF r',
      [employee, team],
    )
  ).rows[0]
  if (!resource) throw new HttpError(404, 'employee_not_found')
  const status = input.action === 'pause' ? 'paused' : 'active'
  const previous = (
    await c.query<EmployeeStatusReceipt>(
      `SELECT ${receiptFields} FROM employee_lifecycle_requests WHERE employee_id=$1 AND request_id=$2 AND owner_id=$3`,
      [employee, input.requestId, owner.userId],
    )
  ).rows[0]
  if (previous) {
    if (
      previous.status !== status ||
      previous.reason !== input.reason ||
      previous.revision !== input.expectedRevision + 1
    )
      throw new HttpError(409, 'employee_lifecycle_request_changed')
    return previous
  }
  const current = await readEmployee(c, team, employee)
  if (current.status === 'retired') throw new HttpError(409, 'employee_retired')
  if (current.revision !== input.expectedRevision || current.status === status)
    throw new HttpError(409, 'employee_state_changed')
  await access.setEnabledIn(c, owner, team, resource.id, { enabled: status === 'active' })
  return (
    await c.query<EmployeeStatusReceipt>(
      `INSERT INTO employee_lifecycle_requests(employee_id,revision,request_id,owner_id,status,reason)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING ${receiptFields}`,
      [employee, current.revision + 1, input.requestId, owner.userId, status, input.reason],
    )
  ).rows[0]!
}

export function mountEmployeeLifecycle(ctx: Context, access: TeamAccess) {
  const path = '/api/teams/:team/employees/:employee/lifecycle'
  async function ownerOf(request: Parameters<typeof ctx.identity.require>[0], url: URL) {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return owner
  }
  ctx.http.route(ctx, 'GET', path, async ({ request, url, params }) => {
    const owner = await ownerOf(request, url),
      team = params.team!,
      employee = params.employee!
    return ctx.database.transaction(async (c) => {
      await requireTeam(c, owner, team)
      const current = await readEmployee(c, team, employee)
      const lastChange =
        (
          await c.query<EmployeeStatusReceipt>(
            `SELECT ${receiptFields} FROM employee_lifecycle_requests WHERE employee_id=$1 AND revision=$2 AND owner_id=$3`,
            [employee, current.revision, owner.userId],
          )
        ).rows[0] ?? null
      return { ...current, lastChange } satisfies EmployeeLifecycle
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, url, params }) => {
    const owner = await ownerOf(request, url),
      input = changeEmployeeStatus.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_employee_lifecycle')
    return ctx.database.transaction((c) =>
      change(c, access, owner, params.team!, params.employee!, input.data),
    )
  })
}
