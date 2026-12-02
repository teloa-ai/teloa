import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  preparationConfirm,
  preparationInput,
  type PreparationInput,
  type PreparationConfirm,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { listAdoptedApplications } from './applications.ts'
import type { TeamCatalog, ParsedPackage } from '../catalog/index.ts'
import { bindSkillDirectory, reference, type TeamResources } from '../resources/index.ts'
import type { Database } from '../storage/index.ts'
import type { TeamHandoffRules } from '../handoffs/index.ts'
import { lockTeamRemoval, mountTeamLifecycle } from './lifecycle.ts'
import { mountTeamPurge } from './purge.ts'
import { mountTeamPurgePreview } from './purge-preview.ts'
import { mountTeamConfigurationHistory } from './configuration-history.ts'
import { mountTeamResponsibility } from './responsibility.ts'
import { mountTeamName } from './name.ts'
export { requireEmployeeIntake, requireTeamIntake, teamAcceptsWork } from './lifecycle.ts'
export { markTeamCoordinators } from './responsibility.ts'
export type TeamScope = { userId: string; workspace: { id: string } }
// JSON files are nested in a request string. Their unescaped 900 KB limit is checked by the manifest parser.
const preparationRequestBytes = 3 * 1024 * 1024
export async function requireTeam(client: PoolClient, scope: TeamScope, id: string) {
  await lockTeamRemoval(client, id, 'shared')
  const row = (
    await client.query<{
      id: string
      name: string
      isGeneral: boolean
      isExample: boolean
      archivedAt: Date | null
      lifecycleRevision: number
    }>(
      `SELECT t.id,t.name,t.is_general AS "isGeneral",t.is_example AS "isExample",
        t.archived_at AS "archivedAt",t.lifecycle_revision AS "lifecycleRevision"
       FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id
       WHERE t.id::text=$1 AND t.workspace_id=$2 AND w.owner_id=$3`,
      [id, scope.workspace.id, scope.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'team_not_found')
  return row
}
export async function requireFormalTeam(client: PoolClient, scope: TeamScope, id: string) {
  const team = await requireTeam(client, scope, id)
  if (team.isExample) throw new HttpError(409, 'formal_team_required')
  return team
}
export async function defaultTeamEnvironment(client: PoolClient, teamId: string) {
  return (
    await client.query<{ id: string }>(
      'INSERT INTO team_environments(team_id,environment_id) VALUES($1,$2) ON CONFLICT(team_id) DO UPDATE SET team_id=EXCLUDED.team_id RETURNING environment_id AS id',
      [teamId, randomUUID()],
    )
  ).rows[0]!.id
}
export class Teams {
  private readonly db: Database
  private readonly catalog: TeamCatalog
  private readonly resources: TeamResources
  constructor(
    db: Database,
    catalog: TeamCatalog,
    resources: TeamResources,
    private readonly handoffs: TeamHandoffRules,
    private readonly onAdopt: (client: PoolClient, team: string) => Promise<void>,
  ) {
    this.db = db
    this.catalog = catalog
    this.resources = resources
  }
  private async plan(
    client: PoolClient,
    scope: TeamScope,
    input: PreparationInput,
    bundle: ParsedPackage,
  ) {
    const target = input.target
    if (input.source.kind === 'local-skill') {
      if (target.mode !== 'add-resources') throw new HttpError(422, 'choose_existing_team')
      await requireFormalTeam(client, scope, target.teamId)
    }
    const teamId =
      target.mode === 'new-team' ? null : (await requireTeam(client, scope, target.teamId)).id
    const resourcePlan = await this.resources.plan(
      client,
      bundle,
      teamId,
      target.mode === 'add-resources' ? target.selected : undefined,
    )
    const previous = await client.query<{
      id: string
      name: string
      version: string
      digest: string
    }>(
      `SELECT t.id,t.name,p.version,p.digest FROM team_preparations p JOIN visible_teams t ON t.id=p.team_id AND NOT t.is_example
      WHERE p.owner_id=$1 AND p.workspace_id=$2 AND p.source=$3 AND p.package_key=$4 AND p.mode='new-team' ORDER BY p.created_at,t.id`,
      [scope.userId, scope.workspace.id, bundle.manifest.source, bundle.manifest.key],
    )
    return { teamId, resourcePlan, previous: previous.rows }
  }
  async preview(scope: TeamScope, input: PreparationInput) {
    const bundle = await this.catalog.resolve(input.source, scope.workspace.id)
    return this.db.transaction((client) => this.previewIn(client, scope, input, bundle))
  }
  async previewIn(
    client: PoolClient,
    scope: TeamScope,
    input: PreparationInput,
    { parsed, origin, review }: Awaited<ReturnType<TeamCatalog['resolve']>>,
  ) {
    const { resourcePlan, previous } = await this.plan(client, scope, input, parsed)
    return {
      source: parsed.manifest.source,
      key: parsed.manifest.key,
      version: parsed.manifest.version,
      title: parsed.manifest.title,
      digest: parsed.digest,
      origin,
      review,
      previous,
      ...(resourcePlan.chosen.some((entry) => entry.settings)
        ? {
            presentations: resourcePlan.chosen.flatMap((entry) =>
              entry.settings
                ? [{ resource: reference(entry.resource), settings: entry.settings }]
                : [],
            ),
          }
        : {}),
      resources: resourcePlan.chosen.map(({ resource, digest }) => ({
        ...reference(resource),
        title: resource.title,
        description: resource.description,
        dependencies: resource.dependencies,
        ...(resource.kind === 'application' && resource.definition.program
          ? {
              program: resource.definition.program,
              ...(resource.definition.tools.some((tool) => tool.cli)
                ? { tools: resource.definition.tools }
                : {}),
            }
          : {}),
        digest,
      })),
      ...(input.target.mode === 'new-team' && parsed.manifest.handoffs?.length
        ? { handoffs: parsed.manifest.handoffs }
        : {}),
      missing: resourcePlan.missing,
      conflicts: resourcePlan.conflicts,
      ...(resourcePlan.unavailablePlugins.length
        ? { unavailablePlugins: resourcePlan.unavailablePlugins }
        : {}),
      reused: resourcePlan.reused,
    }
  }
  private async receipt(client: PoolClient, scope: TeamScope, id: string) {
    const row = (
      await client.query<{
        id: string
        requestId: string
        teamId: string
        version: string
        digest: string
        origin: string
        review: string
      }>(
        `SELECT id,request_id AS "requestId",team_id AS "teamId",version,digest,origin,review
         FROM team_preparations WHERE id=$1 AND owner_id=$2 AND workspace_id=$3`,
        [id, scope.userId, scope.workspace.id],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'preparation_missing')
    return { ...row, team: await this.detailIn(client, scope, row.teamId) }
  }
  receiptForRequest(scope: TeamScope, requestId: string) {
    if (!z.uuid().safeParse(requestId).success)
      throw new HttpError(400, 'invalid_preparation_request')
    return this.db.transaction(async (client) => {
      const result = await client.query<{ id: string }>(
        'SELECT id FROM team_preparations WHERE workspace_id=$1 AND request_id=$2 AND owner_id=$3',
        [scope.workspace.id, requestId, scope.userId],
      )
      if (!result.rows[0]) throw new HttpError(404, 'preparation_request_not_found')
      return this.receipt(client, scope, result.rows[0].id)
    })
  }
  async apply(scope: TeamScope, input: PreparationConfirm) {
    const fingerprint = sha256(canonicalJson(input))
    const prior = async (client: PoolClient) => {
      const row = (
        await client.query<{ id: string; input_digest: string }>(
          'SELECT id,input_digest FROM team_preparations WHERE workspace_id=$1 AND request_id=$2',
          [scope.workspace.id, input.requestId],
        )
      ).rows[0]
      if (row && row.input_digest !== fingerprint)
        throw new HttpError(409, 'preparation_request_conflict')
      return row ? this.receipt(client, scope, row.id) : undefined
    }
    const repeated = await this.db.transaction(prior)
    if (repeated) return repeated
    const { parsed, origin, review } = await this.catalog.resolve(input.source, scope.workspace.id)
    if (parsed.digest !== input.digest) throw new HttpError(409, 'package_preview_changed')
    return this.db.transaction(async (client) => {
      // Lock the owner’s preparation transaction before resolving two simultaneous confirmations.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'prepare:' + scope.workspace.id,
      ])
      const saved = await prior(client)
      if (saved) return saved
      if (input.source.kind === 'market')
        await this.catalog.confirmMarketVersion(client, input.source, input.digest)
      return this.adoptIn(client, scope, input, { parsed, origin, review }, false, () =>
        appendWorkbenchChange(client, scope.workspace.id, { kind: 'workChanged' }),
      )
    })
  }
  async adoptIn(
    client: PoolClient,
    scope: TeamScope,
    input: PreparationConfirm,
    verified: Awaited<ReturnType<TeamCatalog['resolve']>>,
    example: boolean,
    onDirectoryChange?: () => Promise<void>,
  ) {
    const { parsed, origin, review } = verified
    const fingerprint = sha256(canonicalJson(input))
    const { resourcePlan, previous } = await this.plan(client, scope, input, parsed)
    if (resourcePlan.unavailablePlugins.length)
      throw new HttpError(422, 'team_dsh_plugin_unavailable')
    if (resourcePlan.conflicts.length) throw new HttpError(409, 'resource_version_conflict')
    if (input.target.mode === 'new-team' && previous.length && !input.createAnother)
      throw new HttpError(409, 'confirm_another_team')
    const teamId = input.target.mode === 'new-team' ? randomUUID() : input.target.teamId
    if (input.target.mode === 'new-team')
      await client.query('INSERT INTO teams(id,workspace_id,name,is_example) VALUES($1,$2,$3,$4)', [
        teamId,
        scope.workspace.id,
        input.target.name,
        example,
      ])
    await defaultTeamEnvironment(client, teamId)
    const id = randomUUID()
    await client.query(
      `INSERT INTO team_preparations(id,workspace_id,owner_id,request_id,input_digest,team_id,source,package_key,version,digest,origin,review,mode)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        id,
        scope.workspace.id,
        scope.userId,
        input.requestId,
        fingerprint,
        teamId,
        parsed.manifest.source,
        parsed.manifest.key,
        parsed.manifest.version,
        parsed.digest,
        origin,
        review,
        input.target.mode,
      ],
    )
    const selections = []
    for (const entry of resourcePlan.chosen)
      selections.push(await this.resources.adopt(client, teamId, id, entry))
    await client.query('UPDATE team_preparations SET resource_receipt=$2::jsonb WHERE id=$1', [
      id,
      JSON.stringify(selections),
    ])
    const boundSkill =
      input.source.kind === 'local-skill' &&
      (await bindSkillDirectory(
        client,
        scope.workspace.id,
        teamId,
        input.source.id,
        input.source.digest,
        parsed.manifest,
      ))
    if (resourcePlan.chosen.some((entry) => entry.resource.kind === 'material'))
      await this.onAdopt(client, teamId)
    if (input.target.mode === 'new-team')
      await this.handoffs.adopt(client, teamId, parsed.manifest.handoffs ?? [])
    if (input.target.mode === 'new-team' || boundSkill || selections.some((item) => item.added))
      await onDirectoryChange?.()
    return this.receipt(client, scope, id)
  }
  private async detailIn(client: PoolClient, scope: TeamScope, id: string) {
    const team = await requireTeam(client, scope, id)
    const environmentId = await defaultTeamEnvironment(client, team.id)
    const employees = await client.query(
      `SELECT id,resource_id AS "resourceId",identity_id AS "identityId",name,status,avatar_key AS "avatarKey",definition->>'duties' AS duties FROM current_employee_profiles WHERE team_id=$1 ORDER BY name,id`,
      [team.id],
    )
    return {
      ...team,
      environmentId,
      resources: await this.resources.adopted(client, team.id),
      employees: employees.rows,
    }
  }
  detail(scope: TeamScope, id: string) {
    return this.db.transaction((client) => this.detailIn(client, scope, id))
  }
  async list(scope: TeamScope, archived = false) {
    return (
      await this.db.pool.query(
        `SELECT t.id,t.name,t.is_general AS "isGeneral",t.is_example AS "isExample",e.environment_id AS "environmentId",t.archived_at AS "archivedAt",t.lifecycle_revision AS "lifecycleRevision" FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id LEFT JOIN team_environments e ON e.team_id=t.id WHERE t.workspace_id=$1 AND w.owner_id=$2 AND (t.archived_at IS NOT NULL)=$3 ORDER BY t.is_general DESC,t.name,t.id`,
        [scope.workspace.id, scope.userId, archived],
      )
    ).rows
  }
}
declare module 'cordis' {
  interface Context {
    teams: Teams
  }
}
export const teamsPlugin = {
  inject: ['database', 'teamCatalog', 'teamResources', 'teamHandoffRules', 'http', 'identity'],
  apply(ctx: Context) {
    const teams = new Teams(
      ctx.database,
      ctx.teamCatalog,
      ctx.teamResources,
      ctx.teamHandoffRules,
      (c, team) => ctx.parallel('team-materials-adopted', c, team),
    )
    ctx.set('teams', teams)
    mountTeamLifecycle(ctx)
    mountTeamPurgePreview(ctx)
    mountTeamPurge(ctx)
    mountTeamConfigurationHistory(ctx)
    mountTeamResponsibility(ctx)
    mountTeamName(ctx)
    ctx.http.route(ctx, 'GET', '/api/teams', async ({ request, url }) => {
      const owner = await ctx.identity.require(request)
      const option = url.searchParams.get('archived')
      if (option !== null && option !== 'yes' && option !== 'no')
        throw new HttpError(400, 'invalid_team_filter')
      return { teams: await teams.list(owner, option === 'yes') }
    })
    ctx.http.route(ctx, 'GET', '/api/teams/:id', async ({ request, params }) =>
      teams.detail(await ctx.identity.require(request), params.id!),
    )
    ctx.http.route(ctx, 'GET', '/api/team-applications', async ({ request, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'workspace_owner_required')
      return listAdoptedApplications(ctx.database.pool, owner, url.searchParams)
    })
    ctx.http.route(ctx, 'POST', '/api/team-preparations/preview', async ({ request, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = preparationInput.safeParse(await jsonBody(request, preparationRequestBytes))
      if (!input.success) throw new HttpError(400, 'invalid_preparation')
      return teams.preview(owner, input.data)
    })
    ctx.http.route(
      ctx,
      'GET',
      '/api/team-preparations/requests/:id',
      async ({ request, url, params }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'workspace_owner_required')
        return teams.receiptForRequest(owner, params.id!)
      },
    )
    ctx.http.route(ctx, 'POST', '/api/team-preparations', async ({ request, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = preparationConfirm.safeParse(await jsonBody(request, preparationRequestBytes))
      if (!input.success) throw new HttpError(400, 'invalid_preparation')
      return teams.apply(owner, input.data)
    })
  },
}
