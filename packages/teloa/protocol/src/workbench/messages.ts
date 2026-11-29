import { maxMessageFiles } from './message-files.ts'
import { assistantMode } from './conversation-directory.ts'
import { z } from 'zod'
export interface ConversationStopTarget {
  executionId: string
  requested: boolean
}
export interface ConversationStopReceipt {
  executionId: string
  commandId: string | null
  state: string
}
export const assistantMessageInput = z
  .strictObject({
    requestId: z.uuid(),
    text: z.string(),
    attachments: z
      .array(z.uuid())
      .min(1)
      .max(maxMessageFiles)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    environmentId: z.uuid().optional(),
    contextRevision: z.int().nonnegative().optional(),
    expectedAssistantMode: assistantMode.optional(),
  })
  .refine((input) => input.text.length > 0 || Boolean(input.attachments?.length))

const messageReceipt = z.object({
  conversationId: z.uuid(),
  requestId: z.uuid(),
  executionId: z.uuid(),
})
export const submittedMessageReceipt = messageReceipt.extend({
  inputMessageId: z.uuid(),
  replyMessageId: z.uuid(),
})
export const storedMessageReceipt = messageReceipt.extend({
  messageId: z.uuid(),
  text: z.string(),
  fileRequestIds: z.array(z.uuid()),
})
