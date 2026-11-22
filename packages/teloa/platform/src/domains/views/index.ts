import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { versionKey, type TeamResource, type BusinessFields } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import type { Adopted } from '../resources/index.ts'
import { HttpError } from '../http/index.ts'

type Options = {
  employee: string | null
  through: string | null
  before: string | null
  limit: number
}
type View = Extract<TeamResource, { kind: 'business-view' }>['definition']
const scopePredicate = `($3::uuid IS NULL OR EXISTS (SELECT 1 FROM business_record_grants g WHERE g.employee_id=$3 AND g.team_id=$1 AND g.record_type_id=$2 AND (g.source_id IS NULL OR g.source_id=r.source_id) AND g.revoked_at IS NULL))`
function options(url: URL): Options {
  const through = url.searchParams.get('through'),
    before = url.searchParams.get('before'),
    limit = Number(url.searchParams.get('limit') ?? 50)
  if (
    ![through, before].every(
      (p) => p === null || (/^(0|[1-9]\d{0,18})$/.test(p) && BigInt(p) <= 9223372036854775807n),
    ) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw new HttpError(400, 'invalid_view_page')
  return { employee: url.searchParams.get('asEmployee'), through, before, limit }
}
function resolved(resources: Adopted[], from: TeamResource, alias: string) {
  const ref = from.dependencies.find((d) => d.name === alias)?.resource
  return ref && resources.find((v) => versionKey(v.resource) === versionKey(ref))
}
function conditions(view: View, values: unknown[]) {
  const bind = (value: unknown) => {
    values.push(value)
    return '$' + values.length
  }
  return view.filters.map((filter) => {
    const key = bind(filter.field) + '::text',
      field = '(fields -> ' + key + ')'
    if (filter.operator === 'exists')
      return (filter.value === false ? 'NOT ' : '') + '(fields ? ' + key + ')'
    const value = bind(JSON.stringify(filter.value)) + '::jsonb'
    if (filter.operator === 'in') {
      if (!Array.isArray(filter.value)) throw new HttpError(422, 'invalid_view_filter')
      return field + ' IN (SELECT value FROM jsonb_array_elements(' + value + '))'
    }
    return field + (filter.operator === 'eq' ? '=' : '<>') + value
  })
}
async function coverage(
  client: PoolClient,
  team: string,
  type: string,
  employee: string | null,
  through: string,
) {
  const sql =
    `SELECT r.source_id AS id,r.last_error AS "lastError",history.last_success AS "lastSuccess",history.periods IS NOT NULL AS covered,
     COALESCE((SELECT jsonb_agg(jsonb_build_object('from',lower(p),'to',upper(p)) ORDER BY lower(p)) FROM unnest(history.periods) p),'[]'::jsonb) AS periods,
     EXISTS(SELECT 1 FROM business_sync_batches b CROSS JOIN LATERAL jsonb_array_elements(b.gaps) missing
       WHERE b.rule_id=r.id AND b.closed_position<=$4 AND NOT COALESCE((SELECT range_agg(tstzrange((later.coverage->>'from')::timestamptz,(later.coverage->>'to')::timestamptz,'[]')) @>
         tstzrange((missing->'period'->>'from')::timestamptz,(missing->'period'->>'to')::timestamptz,'[]')
         FROM business_sync_batches later WHERE later.rule_id=r.id AND (later.closed_position,later.observed_at)>(b.closed_position,b.observed_at)
         AND later.closed_position<=$4 AND later.coverage IS NOT NULL AND missing->>'period' IS NOT NULL),false)) AS gap
     FROM business_sync_rules r JOIN business_sources s ON s.id=r.source_id
     CROSS JOIN LATERAL (SELECT max(b.observed_at) AS last_success,
       range_agg(tstzrange((b.coverage->>'from')::timestamptz,(b.coverage->>'to')::timestamptz,'[]')) FILTER(WHERE b.coverage IS NOT NULL) AS periods
       FROM business_sync_batches b WHERE b.rule_id=r.id AND b.closed_position<=$4) history
     WHERE s.team_id=$1 AND s.created_position<=$4 AND r.record_type_id=$2 AND ` +
    scopePredicate +
    ' ORDER BY r.source_id,r.id'
  const sources = (
    await client.query<{
      id: string
      lastSuccess: Date | null
      lastError: string | null
      covered: boolean
      gap: boolean
    }>(sql, [team, type, employee, through])
  ).rows
  const state = !sources.length
    ? 'unconfigured'
    : sources.some((s) => s.gap)
      ? 'partial'
      : sources.some((s) => !s.covered || !s.lastSuccess)
        ? 'unknown'
        : 'covered'
  return { state, sources }
}
export class BusinessViews {
  private readonly ctx: Context
  constructor(ctx: Context) {
    this.ctx = ctx
  }
  private async snapshot(client: PoolClient, owner: TeamScope, team: string, input: Options) {
    await this.ctx.recordVisibility.actor(client, owner, team, input.employee)
    const current = (
      await client.query<{ position: string }>(
        'SELECT COALESCE((SELECT last_position FROM business_fact_positions WHERE team_id=$1),0)::text AS position',
        [team],
      )
    ).rows[0]!.position
    return input.through !== null && BigInt(input.through) < BigInt(current)
      ? input.through
      : current
  }
  private async read(
    client: PoolClient,
    team: string,
    resources: Adopted[],
    item: Adopted,
    input: Options,
    through: string,
  ) {
    const resource = item.resource
    if (resource.kind !== 'business-view' && resource.kind !== 'record-type')
      throw new HttpError(404, 'view_not_found')
    const type =
      resource.kind === 'record-type'
        ? item
        : resolved(resources, resource, resource.definition.recordType)
    if (type?.resource.kind !== 'record-type') throw new HttpError(409, 'view_record_type_missing')
    const columnTitles = Object.fromEntries(
      type.resource.definition.fields.map((f) => [f.key, f.title]),
    )
    const view: View =
      resource.kind === 'business-view'
        ? resource.definition
        : {
            recordType: resource.key,
            columns: Object.keys(columnTitles),
            filters: [],
            distinctBy: 'record',
          }
    const pendingInputs = view.filters
      .filter((f) => !Object.hasOwn(columnTitles, f.field))
      .map((f) => f.field)
    const sourceCoverage = await coverage(client, team, type.id, input.employee, through)
    const values: unknown[] = [
      team,
      type.id,
      input.employee,
      through,
      input.before,
      input.limit + 1,
    ]
    const group = view.distinctBy === 'record' ? 'r.id' : 'v.id'
    const filters = conditions(view, values)
    if (pendingInputs.length) filters.push('FALSE')
    const current = view.distinctBy === 'record' ? " AND f.disposition='current-at-ingest'" : ''
    const result = await client.query<{
      count: string
      items: {
        recordId: string
        recordVersionId: string
        factId: string
        sourceId: string
        externalId: string
        position: string
        fields: BusinessFields
      }[]
    }>(
      `WITH chosen AS (
     SELECT DISTINCT ON (${group}) r.id AS "recordId", v.id AS "recordVersionId",f.id AS "factId",r.source_id AS "sourceId",r.external_key AS "externalId",f.position,v.fields,v.withdrawn
     FROM business_record_index r JOIN business_source_facts f ON f.record_id=r.id JOIN business_record_versions v ON v.id=f.version_id
     WHERE r.team_id=$1 AND r.record_type_id=$2 AND ${scopePredicate} AND f.position<=$4 ${current}
     ORDER BY ${group},f.position DESC), visible AS (SELECT * FROM chosen WHERE NOT withdrawn ${filters.map((f) => ' AND ' + f).join('')}),
     page AS (SELECT * FROM visible WHERE ($5::bigint IS NULL OR position<$5) ORDER BY position DESC LIMIT $6)
     SELECT (SELECT count(*)::text FROM visible) AS count,COALESCE((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('position',p.position::text) ORDER BY p.position DESC) FROM page p),'[]'::jsonb) AS items`,
      values,
    )
    const row = result.rows[0]!,
      knownCount = Number(row.count),
      rows = row.items.slice(0, input.limit).map((r) => ({
        ...r,
        fields: Object.fromEntries(
          view.columns.filter((k) => Object.hasOwn(r.fields, k)).map((k) => [k, r.fields[k]]),
        ),
      }))
    const incomplete = pendingInputs.length > 0 || sourceCoverage.state !== 'covered'
    return {
      viewId: item.id,
      versionId: item.versionId,
      title: resource.title,
      columns: view.columns,
      columnTitles,
      through,
      count: incomplete && knownCount === 0 ? null : knownCount,
      knownCount,
      coverage: sourceCoverage,
      pendingInputs,
      rows,
      nextBefore: row.items.length > input.limit ? rows.at(-1)!.position : null,
    }
  }
  async query(
    owner: TeamScope,
    team: string,
    id: string,
    input: Options,
    kind: 'business-view' | 'record-type' | 'dashboard',
  ) {
    return this.ctx.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      const through = await this.snapshot(client, owner, team, input)
      const resources = await this.ctx.teamResources.adopted(client, team),
        item = resources.find((r) => r.id === id)
      if (!item || item.resource.kind !== kind) throw new HttpError(404, 'view_not_found')
      if (item.resource.kind !== 'dashboard')
        return this.read(client, team, resources, item, input, through)
      const cards = []
      for (const card of item.resource.definition.cards) {
        const target = resolved(resources, item.resource, card.view)
        if (!target) throw new HttpError(409, 'dashboard_view_missing')
        const view = await this.read(
          client,
          team,
          resources,
          target,
          { ...input, limit: card.display === 'count' ? 1 : input.limit },
          through,
        )
        cards.push({ title: card.title, display: card.display, view })
      }
      return { id: item.id, versionId: item.versionId, title: item.resource.title, through, cards }
    })
  }
}
declare module 'cordis' {
  interface Context {
    businessViews: BusinessViews
  }
}
export const viewsPlugin = {
  inject: ['database', 'recordVisibility', 'teamResources', 'http', 'identity'],
  apply(ctx: Context) {
    const views = new BusinessViews(ctx)
    ctx.set('businessViews', views)
    for (const [path, kind] of [
      ['views', 'business-view'],
      ['record-types', 'record-type'],
      ['dashboards', 'dashboard'],
    ] as const) {
      ctx.http.route(
        ctx,
        'GET',
        '/api/teams/:team/' + path + '/:id',
        async ({ request, params, url }) =>
          views.query(
            await ctx.identity.require(request),
            params.team!,
            params.id!,
            options(url),
            kind,
          ),
      )
    }
  },
}
