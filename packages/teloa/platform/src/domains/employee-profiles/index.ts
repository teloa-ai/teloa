import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  saveEmployeeProfile,
  type EmployeeProfile,
  type EmployeeProfileHistory,
  type SaveEmployeeProfile,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

export type EmployeeWorkProfile = {
  id: string
  name: string
  team: string
  duties: string
  scope: string
  needsModel: boolean
}
export class EmployeeProfiles {
  async forWork(c: PoolClient, owner: TeamScope, team: string, employee: string) {
    const row = (
      await c.query<{ role: EmployeeWorkProfile }>(
        `SELECT p.role FROM employee_work_roles p JOIN workspaces w ON w.id=p.workspace_id
       WHERE p.id=$1 AND p.team_id=$2 AND w.id=$3 AND w.owner_id=$4`,
        [employee, team, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'employee_not_found')
    return row.role
  }
  async get(c: PoolClient, owner: TeamScope, team: string, employee: string) {
    const row = (
      await c.query<EmployeeProfile>(
        `SELECT p.id AS "employeeId",p.team_id AS "teamId",p.profile_revision AS revision,p.name,
       p.definition->>'duties' AS duties,p.definition->>'scope' AS scope,p.avatar_key AS "avatarKey",p.template
       FROM current_employee_profiles p JOIN visible_teams t ON t.id=p.team_id JOIN workspaces w ON w.id=t.workspace_id
       WHERE p.id::text=$1 AND p.team_id::text=$2 AND w.id=$3 AND w.owner_id=$4`,
        [employee, team, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'employee_not_found')
    return row
  }
  async history(
    c: PoolClient,
    owner: TeamScope,
    team: string,
    employee: string,
    before: number | null,
  ): Promise<EmployeeProfileHistory> {
    await this.get(c, owner, team, employee)
    const editions = (
      await c.query<EmployeeProfileHistory['items'][number]>(
        `SELECT revision,name,duties,scope,avatar_key AS "avatarKey",changed_at AS "changedAt" FROM (
       SELECT revision,name,duties,scope,avatar_key,changed_at FROM employee_profile_editions WHERE employee_id=$1
       UNION ALL SELECT 0,v.definition->>'title',v.definition#>>'{definition,duties}',v.definition#>>'{definition,scope}',NULL,NULL
       FROM team_employees e JOIN team_resources r ON r.id=e.resource_id JOIN team_versions v ON v.id=r.version_id WHERE e.id=$1
       ) editions WHERE $2::integer IS NULL OR revision<$2 ORDER BY revision DESC LIMIT 21`,
        [employee, before],
      )
    ).rows
    const items = editions.slice(0, 20)
    return { items, nextBefore: editions.length > 20 ? items[19]!.revision : null }
  }
  async save(
    c: PoolClient,
    owner: TeamScope,
    team: string,
    employee: string,
    input: SaveEmployeeProfile,
  ) {
    const row = (
      await c.query<{ revision: number; example: boolean; status: string }>(
        `SELECT e.profile_revision AS revision,e.status,t.is_example AS example
       FROM team_employees e JOIN visible_teams t ON t.id=e.team_id JOIN workspaces w ON w.id=t.workspace_id
       WHERE e.id::text=$1 AND t.id::text=$2 AND w.id=$3 AND w.owner_id=$4 FOR SHARE OF t FOR UPDATE OF e`,
        [employee, team, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'employee_not_found')
    if (row.example) throw new HttpError(409, 'formal_team_required')
    const signature = sha256(canonicalJson(input))
    const prior = (
      await c.query<{ revision: number; input_digest: string }>(
        'SELECT revision,input_digest FROM employee_profile_requests WHERE employee_id=$1 AND request_id=$2',
        [employee, input.requestId],
      )
    ).rows[0]
    if (prior) {
      if (prior.input_digest !== signature)
        throw new HttpError(409, 'employee_profile_request_changed')
      return { revision: prior.revision }
    }
    if (row.status === 'retired') throw new HttpError(409, 'employee_unavailable')
    if (row.revision !== input.expectedRevision)
      throw new HttpError(409, 'employee_profile_changed')
    const before = await this.get(c, owner, team, employee)
    const changesRole = before.duties !== input.duties || before.scope !== input.scope
    let revision = row.revision
    if (changesRole || before.name !== input.name || before.avatarKey !== input.avatarKey) {
      revision++
      const edition = await c.query<{ id: string }>(
        'INSERT INTO employee_profile_editions(employee_id,revision,name,duties,scope,avatar_key) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
        [employee, revision, input.name, input.duties, input.scope, input.avatarKey],
      )
      await c.query(
        'UPDATE team_employees SET name=$2,profile_revision=$3,role_version_id=CASE WHEN $4 THEN $5 ELSE role_version_id END WHERE id=$1',
        [employee, input.name, revision, changesRole, edition.rows[0]!.id],
      )
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'conversationDirectoryChanged' })
    }
    await c.query(
      'INSERT INTO employee_profile_requests(employee_id,request_id,input_digest,revision) VALUES($1,$2,$3,$4)',
      [employee, input.requestId, signature, revision],
    )
    return { revision }
  }
}
declare module 'cordis' {
  interface Context {
    employeeProfiles: EmployeeProfiles
  }
}
export const employeeProfilesPlugin = {
  name: 'employee-profiles',
  inject: ['database', 'http', 'identity'],
  apply(ctx: Context) {
    const profiles = new EmployeeProfiles()
    ctx.set('employeeProfiles', profiles)
    const path = '/api/teams/:team/employees/:employee/profile'
    const ownerSession = async (request: Parameters<typeof ctx.identity.require>[0], url: URL) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      return owner
    }
    ctx.http.route(ctx, 'GET', path, async ({ request, url, params }) => {
      const owner = await ownerSession(request, url)
      return ctx.database.transaction((c) => profiles.get(c, owner, params.team!, params.employee!))
    })
    ctx.http.route(ctx, 'GET', path + '/history', async ({ request, url, params }) => {
      const owner = await ownerSession(request, url)
      const raw = url.searchParams.get('before')
      if (raw !== null && (!/^[1-9]\d{0,9}$/.test(raw) || Number(raw) > 2147483647))
        throw new HttpError(400, 'invalid_revision')
      return ctx.database.transaction((c) =>
        profiles.history(
          c,
          owner,
          params.team!,
          params.employee!,
          raw === null ? null : Number(raw),
        ),
      )
    })
    ctx.http.route(ctx, 'PUT', path, async ({ request, url, params }) => {
      const owner = await ownerSession(request, url)
      const input = saveEmployeeProfile.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_employee_profile')
      return ctx.database.transaction((c) =>
        profiles.save(c, owner, params.team!, params.employee!, input.data),
      )
    })
  },
}
