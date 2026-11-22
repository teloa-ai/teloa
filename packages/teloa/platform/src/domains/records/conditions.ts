import type { RecordPredicate } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

/** Both dashboards and plan triggers compare JSON values with the same bound parameters. */
export function recordConditions(
  filters: RecordPredicate[],
  values: unknown[],
  column: 'fields' | 'v.fields' = 'fields',
) {
  const bind = (value: unknown) => {
    values.push(value)
    return '$' + values.length
  }
  return filters.map((filter) => {
    const key = bind(filter.field) + '::text',
      field = '(' + column + ' -> ' + key + ')'
    if (filter.operator === 'exists')
      return (filter.value === false ? 'NOT ' : '') + '(' + column + ' ? ' + key + ')'
    const value = bind(JSON.stringify(filter.value)) + '::jsonb'
    if (filter.operator === 'in') {
      if (!Array.isArray(filter.value)) throw new HttpError(422, 'invalid_view_filter')
      return field + ' IN (SELECT value FROM jsonb_array_elements(' + value + '))'
    }
    return field + (filter.operator === 'eq' ? '=' : '<>') + value
  })
}
