import { z } from 'zod'
import type { PlanDirectoryRow } from './directory.ts'

const actionBase = z.strictObject({
  requestId: z.uuid(),
  stateDigest: z.string().regex(/^[a-f0-9]{64}$/),
})
const timezone = z.string().trim().min(1).max(100)
export const changeDialoguePlan = z.discriminatedUnion('action', [
  actionBase.extend({ action: z.literal('pause') }),
  actionBase.extend({ action: z.literal('enable'), timezone: timezone.optional() }),
  actionBase.extend({
    action: z.literal('schedule'),
    timezone,
    time: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    repeat: z
      .union([z.literal('unchanged'), z.literal('daily'), z.int().min(0).max(6)])
      .default('unchanged'),
  }),
])
export type ChangeDialoguePlan = z.infer<typeof changeDialoguePlan>

export interface DialoguePlanIdentity {
  conversationId: string
  messageId: string
  teamId: string
  planId: string
}

export interface DialoguePlanReview extends DialoguePlanIdentity {
  stateDigest: string
  title: string
  teamName: string
  enabled: boolean
  trigger: PlanDirectoryRow['trigger']
  expression: string | null
  timezone: string | null
}

export interface DialoguePlanReceipt extends DialoguePlanIdentity {
  requestId: string
  action: ChangeDialoguePlan['action']
  stateDigest: string
  enabled: boolean
  schedule: string | null
  timezone: string | null
}

export interface DialoguePlanCard extends Pick<
  PlanDirectoryRow,
  | 'id'
  | 'teamId'
  | 'teamName'
  | 'title'
  | 'trigger'
  | 'schedule'
  | 'timezone'
  | 'state'
  | 'employeeName'
  | 'archivedAt'
> {
  messageId: string
  teamArchived: boolean
  backgroundPaused: boolean
  latestAction?: DialoguePlanReceipt | null
}

export interface DialoguePlanPage {
  conversationId: string
  items: DialoguePlanCard[]
  next: string | null
}
