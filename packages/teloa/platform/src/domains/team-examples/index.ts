import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { openExampleRequest, type ExamplePackageRef, type TeamExampleInfo } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

export class TeamExamples {
  private readonly ctx: Context
  constructor(ctx: Context) {
    this.ctx = ctx
  }
  private async receipt(client: PoolClient, owner: TeamScope, team: string) {
    const row = (
      await client.query<TeamExampleInfo & { removed: boolean }>(
        `SELECT e.team_id AS "teamId",e.dashboard_id AS "dashboardId",
      e.example_digest AS "exampleDigest",e.removed_at IS NOT NULL AS removed,jsonb_build_object('source',e.package_source,'key',e.package_key,
      'version',e.version,'digest',e.package_digest) AS package FROM team_examples e JOIN workspaces w ON w.id=e.workspace_id
      WHERE e.team_id::text=$1 AND w.id=$2 AND w.owner_id=$3`,
        [team, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'example_team_not_found')
    const { removed, ...info } = row
    if (removed) throw new HttpError(410, 'example_removed')
    return info
  }
  get(owner: TeamScope, team: string) {
    return this.ctx.database.transaction((client) => this.receipt(client, owner, team))
  }
  async open(owner: TeamScope, requestId: string, ref: ExamplePackageRef) {
    const fingerprint = sha256(canonicalJson(ref))
    const prior = async (client: PoolClient) => {
      const saved = (
        await client.query<{ team_id: string; input_digest: string }>(
          'SELECT team_id,input_digest FROM team_example_requests WHERE workspace_id=$1 AND request_id=$2',
          [owner.workspace.id, requestId],
        )
      ).rows[0]
      if (saved && saved.input_digest !== fingerprint)
        throw new HttpError(409, 'example_request_changed')
      return saved ? this.receipt(client, owner, saved.team_id) : null
    }
    const repeated = await this.ctx.database.transaction(prior)
    if (repeated) return repeated
    const verified = await this.ctx.teamCatalog.example(ref)
    return this.ctx.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'prepare:' + owner.workspace.id,
      ])
      const saved = await prior(client)
      if (saved) return saved
      let id = (
        await client.query<{ team_id: string }>(
          'SELECT team_id FROM team_examples WHERE workspace_id=$1 AND package_digest=$2 AND removed_at IS NULL FOR UPDATE',
          [owner.workspace.id, ref.digest],
        )
      ).rows[0]?.team_id
      if (!id) {
        const { team } = await this.ctx.teams.adoptIn(
          client,
          owner,
          {
            requestId: randomUUID(),
            source: {
              kind: 'official',
              source: ref.source,
              key: ref.key,
              version: ref.version,
              bundled: true,
            },
            digest: ref.digest,
            target: { mode: 'new-team', name: verified.example.teamName },
            createAnother: true,
          },
          verified,
          true,
        )
        id = team.id
        const resourceId = (key: string, kind: 'data-source' | 'dashboard') => {
          const r = team.resources.find(
            (v) =>
              v.resource.kind === kind &&
              v.resource.source === ref.source &&
              v.resource.key === key,
          )
          if (!r) throw new HttpError(422, 'example_resource_missing')
          return r.id
        }
        const dashboard = resourceId(verified.example.dashboard, 'dashboard')
        await client.query(
          'INSERT INTO team_examples(team_id,workspace_id,package_source,package_key,version,package_digest,example_digest,dashboard_id)VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
          [
            id,
            owner.workspace.id,
            ref.source,
            ref.key,
            ref.version,
            ref.digest,
            verified.exampleDigest,
            dashboard,
          ],
        )
        for (const source of verified.example.sources) {
          const rule = await this.ctx.businessSources.createIn(client, owner, id, {
            name: source.name,
            definitionId: resourceId(source.definition, 'data-source'),
            requestId: randomUUID(),
            target: { kind: 'example' },
            connectionId: null,
            collectorId: null,
          })
          await this.ctx.businessRecords.commitInTransaction(
            client,
            owner,
            id,
            rule.id,
            rule.ruleId,
            { kind: 'example' },
            source.page,
          )
        }
      }
      await client.query(
        'INSERT INTO team_example_requests(workspace_id,request_id,input_digest,team_id)VALUES($1,$2,$3,$4)',
        [owner.workspace.id, requestId, fingerprint, id],
      )
      return this.receipt(client, owner, id)
    })
  }
  async remove(owner: TeamScope, team: string) {
    return this.ctx.database.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'prepare:' + owner.workspace.id,
      ])
      const row = await client.query(
        `SELECT e.removed_at FROM team_examples e JOIN workspaces w ON w.id=e.workspace_id
         WHERE e.team_id::text=$1 AND w.id=$2 AND w.owner_id=$3 FOR UPDATE OF e`,
        [team, owner.workspace.id, owner.userId],
      )
      if (!row.rowCount) throw new HttpError(404, 'example_team_not_found')
      if (row.rows[0].removed_at) return { teamId: team, removed: true }
      await client.query('UPDATE team_examples SET removed_at=clock_timestamp() WHERE team_id=$1', [
        team,
      ])
      await client.query(
        'UPDATE teams SET removed_at=clock_timestamp() WHERE id=$1 AND is_example',
        [team],
      )
      await client.query('UPDATE team_resources SET enabled=false WHERE team_id=$1 AND enabled', [
        team,
      ])
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
      return { teamId: team, removed: true }
    })
  }
}
export const examplesPlugin = {
  inject: [
    'database',
    'teams',
    'teamCatalog',
    'businessSources',
    'businessRecords',
    'http',
    'identity',
  ],
  apply(ctx: Context) {
    const service = new TeamExamples(ctx)
    ctx.http.route(ctx, 'GET', '/api/team-examples', async ({ request, url }) => {
      await ctx.identity.requireOwnerView(request, url)
      return { examples: await ctx.teamCatalog.examples() }
    })
    ctx.http.route(ctx, 'GET', '/api/team-examples/:team', async ({ request, params, url }) =>
      service.get(await ctx.identity.requireOwnerView(request, url), params.team!),
    )
    ctx.http.route(ctx, 'POST', '/api/team-examples', async ({ request, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = openExampleRequest.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_example_request')
      return service.open(owner, input.data.requestId, input.data.package)
    })
    ctx.http.route(ctx, 'DELETE', '/api/team-examples/:team', async ({ request, params, url }) =>
      service.remove(await ctx.identity.requireOwnerView(request, url), params.team!),
    )
  },
}
