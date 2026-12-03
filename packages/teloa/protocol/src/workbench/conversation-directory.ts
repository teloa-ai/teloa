import type { EnvironmentProfile } from './environments.ts'
import { z } from 'zod'

export const assistantMode = z.enum(['standard', 'creator'])
export type AssistantMode = z.infer<typeof assistantMode>
export const newConversationInput = z.strictObject({
  requestId: z.uuid().optional(),
  assistantMode: assistantMode.optional(),
})
export const changeAssistantMode = z.strictObject({
  mode: assistantMode,
  expectedRevision: z.int().nonnegative(),
})
export const assistantModeState = z.object({
  mode: assistantMode,
  revision: z.int().nonnegative(),
  locked: z.boolean(),
})
export type AssistantModeState = z.infer<typeof assistantModeState>
export interface PrivatePresetSettings {
  mode: AssistantMode
  revision: number
  target: {
    id: string
    name: string | null
    kind?: EnvironmentProfile['kind'] | null
    online: boolean
    canRead: boolean
    creator: boolean
  } | null
}
export const presetDocument = z.strictObject({
  mode: assistantMode,
  content: z
    .string()
    .min(1)
    .max(40000)
    .refine((value) => new TextEncoder().encode(JSON.stringify(value)).byteLength <= 40 * 1024),
})
export type PresetDocument = z.infer<typeof presetDocument>
export const ownerConversationTitle = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((s) => !s.includes('\0'))
export const conversationDirectoryQuery = z.strictObject({
  kind: z.enum(['all', 'assistant', 'employee']).default('all'),
  state: z.enum(['active', 'archived']).default('active'),
  project: z.uuid().optional(),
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
  pinned: z.boolean().default(false),
  updated: z.iso.datetime(),
  id: z.uuid(),
})
export type ConversationDirectoryQuery = z.infer<typeof conversationDirectoryQuery>
export interface ConversationDirectoryItem {
  id: string
  employee: import('./employee-dialogues.ts').DialogueEmployee | null
  folderId: string | null
  managementRevision: number
  archived: boolean
  pinned: boolean
  isPrimary: boolean
  includeProjectMemory?: boolean
  title: string | null
  updatedAt: string
  match: { messageId: string; snippet: string } | null
}

export const conversationManagementChange = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  change: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('rename'),
      title: ownerConversationTitle,
    }),
    z.strictObject({ kind: z.literal('archive') }),
    z.strictObject({ kind: z.literal('restore') }),
    z.strictObject({ kind: z.literal('delete') }),
    z.strictObject({ kind: z.literal('pin') }),
    z.strictObject({ kind: z.literal('unpin') }),
  ]),
})
export type ConversationManagementChange = z.infer<typeof conversationManagementChange>
export const copyConversationInput = z
  .strictObject({
    requestId: z.uuid(),
    beforeMessageId: z.uuid().optional(),
    throughMessageId: z.uuid().optional(),
  })
  .refine((input) => !(input.beforeMessageId && input.throughMessageId))
export interface ConversationCopyReceipt {
  requestId: string
  sourceConversationId: string
  conversationId: string
}
export interface ConversationPresentation {
  id: string
  isPrimary: boolean
  title: string | null
  revision: number
  archived: boolean
  /** Only the receipt for a confirmed deletion carries this flag. */
  deleted?: true
  /** Older stored management receipts predate directory pinning. */
  pinned?: boolean
}
