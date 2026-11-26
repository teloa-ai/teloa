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
