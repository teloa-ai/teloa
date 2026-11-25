import { z } from 'zod'

const identifier = z.string().trim().min(1).max(512)
const instant = z.iso.datetime({ offset: true })
export const businessValue = z.union([
  z.string().max(32768),
  z.number(),
  z.boolean(),
  z.array(z.string().max(1024)).max(256),
])
export type BusinessFields = Record<string, z.infer<typeof businessValue>>
export const sourceReading = z.strictObject({
  eventKey: identifier,
  externalId: identifier,
  revision: identifier,
  order: z
    .string()
    .regex(/^(0|[1-9]\d{0,29})$/)
    .nullable(),
  occurredAt: instant.nullable(),
  withdrawn: z.boolean(),
  fields: z.record(z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/), businessValue),
})
export type SourceReading = z.infer<typeof sourceReading>
export const sourceInstanceInput = z.strictObject({
  requestId: z.uuid(),
  name: z.string().trim().min(1).max(240),
  definitionId: z.uuid(),
  connectionId: z.uuid(),
  collectorId: z.uuid(),
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('platform') }),
    z.strictObject({ kind: z.literal('node'), nodeId: z.uuid() }),
  ]),
})
export type SourceInstanceInput = z.infer<typeof sourceInstanceInput>
export const sourceScheduleInput = z.strictObject({
  enabled: z.boolean(),
  everySeconds: z.int().min(1).max(2147483647),
  expectedRevision: z.int().nonnegative(),
})
export type SourceScheduleInput = z.infer<typeof sourceScheduleInput>
const cursor = z.string().min(1).max(8192).nullable()
const period = z
  .strictObject({ from: instant, to: instant })
  .refine((p) => Date.parse(p.from) <= Date.parse(p.to))
export const sourcePage = z.strictObject({
  batchKey: identifier,
  cursor,
  nextCursor: cursor,
  coverage: period.nullable(),
  gaps: z
    .array(
      z.strictObject({
        period: period.nullable(),
        reason: z.enum(['source-unavailable', 'history-expired', 'incomplete-range']),
      }),
    )
    .max(32),
  readings: z.array(sourceReading).max(256),
})
export type SourcePage = z.infer<typeof sourcePage>
export const historyFeed = z.strictObject({
  format: z.literal('teloa.changes/v1'),
  batchKey: identifier,
  nextCursor: cursor,
  hasMore: z.boolean(),
  coverage: sourcePage.shape.coverage,
  gaps: sourcePage.shape.gaps,
  items: z
    .array(
      z.strictObject({
        eventKey: identifier,
        revision: identifier,
        order: sourceReading.shape.order,
        record: z.record(z.string().min(1).max(256), z.unknown()),
      }),
    )
    .max(256),
})
export interface BusinessFact {
  id: string
  position: string
  workspaceId: string
  teamId: string
  sourceId: string | null
  ruleId: string | null
  author:
    | { kind: 'owner'; id: string; adoptedChangeId?: string }
    | { kind: 'employee'; id: string; taskId: string; turnId: string }
    | null
  recordTypeId: string
  recordTypeVersionId: string
  sourceVersionId: string | null
  recordId: string
  recordVersionId: string
  externalId: string | null
  sourceRevision: string | null
  version: number
  occurredAt: string | null
  observedAt: string
  withdrawn: boolean
  disposition: 'current-at-ingest' | 'historical' | 'order-unknown'
  fields: BusinessFields
}

/** Whether a pinned fact is still current belongs to the read, not to the immutable fact. */
export interface BusinessVersionRead {
  fact: BusinessFact
  isCurrent: boolean
}

export type BusinessRecordReference = Pick<
  BusinessFact,
  'id' | 'recordId' | 'recordVersionId' | 'version'
> & { title: string }
