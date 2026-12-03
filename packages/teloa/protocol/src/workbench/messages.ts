import { maxMessageFiles } from './message-files.ts'
import { assistantMode } from './conversation-directory.ts'
import { z } from 'zod'
import type { ConversationSnapshot, VisibleMessage } from './feed.ts'
import { applicationConnectionChoices } from './application-connections.ts'
export interface ConversationStopTarget {
  executionId: string
  requested: boolean
}
export interface ConversationComposerState {
  archived?: true
  stopTarget?: ConversationStopTarget
  latestExecution: ConversationSnapshot['latestExecution']
  hasMessages: boolean
  failedInput: Pick<VisibleMessage, 'id' | 'executionId'> | null
}
export interface ConversationStopReceipt {
  executionId: string
  commandId: string | null
  state: string
}
const distinct = (ids: string[]) => new Set(ids).size === ids.length
export const draftTaskField = z.enum(['title', 'goal', 'criteria'])
export type DraftTaskField = z.infer<typeof draftTaskField>
export const prepareTaskDialogueDraft = z.strictObject({
  requestId: z.uuid(),
  conversationId: z.uuid(),
  fields: z.array(draftTaskField).min(1).max(3).refine(distinct),
})
export interface TaskDialogueDraft {
  id: string
  requestId: string
  taskId: string
  conversationId: string
  fields: { key: DraftTaskField; text: string }[]
}
export interface TaskDialogueDraftRecipients {
  taskId: string
  teamId: string
  employees: { id: string; name: string }[]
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
    reviewFiles: z.literal(true).optional(),
    applicationConnections: applicationConnectionChoices.optional(),
    taskDraftIds: z.array(z.uuid()).min(1).max(8).refine(distinct).optional(),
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
  taskDraftIds: z.array(z.uuid()).optional(),
  reviewFiles: z.literal(true).optional(),
  applicationConnections: applicationConnectionChoices.optional(),
})
