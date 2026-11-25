import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  sourceInstanceInput,
  versionKey,
  type BusinessSourceSummary,
  type SourceInstanceInput,
  type TeamResource,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireTeam, type TeamScope } from '../teams/index.ts'
import type { Database } from '../storage/index.ts'
import type { TeamResources } from '../resources/index.ts'
import type { TeamAccess } from '../team-access/index.ts'

export interface SourceRule {
  id: string
  teamId: string
  name: string
  connectionId: string | null
  collectorId: string | null
  isExample: boolean
  nodeId: string | null
  effectiveAt: Date
  ruleId: string
  definitionId: string
  sourceVersionId: string
  recordTypeId: string
  recordTypeVersionId: string
  cursor: string | null
  lastSuccess: Date | null
  lastError: string | null
}
const columns = `s.id,s.team_id AS "teamId",s.name,s.is_example AS "isExample",s.connection_id AS "connectionId",s.collector_id AS "collectorId",s.node_id AS "nodeId",s.effective_at AS "effectiveAt",
 r.id AS "ruleId",r.definition_id AS "definitionId",r.definition_version AS "sourceVersionId",r.record_type_id AS "recordTypeId",r.record_type_version AS "recordTypeVersionId",
 r.cursor_value AS cursor,r.last_success AS "lastSuccess",r.last_error AS "lastError"`
