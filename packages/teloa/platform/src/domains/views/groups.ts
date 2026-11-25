import type { BusinessViewGroups, TeamResource } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { viewTimeSql } from './time-range.ts'

type View = Extract<TeamResource, { kind: 'business-view' }>['definition']
type RecordType = Extract<TeamResource, { kind: 'record-type' }>
export type GroupTotals = Pick<BusinessViewGroups, 'total' | 'missing' | 'rows' | 'missingValues'>

/** Derive every bucket and its drilldown from the same authorized, deduplicated facts. */
export function viewGroups(
  view: View,
  type: RecordType,
  selection: string | null,
  aggregate: boolean,
  values: unknown[],
  measures: string | null,
) {
  const dimension = view.dimension
  if (selection && !dimension) throw new HttpError(400, 'view_has_no_dimension')
  if (!dimension || (!selection && !aggregate))
    return {
      ctes: '',
      relation: 'visible',
      filter: '',
      totals: 'NULL::jsonb',
      label: 'NULL::jsonb',
    }

  const field = type.definition.fields.find((entry) => entry.key === dimension.field)
  if (!field || (field.type === 'datetime') !== !!dimension.bucket)
    throw new HttpError(422, 'invalid_view_dimension')
  function parameter(value: unknown) {
    values.push(value)
    return '$' + values.length
  }

  let members: string
  if (dimension.bucket) {
    const time = viewTimeSql({ field: field.key }, type, values)
    const bucket = parameter(dimension.bucket)
    members = `SELECT to_jsonb(to_char(date_trunc(${bucket}::text, (${time}) AT TIME ZONE 'UTC'),
      'YYYY-MM-DD"T"HH24:MI:SS"Z"')) AS value`
  } else {
    const value = `(v.fields->${parameter(field.key)}::text)`
    members =
      field.type === 'list' || field.type === 'multi-enum'
        ? `SELECT DISTINCT value FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(${value})='array' THEN ${value} ELSE '[]'::jsonb END)`
        : `SELECT ${value} AS value`
  }
  let ctes = `, members AS (
    SELECT v."factId" AS fact, d.value, encode(sha256(convert_to(d.value::text,'UTF8')),'hex') AS key
    FROM matching v CROSS JOIN LATERAL (${members}) d WHERE d.value IS NOT NULL AND d.value <> 'null'::jsonb
  ), visible_members AS (
    SELECT m.*${measures ? ',v.fields' : ''} FROM members m JOIN visible v ON v."factId"=m.fact
  )`
  const absent = 'NOT EXISTS (SELECT 1 FROM members m WHERE m.fact=v."factId")'
  let filter = '',
    label = 'NULL::jsonb'
  if (selection === 'missing') filter = ` AND ${absent}`
  else if (selection !== null) {
    const key = parameter(selection)
    filter = ` AND EXISTS (SELECT 1 FROM members m WHERE m.fact=v."factId" AND m.key=${key}::text)`
    label = `(SELECT value FROM visible_members WHERE key=${key}::text LIMIT 1)`
  }
  if (filter) ctes += `, selected AS (SELECT v.* FROM visible v WHERE true${filter})`

  let totals = 'NULL::jsonb'
  if (aggregate) {
    const order = dimension.bucket ? 'value, key' : 'count DESC, value, key'
    ctes += `, counts AS (SELECT value,key,count(*) AS count${measures ? ',' + measures + ' AS values' : ''}
      FROM visible_members v GROUP BY value,key),
      displayed AS (SELECT * FROM counts ORDER BY ${order} LIMIT ${parameter(dimension.limit ?? 50)}::int)`
    totals = `jsonb_build_object(
      'total',(SELECT count(*) FROM counts),
      'missing',(SELECT count(*) FROM visible v WHERE ${absent}),
      ${measures ? "'missingValues',(SELECT " + measures + ' FROM visible v WHERE ' + absent + '),' : ''}
      'rows',COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY ${order}) FROM displayed d),'[]'::jsonb))`
  }
  return { ctes, relation: filter ? 'selected' : 'visible', filter, totals, label }
}
