import { z } from 'zod'
import type { PlanOccurrence, ReviewMethod } from './assignments.ts'
import { handoffFileReference } from './handoffs.ts'

export const directoryStates = [
  'pending',
  'queued',
  'running',
  'waiting',
  'waiting-approval',
  'awaiting-review',
  'blocked',
  'paused',
  'completed',
  'cancelled',
] as const
export const workDirectoryQuery = z.strictObject({
  team: z.uuid().optional(),
  employee: z.uuid().optional(),
  assignment: z.literal('outstanding').optional(),
  attention: z.literal('required').optional(),
  plan: z.uuid().optional(),
  archived: z.literal('yes').optional(),
  project: z.uuid().optional(),
  group: z.uuid().optional(),
  record: z.uuid().optional(),
  state: z.enum([...directoryStates, 'active']).optional(),
  query: z.string().trim().max(240).default(''),
  cursor: z.string().max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
})
export const directoryCursor = z.strictObject({
  key: z.string().length(64),
  rank: z.int().min(0).max(4),
  updated: z.iso.datetime(),
  id: z.uuid(),
})
export type WorkDirectoryQuery = z.infer<typeof workDirectoryQuery>

export const changePlanArchive = z.strictObject({
  requestId: z.uuid(),
  action: z.enum(['archive', 'restore']),
  expectedArchiveRevision: z.int().nonnegative(),
  expectedVersionId: z.uuid(),
  expectedAssigneeRevision: z.int().nonnegative(),
  expectedTimezone: z.string().max(100).nullable(),
})
export type PlanArchiveReceipt = {
  requestId: string
  planId: string
  teamId: string
  archiveRevision: number
  archivedAt: string | null
}

export const planActivityQuery = z
  .object({
    fromAt: z.iso.datetime({ offset: true }).optional(),
    throughAt: z.iso.datetime({ offset: true }).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine(
    ({ fromAt, throughAt }) =>
      (!fromAt && !throughAt) ||
      (!!fromAt && !!throughAt && Date.parse(fromAt) <= Date.parse(throughAt)),
  )
interface WorkDirectoryRow {
  id: string
  teamId: string
  teamName: string
  title: string
  employeeId: string | null
  employeeName: string | null
  updatedAt: string
}
export interface TaskDirectoryRow extends WorkDirectoryRow {
  projectId: string | null
  briefId: string | null
  briefKind: 'project' | 'handoff' | 'external' | 'conversation' | 'group' | 'manual' | null
  criteria: string | null
  occurrence: PlanOccurrence | null
  state: (typeof directoryStates)[number]
  conversationId: string
  sourceConversationId: string | null
  sourceGroupId: string | null
  sourceMessageId: string | null
  environmentCopyFrom?: string | null
  planId: string | null
  createdAt: string
  round: number | null
  executionState: string | null
  stopping: boolean
  acceptedReport: { id: string; title: string; version: number } | null
  recordId: string | null
  recordVersionId: string | null
  factId: string | null
  templateVersionId: string | null
  reviewer: ReviewMethod | null
  ownerHandles: boolean
  goal: string | null
  attention: 'approval' | 'review' | 'quota' | 'task-assignee' | null
  attentionId: string | null
  executionId: string | null
}
export interface PlanDirectoryRow extends WorkDirectoryRow {
  archivedAt: string | null
  archiveRevision: number
  assigneeRevision: number
  timezone: string | null
  state: 'active' | 'paused'
  versionId: string
  version: string
  description: string
  trigger: 'record-changed' | 'schedule'
  schedule: string | null
  enabledAt: string | null
  pausedAt: string | null
  templateId: string | null
  templateVersionId: string | null
  templateTitle: string | null
  taskCount: number
  optionalCount: number
}
export interface WorkDirectoryPage<T> {
  items: T[]
  next: string | null
  total: number
  /** Present when listing tasks dispatched from one group, including an empty result. */
  sourceGroupId?: string
}
export interface WorkHomeSummary {
  taskCount: number
  planCount: number
  employeeTasks: number
  employees: number
  recent: ({
    id: string
    title: string
    updatedAt: string
  } & (
    | {
        kind: 'task'
        teamId: string
        teamName: string
        employeeName: string | null
        ownerHandles: boolean
        state: TaskDirectoryRow['state']
      }
    | {
        kind: 'conversation'
        teamId: null
        teamName: null
        employeeName: null
        ownerHandles: null
        state: string
      }
  ))[]
}
export interface TaskExecutionRow {
  quotaWait?: import('./turns.ts').WorkQuotaWait
  hasExecutionTeam?: true
  id: string
  state: string
  reason: string | null
  nodeId: string | null
  purpose: 'submit' | 'review' | null
  createdAt: string
  workflowId: string | null
  workflowRunId: string | null
  reportVersion: number | null
  reportId: string | null
  approvalId: string | null
  waitingForEvidence: { reason: string; gaps: { id: string; title: string }[] } | null
}
export interface TaskExecutionPage {
  taskId: string
  items: TaskExecutionRow[]
  next: string | null
}
/** Owner-visible fields from one task turn, kept apart from the full input sent to its Node. */
export const taskRunConfiguration = z.strictObject({
  executionId: z.uuid(),
  messageId: z.uuid(),
  title: z.string(),
  directory: z.string().nullable(),
  issuedAt: z.iso.datetime().nullable(),
  files: z.array(handoffFileReference),
  settings: z
    .strictObject({
      goal: z.string().nullable(),
      criteria: z.string().nullable(),
      model: z.string().nullable(),
    })
    .nullable(),
})
export type TaskRunConfiguration = z.infer<typeof taskRunConfiguration>
export interface PlanInputRow {
  factId: string
  recordId: string
  recordVersionId: string
  externalId: string | null
  position: string
  outcome: 'optional' | 'assigned' | 'skipped'
  reason: string | null
  taskId: string | null
  occurredAt: string | null
}
export interface PlanInputPage {
  planId: string
  teamId: string
  enabled: boolean
  reviewer: ReviewMethod
  position: string
  inputs: PlanInputRow[]
  next: string | null
}
