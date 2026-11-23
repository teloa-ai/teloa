import { z } from 'zod'

export const newConversationInput = z.strictObject({ requestId: z.uuid().optional() })
export const conversationDirectoryQuery = z.strictObject({
  kind: z.enum(['all', 'assistant', 'employee']).default('all'),
  folder: z.union([z.uuid(), z.literal('unfiled')]).optional(),
  query: z
    .string()
    .trim()
    .max(240)
    .refine((value) => !value.includes('\0'))
    .default(''),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z
    .string()
    .max(700)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
})
export const conversationDirectoryCursor = z.strictObject({
  key: z.hash('sha256'),
  updated: z.iso.datetime(),
  id: z.uuid(),
})
export type ConversationDirectoryQuery = z.infer<typeof conversationDirectoryQuery>
export interface ConversationDirectoryItem {
  id: string
  employee: import('./employee-dialogues.ts').DialogueEmployee | null
  folderId: string | null
  isPrimary: boolean
  title: string | null
  updatedAt: string
  match: { messageId: string; snippet: string } | null
}
