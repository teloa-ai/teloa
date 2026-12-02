import { z } from 'zod'
import { assignmentBudget } from './turns.ts'

export const recordAssignment = z.strictObject({
  requestId: z.uuid(),
  planId: z.uuid(),
  factId: z.uuid(),
  action: z.enum(['assign', 'recheck', 'backfill']),
  goal: z.string().trim().min(1).max(8000).optional(),
  budget: assignmentBudget.optional(),
  via: z
    .strictObject({
      actionId: z.uuid(),
      actionVersionId: z.uuid(),
      recordVersionId: z.uuid(),
      employeeId: z.uuid(),
    })
    .optional(),
})
export type RecordAssignment = z.infer<typeof recordAssignment>
export const assignTeamTask = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  employeeId: z.uuid(),
  title: z.string().trim().min(1).max(160),
  goal: z.string().trim().min(1).max(8000),
  criteria: z.string().trim().min(1).max(4000),
  budget: assignmentBudget.optional(),
})
export type AssignTeamTask = z.infer<typeof assignTeamTask>
export type TeamTaskReceipt = { requestId: string; taskId: string; teamId: string; projectId: null }
export const assignmentState = z.enum([
  'pending',
  'running',
  'waiting',
  'blocked',
  'awaiting-review',
  'completed',
  'paused',
  'cancelled',
])
export type AssignmentState = z.infer<typeof assignmentState>
export const reviewMethod = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('owner') }),
  z.strictObject({ kind: z.literal('automatic') }),
  z.strictObject({ kind: z.literal('employee'), employeeId: z.uuid() }),
])
export type ReviewMethod = z.infer<typeof reviewMethod> | { kind: 'direct' }
export interface PlanOccurrence {
  id: string
  missedCount: number
  scheduledAt: string
  timezone: string
  localTime: string
}
export interface PlanOccurrencePage {
  planId: string
  teamId: string
  applied: boolean
  problem: string | null
  items: (PlanOccurrence & {
    state: 'queued' | 'assigned' | 'skipped'
    reason: string | null
    taskId: string | null
  })[]
  next: string | null
}
export interface PlanScheduleSummary {
  planId: string
  teamId: string
  state:
    | 'scheduled'
    | 'paused'
    | 'team-archived'
    | 'background-paused'
    | 'pending'
    | 'invalid'
    | 'unverified'
    | 'no-next'
  asOf: string
  checkedAt: string | null
  timezone: string | null
  nextAt: string | null
  latest: PlanOccurrencePage['items'][number] | null
  lastSkipped: PlanOccurrencePage['items'][number] | null
}
export type DirectWorkBrief = {
  id: string
  goal: string
  criteria: string
} & (
  | { kind: 'project'; projectId: string }
  | { kind: 'handoff'; projectId: string | null }
  | { kind: 'external' | 'conversation' | 'group' | 'manual'; projectId: null }
)
interface WorkAssignment {
  ownerHandles: boolean
  taskId: string
  teamId: string
  conversationId: string
  title: string
  state: AssignmentState
  employeeId: string | null
  round: number
  parentTaskId: string | null
  previousTaskId: string | null
  reviewer: ReviewMethod
  createdAt: string
}
type PlannedAssignment = {
  employeeId: string
  planId: string
  templateId: string
  templateVersionId: string
  brief?: null
}
export type AssignmentSummary = WorkAssignment &
  (
    | (PlannedAssignment & {
        recordId: string
        factId: string
        recordVersionId: string
        occurrence: null
      })
    | (PlannedAssignment & {
        recordId: null
        factId: null
        recordVersionId: null
        occurrence: PlanOccurrence
      })
    | {
        brief: DirectWorkBrief
        planId: null
        templateId: null
        templateVersionId: null
        recordId: null
        factId: null
        recordVersionId: null
        occurrence: null
      }
  )
export interface AssignmentAction {
  id: string
  versionId: string
  title: string
  assignees: { planId: string; employeeId: string; name: string; available: boolean }[]
}
