import { z } from 'zod'
import { businessValue, type SourcePage } from './facts.ts'
import { cardLayout, dashboardDisplay, measure, timeBucket } from '../teams/definitions.ts'
import { businessTimeRange } from './time-range.ts'

const count = z.int().nonnegative()
const instant = z.iso.datetime({ offset: true })
const scalar = z.union([z.string(), z.number(), z.boolean()])
const period = z.object({ from: instant, to: instant })
const viewRow = z.object({
  recordId: z.uuid(),
  recordVersionId: z.uuid(),
  factId: z.uuid(),
  sourceId: z.uuid().nullable(),
  externalId: z.string().nullable(),
  position: z.string(),
  fields: z.record(z.string(), businessValue),
  work: z
    .array(
      z.object({
        taskId: z.uuid(),
        round: count,
        reportId: z.uuid().nullable(),
        reportVersion: count.nullable(),
        followUpId: z.uuid().nullable(),
        openGaps: count,
      }),
    )
    .optional(),
})
export type BusinessViewRow = z.infer<typeof viewRow>

const measureValue = z.object({
  // PostgreSQL numeric retains sums that exceed binary64 precision.
  value: z.string().nullable(),
  samples: count,
})
export type BusinessMeasureValue = z.infer<typeof measureValue>
const measureResult = z.union([
  measure.options[0].extend(measureValue.shape),
  measure.options[1].extend(measureValue.shape),
])
const viewGroups = z.object({
  field: z.string(),
  membership: z.boolean(),
  bucket: timeBucket.optional(),
  total: count,
  missing: count,
  missingValues: z.array(measureValue).optional(),
  rows: z.array(
    z.object({ key: z.string(), value: scalar, count, values: z.array(measureValue).optional() }),
  ),
})
export type BusinessViewGroups = z.infer<typeof viewGroups>

const viewPage = z.object({
  viewId: z.uuid(),
  viewRevision: count,
  typeRevision: count,
  versionId: z.uuid(),
  title: z.string(),
  columns: z.array(z.string()),
  columnTitles: z.record(z.string(), z.string()),
  referenceColumns: z.record(z.string(), z.string().nullable()).optional(),
  through: z.string(),
  count: count.nullable(),
  knownCount: count,
  measures: z.array(measureResult).optional(),
  coverage: z.object({
    state: z.enum(['unconfigured', 'partial', 'unknown', 'covered', 'local']),
    sources: z.array(
      z.object({
        id: z.uuid(),
        lastSuccess: instant.nullable(),
        lastError: z.string().nullable(),
        covered: z.boolean(),
        gap: z.boolean(),
        periods: z.array(period),
      }),
    ),
  }),
  pendingInputs: z.array(z.string()),
  rows: z.array(viewRow),
  nextBefore: z.string().nullable(),
  timeWindow: period
    .extend({ range: businessTimeRange.exclude(['all']), missingTimes: count })
    .optional(),
  groups: viewGroups.optional(),
  selectedGroup: z
    .object({ field: z.string(), bucket: timeBucket.optional(), value: scalar.nullable() })
    .optional(),
})
export type BusinessViewPage = z.infer<typeof viewPage>

export const businessDashboardPage = z.object({
  id: z.uuid(),
  version: z.string().min(1),
  presentationRevision: count,
  title: z.string(),
  versionId: z.uuid(),
  through: z.string(),
  timeRange: z
    .object({ options: z.array(businessTimeRange), selected: businessTimeRange, at: instant })
    .optional(),
  cards: z.array(
    z.object({
      title: z.string(),
      display: dashboardDisplay,
      layout: cardLayout.optional(),
      timeBound: z.boolean().optional(),
      view: viewPage,
    }),
  ),
})
export type BusinessDashboardPage = z.infer<typeof businessDashboardPage>

export const businessEvidence = z.object({
  shared: z.object({ handoffId: z.uuid(), editionId: z.uuid() }).optional(),
  id: z.uuid(),
  title: z.string(),
  teamId: z.uuid(),
  recordId: z.uuid(),
  recordVersionId: z.uuid(),
  createdAt: z.string(),
  bytes: z.int().nonnegative(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export type BusinessEvidence = z.infer<typeof businessEvidence>
export const recordEvidencePage = z
  .object({
    teamId: z.uuid(),
    recordId: z.uuid(),
    recordVersionId: z.uuid(),
    employeeId: z.uuid().nullable(),
    evidence: z.array(businessEvidence),
  })
  .refine((page) =>
    page.evidence.every(
      (file) =>
        file.teamId === page.teamId &&
        file.recordId === page.recordId &&
        file.recordVersionId === page.recordVersionId,
    ),
  )
export type RecordEvidencePage = z.infer<typeof recordEvidencePage>
export interface BusinessSourceStatus {
  id: string
  isExample: boolean
  name: string
  definitionId: string
  ruleId: string
  nodeId: string | null
  effectiveAt: string
  cursor: string | null
  lastSuccess: string | null
  lastError: string | null
}
export interface BusinessSourceSummary extends BusinessSourceStatus {
  recordTypeTitle: string
  currentRecordCount: number
  lastReceivedAt: string | null
}
export interface BusinessSourceProgress {
  workspacePaused: boolean
  rule: BusinessSourceStatus
  schedule: {
    ruleId: string
    enabled: boolean
    everySeconds: number
    revision: number
    appliedRevision: number
  } | null
  lastTick: {
    workflowId: string
    runId: string
    revision: number
    state: 'queued' | 'reading' | 'delegated' | 'complete' | 'skipped' | 'failed'
    reason: string | null
    receipt: { id: string; cursor: string | null; factIds: string[] } | null
    createdAt: string
    finishedAt: string | null
  } | null
  latestJob: {
    id: string
    state: 'waiting' | 'complete' | 'failed'
    fromCursor: string | null
    failure: string | null
    receipt: { hasMore: boolean } | null
    finishedAt: string | null
  } | null
  batches: {
    id: string
    fromCursor: string | null
    nextCursor: string | null
    observedAt: string
    coverage: SourcePage['coverage']
    gaps: SourcePage['gaps']
  }[]
}
