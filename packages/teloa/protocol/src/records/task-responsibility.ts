import { z } from 'zod'
import type { AssignmentState } from './assignments.ts'

const employeeChoice = z.strictObject({
  kind: z.literal('employee'),
  employeeId: z.uuid(),
  profileRevision: z.int().nonnegative(),
  lifecycleRevision: z.int().nonnegative(),
})
export const changeTaskResponsibility = z.strictObject({
  requestId: z.uuid(),
  expected: z.string().regex(/^[a-f0-9]{64}$/),
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('owner') }),
    employeeChoice,
  ]),
  note: z.string().trim().min(1).max(4000),
})
export type ChangeTaskResponsibility = z.infer<typeof changeTaskResponsibility>
export type TaskSuccessor = Omit<z.infer<typeof employeeChoice>, 'kind'> & { name: string }
export interface TaskAssigneeReceipt {
  taskId: string
  revision: number
  previousEmployeeId: string | null
  previousEmployeeName: string | null
  employeeName: string | null
  employeeId: string | null
  note: string
  changedAt: string
  state: AssignmentState
}
export interface TaskResponsibility {
  expected: string
  ownerHandles: boolean
  employeeId: string | null
  employeeName: string | null
  needsSuccessor: boolean
  departureReason: string | null
  canChange: boolean
  reason: 'closed' | 'scope' | 'reconcile' | null
  candidates: TaskSuccessor[]
  history: TaskAssigneeReceipt[]
  nextBefore: number | null
}
