import { z } from 'zod'
import { canonicalJson } from '../canonical-json.ts'
import { assignmentState } from './assignments.ts'
import type { DeliveryActor, DeliveryCommand } from './delivery.ts'
import type { ChangeTaskResponsibility } from './task-responsibility.ts'
import type { AssignmentControl } from './turns.ts'

export const taskReceiptKind = z.enum(['control', 'delivery', 'responsibility'])
export type TaskReceiptKind = z.infer<typeof taskReceiptKind>
export type TaskReceiptInput = AssignmentControl | DeliveryCommand | ChangeTaskResponsibility
export const taskControlReceipt = z.strictObject({ taskId: z.uuid(), state: assignmentState })
export const taskReceiptLookup = z.strictObject({
  requestId: z.uuid(),
  proof: z.string().regex(/^[a-f0-9]{64}$/),
})
const assignmentRequest = taskReceiptLookup.extend({ teamId: z.uuid() })
export const recordAssignmentReceipt = z.discriminatedUnion('state', [
  assignmentRequest.extend({ state: z.literal('missing') }),
  assignmentRequest.extend({ state: z.literal('received'), taskId: z.uuid() }),
])
const identity = taskReceiptLookup.extend({
  taskId: z.uuid(),
  teamId: z.uuid(),
  kind: taskReceiptKind,
})
export const taskCommandReceipt = z.discriminatedUnion('state', [
  identity.extend({ state: z.literal('missing') }),
  identity.extend({ state: z.literal('received'), result: z.unknown() }),
])

/** A lookup must hash the same input and actor fields as the corresponding write. */
export function taskCommandInputJson(
  kind: TaskReceiptKind,
  actor: DeliveryActor,
  taskId: string,
  input: TaskReceiptInput,
) {
  if (kind === 'control') return canonicalJson({ taskId, input })
  if (kind === 'responsibility') return canonicalJson([actor.id, taskId, input])
  return canonicalJson({ actor, taskId, input })
}
