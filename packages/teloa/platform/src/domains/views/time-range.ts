import {
  businessTimeRange,
  type BusinessTimeRange,
  type BusinessTimeWindow,
  type TeamResource,
} from '@teloa/protocol'
import { z } from 'zod'
import { HttpError } from '../http/index.ts'

const instant = z.iso.datetime({ offset: true })
const days = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 } as const
type TimeField = NonNullable<
  Extract<TeamResource, { kind: 'business-view' }>['definition']['timeField']
>

export function timeRequest(url: URL) {
  const range = businessTimeRange.nullable().safeParse(url.searchParams.get('range'))
  const at = url.searchParams.get('rangeAt')
  const date = at === null ? null : new Date(at)
  if (
    !range.success ||
    (date &&
      (!instant.safeParse(at).success ||
        !Number.isFinite(date.getTime()) ||
        date.getUTCFullYear() < 1 ||
        date.getUTCFullYear() > 9999))
  )
    throw new HttpError(400, 'invalid_view_time_range')
  return { range: range.data, at: date?.toISOString() ?? null }
}

export function timeWindow(range: BusinessTimeRange | null, at: string): BusinessTimeWindow | null {
  if (range === null || range === 'all') return null
  const from = new Date(Date.parse(at) - days[range] * 86_400_000)
  if (from.getUTCFullYear() < 1) throw new HttpError(400, 'invalid_view_time_range')
  return { range, from: from.toISOString(), to: at }
}

export function viewTimeSql(
  field: TimeField,
  type: Extract<TeamResource, { kind: 'record-type' }>,
  values: unknown[],
) {
  if (field === 'source') return 'f.occurred_at'
  if (field === 'observed') return 'f.observed_at'
  if (!type.definition.fields.some((f) => f.key === field.field && f.type === 'datetime'))
    throw new HttpError(422, 'invalid_view_time_field')
  values.push(field.field)
  const date = '(v.fields->>$' + values.length + '::text)'
  // Older datetime values can lack an offset. Only instants with a known zone belong to a window.
  return `CASE WHEN ${date} ~* '(Z|[+-][0-9]{2}:?[0-9]{2})$' AND pg_input_is_valid(${date},'timestamptz')
      THEN ${date}::timestamptz END`
}
