import { z } from 'zod'

const source = z.strictObject({
  id: z.uuid(),
  conversationId: z.uuid(),
  messageId: z.uuid(),
  executionId: z.uuid(),
  projectId: z.uuid(),
  employeeId: z.uuid(),
})

export const dialogueMilestoneDeliveryCard = source.extend({
  version: z.int32().positive(),
  title: z.string().min(1).max(160),
  status: z.enum(['submitted', 'accepted', 'returned']),
})
export type DialogueMilestoneDeliveryCard = z.infer<typeof dialogueMilestoneDeliveryCard>
export interface DialogueMilestoneDeliveryPage {
  conversationId: string
  items: DialogueMilestoneDeliveryCard[]
  next: string | null
}

export const dialogueProjectReceiptCard = z.discriminatedUnion('kind', [
  dialogueMilestoneDeliveryCard.extend({ kind: z.literal('milestone') }),
  source.extend({
    kind: z.literal('adjustment'),
    reason: z.string().min(1).max(4000),
    status: z.enum(['proposed', 'adopted', 'returned']),
  }),
  source.extend({ kind: z.literal('retrospective'), version: z.int32().positive() }),
])
export type DialogueProjectReceiptCard = z.infer<typeof dialogueProjectReceiptCard>
export interface DialogueProjectReceiptPage {
  conversationId: string
  items: DialogueProjectReceiptCard[]
  next: string | null
}
