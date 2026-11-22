import { z } from 'zod'
const count = z.int().min(0).max(100000000).nullable()
export const workCapacity = z.strictObject({
  expectedVersion: z.int().positive(),
  totalRounds: count,
  concurrent: z.int().min(1).max(32),
  perNode: z.int().min(1).max(16),
  queueLimit: z.int().min(1).max(4096),
})
export const workBudget = z
  .strictObject({ expectedVersion: z.int().positive(), rounds: count, autoCeiling: count })
  .refine(
    (v) => v.autoCeiling === null || (v.rounds !== null && v.autoCeiling >= v.rounds),
    'invalid_automatic_limit',
  )
export const controlAssignment = z.strictObject({
  requestId: z.uuid(),
  action: z.enum(['pause', 'resume', 'cancel']),
  reason: z.string().trim().min(1).max(2048),
})
export type WorkBudget = z.infer<typeof workBudget>
export type WorkCapacity = z.infer<typeof workCapacity>
export type AssignmentControl = z.infer<typeof controlAssignment>
