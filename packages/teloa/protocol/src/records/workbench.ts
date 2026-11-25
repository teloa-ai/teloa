import type { BusinessFields, SourcePage } from './facts.ts'
import type {
  BusinessTimeBucket,
  BusinessViewMeasure,
  DashboardCardLayout,
  DashboardDisplay,
} from '../teams/definitions.ts'
import type { BusinessTimeRange, BusinessTimeWindow } from './time-range.ts'

export interface BusinessViewRow {
  recordId: string
  recordVersionId: string
  factId: string
  sourceId: string | null
  externalId: string | null
  position: string
  fields: BusinessFields
  work?: {
    taskId: string
    round: number
    reportId: string | null
    reportVersion: number | null
    followUpId: string | null
    openGaps: number
  }[]
}
export interface BusinessViewPage {
  viewId: string
  viewRevision: number
  typeRevision: number
  versionId: string
  title: string
  columns: string[]
  columnTitles: Record<string, string>
  referenceColumns?: Record<string, string | null>
  through: string
  count: number | null
  knownCount: number
  measures?: (BusinessViewMeasure & BusinessMeasureValue)[]
  coverage: {
    state: 'unconfigured' | 'partial' | 'unknown' | 'covered' | 'local'
    sources: {
      id: string
      lastSuccess: string | null
      lastError: string | null
      covered: boolean
      gap: boolean
      periods: { from: string; to: string }[]
    }[]
  }
  pendingInputs: string[]
  rows: BusinessViewRow[]
  nextBefore: string | null
  timeWindow?: BusinessTimeWindow & { missingTimes: number }
  groups?: BusinessViewGroups
  selectedGroup?: {
    field: string
    bucket?: BusinessTimeBucket
    value: string | number | boolean | null
  }
}
export interface BusinessViewGroups {
  field: string
  membership: boolean
  bucket?: BusinessTimeBucket
  total: number
  missing: number
  missingValues?: BusinessMeasureValue[]
  rows: {
    key: string
    value: string | number | boolean
    count: number
    values?: BusinessMeasureValue[]
  }[]
}
export interface BusinessMeasureValue {
  /** PostgreSQL numeric in decimal form, including sums outside the binary64 range. */
  value: string | null
  samples: number
}
export interface BusinessDashboardPage {
  id: string
  title: string
  versionId: string
  through: string
  timeRange?: { options: BusinessTimeRange[]; selected: BusinessTimeRange; at: string }
  cards: {
    title: string
    display: DashboardDisplay
    layout?: DashboardCardLayout
    timeBound?: boolean
    view: BusinessViewPage
  }[]
}
export interface BusinessEvidence {
  shared?: { handoffId: string; editionId: string }
  id: string
  title: string
  teamId: string
  recordId: string
  recordVersionId: string
  createdAt: string
  bytes: number
  digest: string
}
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
