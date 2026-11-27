import { z } from 'zod'

/** Ordinals belong to one execution. Native session IDs, inputs and tool output stay on the Node. */
const ordinal = z.int().positive().max(2147483647)
export const toolActivity = z
  .strictObject({
    id: ordinal,
    group: ordinal,
    parent: ordinal.optional(),
    name: z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,95}$/),
    category: z.enum([
      'read',
      'readImage',
      'search',
      'write',
      'edit',
      'commands',
      'code',
      'webSearch',
      'webFetch',
      'subagents',
      'plan',
      'questions',
      'tools',
    ]),
    state: z.enum(['started', 'succeeded', 'failed', 'unconfirmed']),
  })
  .refine(
    (call) =>
      call.group <= call.id &&
      (call.parent === undefined || (call.parent >= call.group && call.parent < call.id)),
    'invalid_tool_call_order',
  )
export type ToolActivity = z.infer<typeof toolActivity>

export const conversationToolCall = z.strictObject({
  messageId: z.uuid(),
  executionId: z.uuid(),
  call: toolActivity,
})
export type ConversationToolCall = z.infer<typeof conversationToolCall>
export interface ConversationToolPage {
  conversationId: string
  items: ConversationToolCall[]
  next: string | null
}
