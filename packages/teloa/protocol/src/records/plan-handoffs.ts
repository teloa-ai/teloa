import { z } from 'zod'

export const handOffPlan = z.strictObject({
  employeeId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  note: z.string().trim().min(1).max(8000),
  requestId: z.uuid(),
})
export type HandOffPlan = z.infer<typeof handOffPlan>
export interface PlanHandoffReceipt {
  planId: string
  revision: number
  previousEmployeeId: string
  employeeId: string
  note: string
  changedAt: string
}
export interface PlanHandoffHistory {
  items: PlanHandoffReceipt[]
  nextBefore: number | null
}
