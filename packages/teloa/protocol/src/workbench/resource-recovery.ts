import { z } from 'zod'

/** A previously accepted user message whose attachments could not reach the selected Node's model. */
export const conversationResourceRecovery = z.strictObject({
  conversationId: z.uuid(),
  items: z
    .array(
      z.strictObject({
        executionId: z.uuid(),
        messageId: z.uuid(),
        cursor: z.string().regex(/^[1-9]\d{0,18}$/),
        turn: z.int().positive(),
        sentAt: z.iso.datetime(),
        text: z.string(),
        attachmentCount: z.int().positive(),
      }),
    )
    .max(10),
  next: z
    .string()
    .regex(/^[1-9]\d{0,18}$/)
    .nullable(),
})
export type ConversationResourceRecovery = z.infer<typeof conversationResourceRecovery>