const join = ' FROM business_sources s JOIN business_sync_rules r ON r.source_id=s.id '
export class BusinessSources {
  private readonly db: Database
  private readonly resources: TeamResources
  private readonly access: TeamAccess
  constructor(db: Database, resources: TeamResources, access: TeamAccess) {
    this.db = db
    this.resources = resources
    this.access = access
  }
  async rule(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    id: string,
    ruleId: string,
    lock = false,
  ) {
    await requireTeam(client, owner, teamId)
    const result = await client.query<SourceRule>(
      'SELECT ' +
        columns +
        join +
        'WHERE s.id::text=$1 AND s.team_id=$2 AND r.id::text=$3' +
        (lock ? ' FOR UPDATE OF r' : ''),
      [id, teamId, ruleId],
    )
    if (!result.rows[0]) throw new HttpError(404, 'source_rule_not_found')
    return result.rows[0]
  }
  async verifyBindings(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    connectionId: string | null,
    collectorId: string | null,
    nodeId: string | null,
  ) {
    if (!connectionId || !collectorId) throw new HttpError(409, 'example_source_offline')
    const connection = await this.access.requireAccount(
      client,
      owner,
      teamId,
      connectionId,
      'connection',
    )
    const collector = await this.access.requireAccount(
      client,
      owner,
      teamId,
      collectorId,
      'collector',
    )
    if (!('readOnly' in collector.settings) || !collector.settings.readOnly)
      throw new HttpError(403, 'read_only_collector_required')
    if (nodeId) {
      const node = await client.query(
        'SELECT 1 FROM node_bindings WHERE node_id=$1 AND team_id=$2 AND workspace_id=$3 AND owner_id=$4 AND revoked_at IS NULL FOR SHARE',
        [nodeId, teamId, owner.workspace.id, owner.userId],
      )
      if (!node.rowCount) throw new HttpError(403, 'collector_node_scope_rejected')
    } else if ([connection, collector].some((a) => a.settings.secret.mode === 'environment'))
      throw new HttpError(409, 'runtime_credential_needs_node')
    return { connection, collector }
  }
  async list(owner: TeamScope, teamId: string) {
    return this.db.transaction(async (client) => {
      await requireTeam(client, owner, teamId)
      return (
        await client.query<
          SourceRule &
            Pick<BusinessSourceSummary, 'recordTypeTitle' | 'currentRecordCount'> & {
              lastReceivedAt: Date | null
            }
        >(
          `SELECT ${columns},type.definition->>'title' AS "recordTypeTitle",
             (SELECT count(*)::float8 FROM business_record_index i
                JOIN business_source_facts f ON f.id=i.current_fact_id AND f.rule_id=r.id
                JOIN business_record_versions v ON v.id=f.version_id
                WHERE i.team_id=s.team_id AND i.source_id=s.id AND i.record_type_id=r.record_type_id
                  AND NOT v.withdrawn) AS "currentRecordCount",
             (SELECT f.observed_at FROM business_source_facts f WHERE f.rule_id=r.id
                ORDER BY f.position DESC LIMIT 1) AS "lastReceivedAt"
           ${join} JOIN team_versions type ON type.id=r.record_type_version
           WHERE s.team_id=$1 ORDER BY s.effective_at,s.id,r.id`,
          [teamId],
        )
      ).rows
    })
  }
  async create(owner: TeamScope, teamId: string, input: SourceInstanceInput) {
    return this.db.transaction((client) => this.createIn(client, owner, teamId, input))
  }
  async createIn(
    client: PoolClient,
    owner: TeamScope,
    teamId: string,
    input:
      | SourceInstanceInput
      | {
          requestId: string
          name: string
          definitionId: string
          connectionId: null
          collectorId: null
          target: { kind: 'example' }
        },
  ) {
    const team = await requireTeam(client, owner, teamId)
    const example = input.target.kind === 'example'
    if (team.isExample !== example) throw new HttpError(409, 'source_team_kind_mismatch')
    await client.query('SELECT id FROM teams WHERE id=$1 FOR UPDATE', [teamId])
    const digest = sha256(canonicalJson(input))
    const existing = await client.query<{ id: string; rule_id: string; input_digest: string }>(
      'SELECT s.id,r.id AS rule_id,s.input_digest' +
        join +
        'WHERE s.team_id=$1 AND s.request_id=$2',
      [teamId, input.requestId],
    )
    if (existing.rows[0]) {
      if (existing.rows[0].input_digest !== digest)
        throw new HttpError(409, 'source_request_changed')
      return this.rule(client, owner, teamId, existing.rows[0].id, existing.rows[0].rule_id)
    }
    const adopted = await this.resources.adopted(client, teamId)
    const definition = adopted.find((r) => r.id === input.definitionId)
    if (!definition || definition.resource.kind !== 'data-source')
      throw new HttpError(404, 'source_definition_missing')
    const source = definition.resource
    function dependency(name: string) {
      const edge = source.dependencies.find((r) => r.name === name)
      return edge && adopted.find((r) => versionKey(r.resource) === versionKey(edge.resource))
    }
    const record = dependency(source.definition.recordType),
      application = dependency(source.definition.application)
    if (
      !record ||
      record.resource.kind !== 'record-type' ||
      !application ||
      application.resource.kind !== 'application' ||
      !application.resource.definition.tools.some(
        (t) => t.key === source.definition.readTool && t.action === 'read',
      )
    )
      throw new HttpError(409, 'source_dependencies_unavailable')
    const fields = record.resource.definition.fields
    if (Object.keys(source.definition.mapping).some((k) => !fields.some((f) => f.key === k)))
      throw new HttpError(422, 'source_field_mapping_invalid')
    if (input.target.kind === 'platform' && application.resource.definition.transport !== 'http')
      throw new HttpError(409, 'source_requires_node')
    const nodeId = input.target.kind === 'node' ? input.target.nodeId : null
    if (!example)
      await this.verifyBindings(
        client,
        owner,
        teamId,
        input.connectionId,
        input.collectorId,
        nodeId,
      )
    const id = randomUUID(),
      ruleId = randomUUID()
    await client.query(
      `WITH position AS (
          INSERT INTO business_fact_positions(team_id,last_position) VALUES($2,1)
          ON CONFLICT(team_id) DO UPDATE SET last_position=business_fact_positions.last_position+1 RETURNING last_position)
        INSERT INTO business_sources(id,team_id,name,request_id,input_digest,connection_id,collector_id,node_id,is_example,created_position)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,last_position FROM position`,
      [
        id,
        teamId,
        input.name,
        input.requestId,
        digest,
        input.connectionId,
        input.collectorId,
        nodeId,
        example,
      ],
    )
    await client.query(
      'INSERT INTO business_sync_rules(id,source_id,definition_id,definition_version,record_type_id,record_type_version) VALUES($1,$2,$3,$4,$5,$6)',
      [ruleId, id, definition.id, definition.versionId, record.id, record.versionId],
    )
    return this.rule(client, owner, teamId, id, ruleId)
  }
  async definitions(client: PoolClient, rule: SourceRule) {
    const { rows } = await client.query<{ id: string; definition: TeamResource }>(
      'SELECT id,definition FROM team_versions WHERE id=ANY($1::uuid[])',
      [[rule.sourceVersionId, rule.recordTypeVersionId]],
    )
    const source = rows.find((v) => v.id === rule.sourceVersionId)?.definition,
      record = rows.find((v) => v.id === rule.recordTypeVersionId)?.definition
    if (source?.kind !== 'data-source' || record?.kind !== 'record-type')
      throw new HttpError(409, 'source_dependencies_unavailable')
    return { source: source.definition, record }
  }
}
declare module 'cordis' {
  interface Context {
    businessSources: BusinessSources
  }
}
export const sourcesPlugin = {
  inject: ['database', 'teamResources', 'teamAccess', 'identity', 'http'],
  apply(ctx: Context) {
    const sources = new BusinessSources(ctx.database, ctx.teamResources, ctx.teamAccess)
    ctx.set('businessSources', sources)
    ctx.http.route(ctx, 'GET', '/api/teams/:team/sources', async ({ request, params }) => ({
      sources: await sources.list(await ctx.identity.require(request), params.team!),
    }))
    ctx.http.route(ctx, 'POST', '/api/teams/:team/sources', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = sourceInstanceInput.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_source_binding')
      return sources.create(owner, params.team!, input.data)
    })
  },
}
