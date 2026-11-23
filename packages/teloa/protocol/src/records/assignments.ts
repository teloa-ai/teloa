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
export type AssignmentState =
  | 'pending'
  | 'running'
  | 'waiting'
  | 'blocked'
  | 'awaiting-review'
  | 'completed'
  | 'paused'
  | 'cancelled'
export const reviewMethod = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('owner') }),
  z.strictObject({ kind: z.literal('automatic') }),
  z.strictObject({ kind: z.literal('employee'), employeeId: z.uuid() }),
])
export type ReviewMethod = z.infer<typeof reviewMethod>
export interface PlanOccurrence {
  id: string
  missedCount: number
  scheduledAt: string
  timezone: string
  localTime: string
}
export interface PlanOccurrencePage {
  applied: boolean
  problem: string | null
  items: (PlanOccurrence & {
    state: 'queued' | 'assigned' | 'skipped'
    reason: string | null
    taskId: string | null
  })[]
  next: string | null
}
interface WorkAssignment {
  ownerHandles: boolean
  taskId: string
  teamId: string
  conversationId: string
  title: string
  state: AssignmentState
  planId: string
  templateId: string
  templateVersionId: string
  employeeId: string
  round: number
  parentTaskId: string | null
  previousTaskId: string | null
  reviewer: ReviewMethod
  createdAt: string
}
export type AssignmentSummary = WorkAssignment &
  (
    | { recordId: string; factId: string; recordVersionId: string; occurrence: null }
    | { recordId: null; factId: null; recordVersionId: null; occurrence: PlanOccurrence }
  )
export interface AssignmentAction {
  id: string
  versionId: string
  title: string
  assignees: { planId: string; employeeId: string; name: string; available: boolean }[]
}
