import type { TeamResource } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

type Measures = Extract<TeamResource, { kind: 'business-view' }>['definition']['measures']
type RecordType = Extract<TeamResource, { kind: 'record-type' }>

/** All call sites aggregate the same relation of visible facts, with the row aliased as v. */
export function measureValuesSql(measures: Measures, type: RecordType, parameters: unknown[]) {
  if (!measures) return null
  const operations = { sum: 'sum', avg: 'avg', min: 'min', max: 'max' } as const
  const items = measures.map((measure) => {
    if (measure.aggregation === 'count')
      return "jsonb_build_object('value', count(*)::text, 'samples', count(*))"
    if (!type.definition.fields.some((f) => f.key === measure.field && f.type === 'number'))
      throw new HttpError(422, 'invalid_view_measure')
    const field = '$' + parameters.push(measure.field) + '::text'
    const number = `CASE WHEN jsonb_typeof(v.fields -> ${field}) = 'number' THEN (v.fields ->> ${field})::numeric END`
    const total = operations[measure.aggregation] + '(' + number + ')'
    return `jsonb_build_object('value', trim_scale(${total})::text, 'samples', count(${number}))`
  })
  return 'jsonb_build_array(' + items.join(', ') + ')'
}
