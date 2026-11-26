import { z } from 'zod'
import { resourcePolicy, resourceLimits, type WorkMeter, type MeterReason } from './metering.ts'
const count = z.int().min(0).max(100000000).nullable()
export const workCapacity = z.strictObject({
  expectedVersion: z.int().positive(),
  totalRounds: count,
  resources: resourceLimits.optional(),
  concurrent: z.int().min(1).max(32),
  perNode: z.int().min(1).max(16),
  queueLimit: z.int().min(1).max(4096),
})
export const assignmentBudget = z
  .strictObject({ rounds: count, autoCeiling: count, resources: resourcePolicy.optional() })
  .refine(
    (v) => v.autoCeiling === null || (v.rounds !== null && v.autoCeiling >= v.rounds),
    'invalid_automatic_limit',
  )
export const workBudget = assignmentBudget.safeExtend({ expectedVersion: z.int().positive() })
export const planBudget = workBudget.safeExtend({ assignment: assignmentBudget })
export type AssignmentBudget = z.infer<typeof assignmentBudget>
export type PlanBudget = z.infer<typeof planBudget>
export type QuotaScope = 'work' | 'plan' | 'workspace'
export interface WorkQuotaWait {
  turnId: string
  scope: QuotaScope
  measure: MeterReason
}
export type StoredBudget = AssignmentBudget & { version: number }
export type PlanBudgetView = StoredBudget & {
  assignment: AssignmentBudget
  meter: WorkMeter
  issued: number
  reserved: number
}
export type WorkCapacityView = Omit<WorkCapacity, 'expectedVersion'> & {
  version: number
  meter: WorkMeter
  issued: number
  reserved: number
  active: number
}
export interface WorkRunsView {
  task: import('./assignments.ts').AssignmentSummary
  budget: StoredBudget
  meter: WorkMeter
  issued: number
  reserved: number
  unknownUsage: number
  turns: {
    id: string
    employeeId: string | null
    purpose: 'submit' | 'review'
    status: string
    reason: string | null
    quotaMeasure: MeterReason | null
    quotaScope: QuotaScope | null
    usage: import('./metering.ts').TurnUsage | null
    issuedAt: string | null
    finishedAt: string | null
    modelId: string | null
    nodeId: string | null
    workflowId: string | null
  }[]
}
export const controlAssignment = z.strictObject({
  requestId: z.uuid(),
  action: z.enum(['pause', 'resume', 'cancel']),
  reason: z.string().trim().min(1).max(2048),
})
export type WorkBudget = z.infer<typeof workBudget>
export type WorkCapacity = z.infer<typeof workCapacity>
export type AssignmentControl = z.infer<typeof controlAssignment>
export const backgroundCommand = z.strictObject({
  requestId: z.uuid(),
  expectedVersion: z.int().positive(),
  action: z.enum(['pause', 'resume']),
  reason: z.string().trim().max(2048).default(''),
})
export type BackgroundCommand = z.infer<typeof backgroundCommand>
export interface BackgroundStatus {
  paused: boolean
  version: number
  changedAt: string | null
  modelCalls: number
  applications: number
  sourceReads: number
  needsReview: number
}
