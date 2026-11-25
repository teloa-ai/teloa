import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  versionKey,
  presentedResource,
  type PresentationSettings,
  type TeamResource,
  type BusinessViewPage,
  type BusinessDashboardPage,
  type BusinessMeasureValue,
  type BusinessTimeWindow,
} from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import type { Adopted } from '../resources/index.ts'
import { HttpError } from '../http/index.ts'
import { recordConditions } from '../records/index.ts'
import { recordScopePredicate as scopePredicate } from '../record-visibility/index.ts'
import { timeRequest, timeWindow, viewTimeSql } from './time-range.ts'
import { viewGroups, type GroupTotals } from './groups.ts'
import { measureValuesSql } from './measures.ts'
import { captureDashboard } from './dashboard-share.ts'

type Options = {
  groupKey: string | null
  viewRevision?: number | null
  typeRevision?: number | null
  employee: string | null
  through: string | null
  before: string | null
  limit: number
} & ReturnType<typeof timeRequest>
type View = Extract<TeamResource, { kind: 'business-view' }>['definition']

function options(url: URL): Options {
  const groupKey = url.searchParams.get('group'),
    through = url.searchParams.get('through'),
    before = url.searchParams.get('before'),
    limit = Number(url.searchParams.get('limit') ?? 50)
  if (
    (groupKey !== null && groupKey !== 'missing' && !/^[a-f0-9]{64}$/.test(groupKey)) ||
    ![through, before].every(
      (p) => p === null || (/^(0|[1-9]\d{0,18})$/.test(p) && BigInt(p) <= 9223372036854775807n),
    ) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw new HttpError(400, 'invalid_view_page')
  function revision(name: string) {
    const value = url.searchParams.get(name)
    if (value === null) return null
    if (!/^(0|[1-9]\d{0,9})$/.test(value) || Number(value) > 2147483647)
      throw new HttpError(400, 'invalid_presentation_revision')
    return Number(value)
  }
  return {
    groupKey,
    ...timeRequest(url),
    employee: url.searchParams.get('asEmployee'),
    through,
    before,
    limit,
    viewRevision: revision('viewRevision'),
    typeRevision: revision('typeRevision'),
  }
}
async function displayAt(
  client: PoolClient,
  row: Adopted,
  revision?: number | null,
): Promise<Adopted> {
  let settings = row.settings
  if (revision != null && revision !== row.settingsRevision) {
    if (revision === 0) settings = null
    else {
      const previous = (
        await client.query<{ settings: PresentationSettings | null }>(
          'SELECT settings FROM team_resource_presentations WHERE resource_id=$1 AND revision=$2',
          [row.id, revision],
        )
      ).rows[0]
      if (!previous) throw new HttpError(404, 'presentation_revision_missing')
      settings = previous.settings
    }
  }
  return {
    ...row,
    settings,
    settingsRevision: revision ?? row.settingsRevision,
    resource: presentedResource(row.resource, settings),
  }
}
function resolved(resources: Adopted[], from: TeamResource, alias: string) {
  const ref = from.dependencies.find((d) => d.name === alias)?.resource
  return ref && resources.find((v) => versionKey(v.resource) === versionKey(ref))
}
function relatedWork(match: NonNullable<View['work']>['match'], plan: string) {
  const latest = match === 'current-round-awaiting-report'
  const relevant =
    match === 'open-follow-up' ? 's.open_gaps>0' : latest ? 's.report_id IS NULL' : 'true'
  const permitted = (alias: string) =>
    '($3::uuid IS NULL OR ' +
    alias +
    '.employee_id=$3 OR ' +
    alias +
    ".reviewer->>'employeeId'=$3::text)"
  // Membership uses the full snapshot of a visible record. Only link to work the viewer can open.
  return `LEFT JOIN LATERAL (
    SELECT count(*) AS total, count(*) FILTER (WHERE ${relevant}) AS matched,
      COALESCE(jsonb_agg(jsonb_build_object('taskId',s.task_id,'round',s.round,
        'reportId',CASE WHEN rights.report THEN s.report_id END,'reportVersion',CASE WHEN rights.report THEN s.report_version END,
        'followUpId',CASE WHEN ${permitted('child')} THEN s.child_task END,'openGaps',s.open_gaps)
        ORDER BY s.round DESC) FILTER(WHERE ${relevant} AND ${permitted('root')}),'[]'::jsonb) AS work
    FROM (SELECT * FROM (SELECT DISTINCT ON (task_id) b.* FROM business_work_rounds b
      WHERE b.team_id=$1 AND b.record_id=chosen."recordId" AND b.plan_id=${plan} AND b.position<=$4
      ORDER BY task_id,position DESC) rounds ORDER BY round DESC ${latest ? 'LIMIT 1' : ''}) s
    JOIN work_assignments root ON root.task_id=s.task_id LEFT JOIN work_assignments child ON child.task_id=s.child_task
    CROSS JOIN LATERAL (SELECT $3::uuid IS NULL OR NOT EXISTS(SELECT 1 FROM work_report_evidence e WHERE e.report_id=s.report_id)
      OR EXISTS(SELECT 1 FROM business_record_grants g WHERE g.team_id=$1 AND g.record_type_id=$2 AND g.employee_id=$3
        AND (g.source_id IS NULL OR g.source_id=chosen."sourceId") AND g.evidence AND g.revoked_at IS NULL) AS report) rights
  ) roll ON true`
}
async function coverage(
  client: PoolClient,
  team: string,
  type: string,
  employee: string | null,
  through: string,
  window: BusinessTimeWindow | null,
): Promise<BusinessViewPage['coverage']> {
  const sql =
    `SELECT r.source_id AS id,r.last_error AS "lastError",history.last_success AS "lastSuccess",
     CASE WHEN $5::timestamptz IS NULL THEN history.periods IS NOT NULL
          ELSE COALESCE(history.periods @> tstzrange($5,$6,'[]'),false) END AS covered,
     COALESCE((SELECT jsonb_agg(jsonb_build_object('from',lower(p),'to',upper(p)) ORDER BY lower(p)) FROM unnest(history.periods) p),'[]'::jsonb) AS periods,
     EXISTS(SELECT 1 FROM business_sync_batches b CROSS JOIN LATERAL jsonb_array_elements(b.gaps) missing
       WHERE b.rule_id=r.id AND b.closed_position<=$4
         AND ($5::timestamptz IS NULL OR missing->>'period' IS NULL OR
           tstzrange((missing->'period'->>'from')::timestamptz,(missing->'period'->>'to')::timestamptz,'[]')
           && tstzrange($5,$6,'[]'))
       AND NOT COALESCE((SELECT range_agg(tstzrange((later.coverage->>'from')::timestamptz,(later.coverage->>'to')::timestamptz,'[]')) @>
         (tstzrange((missing->'period'->>'from')::timestamptz,(missing->'period'->>'to')::timestamptz,'[]') * tstzrange($5,$6,'[]'))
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
      periods: { from: string; to: string }[]
    }>(sql, [team, type, employee, through, window?.from ?? null, window?.to ?? null])
  ).rows
  const state = !sources.length
    ? 'unconfigured'
    : sources.some((s) => s.gap)
      ? 'partial'
      : sources.some((s) => !s.covered || !s.lastSuccess)
        ? 'unknown'
        : 'covered'
  return {
    state,
    sources: sources.map((s) => ({ ...s, lastSuccess: s.lastSuccess?.toISOString() ?? null })),
  }
}
export class BusinessViews {
  private readonly ctx: Context
  constructor(ctx: Context) {
    this.ctx = ctx
  }
  private async snapshot(client: PoolClient, owner: TeamScope, team: string, input: Options) {
    await this.ctx.recordVisibility.actor(client, owner, team, input.employee)
    const row = (
      await client.query<{ position: string; at: Date }>(
        'SELECT COALESCE((SELECT last_position FROM business_fact_positions WHERE team_id=$1),0)::text AS position, transaction_timestamp() AS at',
        [team],
      )
    ).rows[0]!
    const through =
      input.through !== null && BigInt(input.through) < BigInt(row.position)
        ? input.through
        : row.position
    return { through, at: input.at ?? row.at.toISOString() }
  }
  private async read(
    client: PoolClient,
    team: string,
    resources: Adopted[],
    adopted: Adopted,
    input: Options,
    through: string,
    window: BusinessTimeWindow | null,
    aggregate = false,
  ) {
    if (
      adopted.resource.kind === 'record-type' &&
      input.viewRevision != null &&
      input.typeRevision != null &&
      input.viewRevision !== input.typeRevision
    )
      throw new HttpError(400, 'invalid_presentation_revision')
    const item = await displayAt(
      client,
      adopted,
      input.viewRevision ?? (adopted.resource.kind === 'record-type' ? input.typeRevision : null),
    )
    const resource = item.resource
    if (resource.kind !== 'business-view' && resource.kind !== 'record-type')
      throw new HttpError(404, 'view_not_found')
    const sourceType =
      resource.kind === 'record-type'
        ? item
        : resolved(resources, resource, resource.definition.recordType)
    if (!sourceType) throw new HttpError(409, 'view_record_type_missing')
    const type =
      resource.kind === 'record-type'
        ? item
        : await displayAt(client, sourceType, input.typeRevision)
    if (type.resource.kind !== 'record-type') throw new HttpError(409, 'view_record_type_missing')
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
    const referenceColumns: Record<string, string | null> = {}
    for (const field of type.resource.definition.fields) {
      if ('referenceType' in field && view.columns.includes(field.key)) {
        referenceColumns[field.key] =
          field.referenceType === type.resource.key
            ? type.id
            : (resolved(resources, type.resource, field.referenceType)?.id ?? null)
      }
    }
    const applied = view.timeField ? window : null
    const coverageAtSnapshot = await coverage(
      client,
      team,
      type.id,
      input.employee,
      through,
      view.timeField === 'source' ? applied : null,
    )
    const expectsExternal = resources.some(
      ({ resource }) =>
        resource.kind === 'data-source' &&
        resolved(resources, resource, resource.definition.recordType)?.id === type.id,
    )
    const sourceCoverage =
      coverageAtSnapshot.state === 'unconfigured' && !expectsExternal
        ? { ...coverageAtSnapshot, state: 'local' as const }
        : coverageAtSnapshot
    const values: unknown[] = [
      team,
      type.id,
      input.employee,
      through,
      input.before,
      input.limit + 1,
    ]
    const group = view.distinctBy === 'record' ? 'r.id' : 'v.id'
    const filters = recordConditions(view.filters, values)
    let join = '',
      workColumn = ''
    if (view.work) {
      const plan = resolved(resources, resource, view.work.plan)
      if (plan?.resource.kind !== 'plan') pendingInputs.push(view.work.plan)
      else {
        values.push(plan.id)
        join = relatedWork(view.work.match, '$' + values.length)
        workColumn = ',roll.work'
        if (view.work.match === 'current-round-awaiting-report')
          filters.push('(roll.total=0 OR roll.matched>0)')
        if (view.work.match === 'open-follow-up') filters.push('roll.matched>0')
      }
    }
    if (pendingInputs.length) filters.push('FALSE')
    const current = view.distinctBy === 'record' ? " AND f.disposition='current-at-ingest'" : ''
    const clockColumn =
      applied && view.timeField
        ? ', ' + viewTimeSql(view.timeField, type.resource, values) + ' AS range_time'
        : ''
    let rangeFilter = ''
    if (applied) {
      values.push(applied.from, applied.to)
      rangeFilter =
        'WHERE range_time BETWEEN $' +
        (values.length - 1) +
        '::timestamptz AND $' +
        values.length +
        '::timestamptz'
    }
    const measures = measureValuesSql(view.measures, type.resource, values)
    const groups = viewGroups(view, type.resource, input.groupKey, aggregate, values, measures)
    const result = await client.query<{
      count: string
      measure_values: BusinessMeasureValue[] | null
      missing_times: string
      items: BusinessViewPage['rows']
      groups: GroupTotals | null
      group_label: number | string | boolean | null
    }>(
      `WITH chosen AS (
     SELECT DISTINCT ON (${group}) r.id AS "recordId", v.id AS "recordVersionId",f.id AS "factId",r.source_id AS "sourceId",r.external_key AS "externalId",f.position,v.fields,v.withdrawn${clockColumn}
     FROM business_record_index r JOIN business_source_facts f ON f.record_id=r.id JOIN business_record_versions v ON v.id=f.version_id
     WHERE r.team_id=$1 AND r.record_type_id=$2 AND ${scopePredicate} AND f.position<=$4 ${current}
     ORDER BY ${group},f.position DESC), matching AS (SELECT chosen.*${workColumn} FROM chosen ${join} WHERE NOT withdrawn ${filters.map((f) => ' AND ' + f).join('')}),
     visible AS (SELECT * FROM matching ${rangeFilter})${groups.ctes},
     page AS (SELECT * FROM ${groups.relation} WHERE ($5::bigint IS NULL OR position<$5) ORDER BY position DESC LIMIT $6)
     SELECT (SELECT count(*)::text FROM ${groups.relation}) AS count, ${groups.totals} AS groups, ${groups.label} AS group_label,
     ${measures ? '(SELECT ' + measures + ' FROM ' + groups.relation + ' v)' : 'NULL::jsonb'} AS measure_values,
     ${applied ? '(SELECT count(*) FROM matching v WHERE range_time IS NULL' + groups.filter + ')' : '0'} AS missing_times,
     COALESCE((SELECT jsonb_agg((to_jsonb(p)-'range_time')||jsonb_build_object('position',p.position::text) ORDER BY p.position DESC) FROM page p),'[]'::jsonb) AS items`,
      values,
    )
    const row = result.rows[0]!,
      knownCount = Number(row.count),
      rows = row.items.slice(0, input.limit).map((r) => ({
        recordId: r.recordId,
        recordVersionId: r.recordVersionId,
        factId: r.factId,
        sourceId: r.sourceId,
        externalId: r.externalId,
        position: r.position,
        ...(r.work ? { work: r.work } : {}),
        fields: Object.fromEntries(
          view.columns.filter((k) => Object.hasOwn(r.fields, k)).map((k) => [k, r.fields[k]!]),
        ),
      }))
    const incomplete =
      pendingInputs.length > 0 ||
      Number(row.missing_times) > 0 ||
      !['covered', 'local'].includes(sourceCoverage.state)
    return {
      viewId: item.id,
      viewRevision: item.settingsRevision,
      typeRevision: type.settingsRevision,
      versionId: item.versionId,
      title: resource.title,
      columns: view.columns,
      columnTitles,
      ...(Object.keys(referenceColumns).length ? { referenceColumns } : {}),
      through,
      count: incomplete && knownCount === 0 ? null : knownCount,
      knownCount,
      ...(view.measures && row.measure_values
        ? {
            measures: view.measures.map((measure, index) => {
              const result = row.measure_values![index]!
              return {
                ...measure,
                ...result,
                value: incomplete && knownCount === 0 ? null : result.value,
              }
            }),
          }
        : {}),
      coverage: sourceCoverage,
      pendingInputs,
      rows,
      nextBefore: row.items.length > input.limit ? rows.at(-1)!.position : null,
      ...(applied ? { timeWindow: { ...applied, missingTimes: Number(row.missing_times) } } : {}),
      ...(row.groups && view.dimension
        ? {
            groups: {
              ...row.groups,
              field: view.dimension.field,
              bucket: view.dimension.bucket,
              membership: type.resource.definition.fields.some(
                (f) =>
                  f.key === view.dimension!.field && (f.type === 'list' || f.type === 'multi-enum'),
              ),
            },
          }
        : {}),
      ...(view.dimension &&
      (row.group_label !== null || (input.groupKey === 'missing' && knownCount > 0))
        ? {
            selectedGroup: {
              field: view.dimension.field,
              bucket: view.dimension.bucket,
              value: row.group_label,
            },
          }
        : {}),
    }
  }
  async query(
    owner: TeamScope,
    team: string,
    id: string,
    input: Options,
    kind: 'business-view' | 'record-type' | 'dashboard',
    shareProof?: string,
  ) {
    return this.ctx.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      const { through, at } = await this.snapshot(client, owner, team, input)
      const resources = await this.ctx.teamResources.adopted(client, team),
        item = resources.find((r) => r.id === id)
      if (!item || item.resource.kind !== kind) throw new HttpError(404, 'view_not_found')
      if (item.resource.kind !== 'dashboard')
        return this.read(client, team, resources, item, input, through, timeWindow(input.range, at))
      if (input.groupKey !== null) throw new HttpError(400, 'unexpected_dashboard_group')
      if (input.viewRevision != null || input.typeRevision != null)
        throw new HttpError(400, 'invalid_presentation_revision')
      const configuredCards =
        item.settings?.kind === 'dashboard' ? item.settings.cards : item.resource.definition.cards
      const definition = item.resource.definition.timeRange
      if (input.range !== null && !definition?.options.includes(input.range))
        throw new HttpError(400, 'invalid_dashboard_time_range')
      const selected = input.range ?? definition?.default ?? 'all'
      const window = timeWindow(selected, at)
      const cards: BusinessDashboardPage['cards'] = []
      for (const card of configuredCards) {
        const target = resolved(resources, item.resource, card.view)
        if (!target) throw new HttpError(409, 'dashboard_view_missing')
        const view = await this.read(
          client,
          team,
          resources,
          target,
          {
            ...input,
            limit: card.display === 'list' || card.display === 'table' ? input.limit : 1,
          },
          through,
          window,
          ['bar', 'line', 'pie', 'table'].includes(card.display),
        )
        cards.push({
          title: card.title,
          display: card.display,
          ...(card.layout ? { layout: card.layout } : {}),
          ...(definition
            ? {
                timeBound:
                  target.resource.kind === 'business-view' &&
                  !!target.resource.definition.timeField,
              }
            : {}),
          view,
        })
      }
      const board: BusinessDashboardPage = {
        id: item.id,
        version: item.resource.version,
        presentationRevision: item.settingsRevision,
        versionId: item.versionId,
        title: item.resource.title,
        through,
        cards,
        ...(definition ? { timeRange: { options: definition.options, selected, at } } : {}),
      }
      if (shareProof === undefined) return board
      return captureDashboard(
        team,
        input.employee,
        at,
        board,
        shareProof,
        async (index, before) => {
          const target = resources.find((r) => r.id === cards[index]!.view.viewId)
          if (!target || target.resource.kind !== 'business-view')
            throw new HttpError(409, 'dashboard_view_missing')
          const recordType = resolved(
            resources,
            target.resource,
            target.resource.definition.recordType,
          )
          if (recordType?.resource.kind !== 'record-type')
            throw new HttpError(409, 'view_record_type_missing')
          const page = await this.read(
            client,
            team,
            resources,
            target,
            { ...input, limit: 32, before },
            through,
            window,
          )
          return { typeId: recordType.id, page }
        },
      )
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
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/dashboards/:id/share',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request),
          input = options(url)
        const proof = url.searchParams.get('boardDigest')
        if (
          !proof ||
          !/^[a-f0-9]{64}$/.test(proof) ||
          !input.through ||
          !input.at ||
          input.before !== null
        )
          throw new HttpError(422, 'invalid_dashboard_share')
        return views.query(owner, params.team!, params.id!, input, 'dashboard', proof)
      },
    )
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
