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
