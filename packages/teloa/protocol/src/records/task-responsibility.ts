import { z } from 'zod'
import { assignmentState } from './assignments.ts'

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
export const taskAssigneeReceipt = z.strictObject({
  taskId: z.uuid(),
  revision: z.int().positive(),
  previousEmployeeId: z.uuid().nullable(),
  previousEmployeeName: z.string().nullable(),
  employeeName: z.string().nullable(),
  employeeId: z.uuid().nullable(),
  note: z.string(),
  changedAt: z.iso.datetime({ offset: true }),
  state: assignmentState,
})
export type TaskAssigneeReceipt = z.infer<typeof taskAssigneeReceipt>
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
