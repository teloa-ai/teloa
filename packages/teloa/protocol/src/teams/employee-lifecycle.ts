import { z } from 'zod'

export const changeEmployeeStatus = z.strictObject({
  requestId: z.uuid(),
  action: z.enum(['pause', 'resume']),
  expectedRevision: z.int().nonnegative(),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .refine((text) => !text.includes('\0')),
})
export type ChangeEmployeeStatus = z.infer<typeof changeEmployeeStatus>
export interface EmployeeStatusReceipt {
  employeeId: string
  revision: number
  status: 'paused' | 'active'
  reason: string
  changedAt: string
}
export interface EmployeeLifecycle {
  employeeId: string
  status: EmployeeStatusReceipt['status'] | 'retired'
  revision: number
  lastChange: EmployeeStatusReceipt | null
}

export const retireEmployee = changeEmployeeStatus.omit({ action: true }).extend({
  confirmName: z
    .string()
    .min(1)
    .max(240)
    .refine((value) => !value.includes('\0')),
})
export type RetireEmployee = z.infer<typeof retireEmployee>
export interface RetirementImpact {
  tasks: number
  plans: number
  reviews: number
  executions: number
  groups: number
}
export interface EmployeeRetirement {
  requestId: string
  expectedRevision: number
  confirmName: string
  reason: string
  requestedAt: string
  completedAt: string | null
}
export interface EmployeeRetirementReview {
  employeeId: string
  name: string
  status: EmployeeLifecycle['status']
  revision: number
  impact: RetirementImpact
  retirement: EmployeeRetirement | null
}
