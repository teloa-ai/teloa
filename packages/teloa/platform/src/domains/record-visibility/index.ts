import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { changeEntryGrant, recordAccessGrant, type RecordAccessGrant } from '@teloa/protocol'
import { requireTeam, type TeamScope } from '../teams/index.ts'
import type { Database } from '../storage/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

import { allowedEntryGrants, decideEntryGrant, entryGrants } from './entry-grants.ts'

/** Query bindings are team, record type and employee. The visible record is aliased as r. */
export const recordScopePredicate = `($3::uuid IS NULL OR EXISTS (SELECT 1 FROM business_record_grants g WHERE g.employee_id=$3 AND g.team_id=$1 AND g.record_type_id=$2 AND (g.source_id IS NULL OR g.source_id=r.source_id) AND g.revoked_at IS NULL))`

export class RecordVisibility {
  readonly entryGrants = entryGrants
  readonly allowedEntryGrants = allowedEntryGrants
  private readonly db: Database
  constructor(db: Database) {
    this.db = db
  }
  async actor(client: PoolClient, owner: TeamScope, team: string, employee: string | null) {
    await requireTeam(client, owner, team)
    if (
      employee !== null &&
      !(
        await client.query('SELECT 1 FROM team_employees WHERE team_id=$1 AND id::text=$2', [
          team,
          employee,
        ])
      ).rowCount
    )
      throw new HttpError(404, 'employee_not_found')
  }
  async localRecordReads(
    client: PoolClient,
    team: string,
    employee: string,
    issued: string[] | null = null,
  ) {
    return (
      await client.query<{ id: string; recordTypeId: string }>(
        `SELECT id,record_type_id AS "recordTypeId" FROM business_record_grants
       WHERE team_id=$1 AND employee_id=$2 AND source_id IS NULL AND revoked_at IS NULL
       AND ($3::uuid[] IS NULL OR id=ANY($3)) ORDER BY id FOR SHARE`,
        [team, employee, issued],
      )
    ).rows
  }
  async require(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    employee: string | null,
    type: string,
    source: string | null,
    includeEvidence = false,
  ) {
    await this.actor(client, owner, team, employee)
    if (employee === null) return
    const available = await client.query(
      'SELECT 1 FROM business_record_grants WHERE team_id=$1 AND employee_id=$2 AND record_type_id=$3 AND (source_id IS NULL OR source_id=$4) AND (NOT $5::boolean OR evidence) AND revoked_at IS NULL FOR SHARE',
      [team, employee, type, source, includeEvidence],
    )
    if (!available.rowCount) throw new HttpError(404, 'record_not_visible')
  }
  async assignees(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    type: string,
    source: string | null,
  ) {
    await requireTeam(client, owner, team)
    return (
      await client.query<{ resource_id: string; id: string; name: string; available: boolean }>(
        `SELECT e.resource_id,e.id,e.name,
      e.status='active' AND e.retirement_request IS NULL AND EXISTS(SELECT 1 FROM business_record_grants g WHERE g.employee_id=e.id AND g.team_id=e.team_id AND g.record_type_id=$2 AND (g.source_id IS NULL OR g.source_id=$3) AND g.revoked_at IS NULL) AS available
      FROM team_employees e WHERE e.team_id=$1 ORDER BY e.name,e.id`,
        [team, type, source],
      )
    ).rows
  }
  async grant(owner: TeamScope, team: string, employee: string, input: RecordAccessGrant) {
    return this.db.transaction(async (client) => {
      await this.actor(client, owner, team, employee)
      const type = await client.query(
        "SELECT 1 FROM team_resources WHERE id=$1 AND team_id=$2 AND kind='record-type'",
        [input.recordTypeId, team],
      )
      if (!type.rowCount) throw new HttpError(404, 'record_type_missing')
      if (input.sourceId) {
        const source = await client.query(
          'SELECT 1 FROM business_sources s JOIN business_sync_rules r ON r.source_id=s.id WHERE s.id=$1 AND s.team_id=$2 AND r.record_type_id=$3',
          [input.sourceId, team, input.recordTypeId],
        )
        if (!source.rowCount) throw new HttpError(404, 'source_rule_not_found')
      }
      const result = await client.query<{ id: string }>(
        `INSERT INTO business_record_grants(id,team_id,employee_id,record_type_id,source_id,evidence) VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT(employee_id,record_type_id,source_id) WHERE revoked_at IS NULL DO UPDATE SET evidence=EXCLUDED.evidence RETURNING id`,
        [randomUUID(), team, employee, input.recordTypeId, input.sourceId, input.evidence],
      )
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
      return { id: result.rows[0]!.id, ...input }
    })
  }
  async list(owner: TeamScope, team: string, employee: string) {
    return this.db.transaction(async (client) => {
      await this.actor(client, owner, team, employee)
      return (
        await client.query(
          'SELECT id,record_type_id AS "recordTypeId",source_id AS "sourceId",evidence FROM business_record_grants WHERE team_id=$1 AND employee_id=$2 AND revoked_at IS NULL ORDER BY created_at,id',
          [team, employee],
        )
      ).rows
    })
  }
  async revoke(owner: TeamScope, team: string, employee: string, id: string) {
    return this.db.transaction(async (client) => {
      await this.actor(client, owner, team, employee)
      const result = await client.query(
        'UPDATE business_record_grants SET revoked_at=COALESCE(revoked_at,now()) WHERE id::text=$1 AND team_id=$2 AND employee_id=$3',
        [id, team, employee],
      )
      if (!result.rowCount) throw new HttpError(404, 'record_grant_missing')
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
      return { revoked: true }
    })
  }
}
declare module 'cordis' {
  interface Context {
    recordVisibility: RecordVisibility
  }
}
export const visibilityPlugin = {
  inject: ['database', 'identity', 'http'],
  apply(ctx: Context) {
    const access = new RecordVisibility(ctx.database)
    ctx.set('recordVisibility', access)
    const entryPath = '/api/teams/:team/employees/:employee/record-entry-grants'
    ctx.http.route(ctx, 'GET', entryPath, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      return ctx.database.transaction(async (client) => {
        await access.actor(client, owner, params.team!, params.employee!)
        return { grants: await entryGrants(client, params.team!, params.employee!) }
      })
    })
    ctx.http.route(ctx, 'PUT', entryPath + '/:type', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const parsed = changeEntryGrant.safeParse(await jsonBody(request))
      if (!parsed.success) throw new HttpError(422, 'invalid_entry_grant')
      return ctx.database.transaction((client) =>
        decideEntryGrant(client, owner, params.team!, params.employee!, params.type!, parsed.data),
      )
    })
    const path = '/api/teams/:team/employees/:employee/record-grants'
    ctx.http.route(ctx, 'GET', path, async ({ request, params }) => ({
      grants: await access.list(
        await ctx.identity.require(request),
        params.team!,
        params.employee!,
      ),
    }))
    ctx.http.route(ctx, 'POST', path, async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        data = recordAccessGrant.safeParse(await jsonBody(request))
      if (!data.success) throw new HttpError(422, 'invalid_record_grant')
      return access.grant(owner, params.team!, params.employee!, data.data)
    })
    ctx.http.route(ctx, 'DELETE', path + '/:grant', async ({ request, params }) =>
      access.revoke(
        await ctx.identity.require(request),
        params.team!,
        params.employee!,
        params.grant!,
      ),
    )
  },
}
