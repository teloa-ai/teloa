import { z } from 'zod'

const body = z
  .string()
  .trim()
  .min(1)
  .max(8000)
  .refine((s) => !s.includes('\0'))
const reason = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine((s) => !s.includes('\0'))
export const openGroupReplyDraft = z.strictObject({ requestId: z.uuid(), body: body.optional() })
export const groupReplyEdit = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().positive(),
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('edit'), body }),
    z.strictObject({ kind: z.literal('return'), reason }),
    z.strictObject({ kind: z.literal('send'), bodyDigest: z.hash('sha256') }),
  ]),
})
export const askGroupReply = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().positive(),
  instruction: reason,
})
export type GroupReplyEdit = z.infer<typeof groupReplyEdit>
export type AskGroupReply = z.infer<typeof askGroupReply>
export interface GroupReplyAnswer {
  id: string
  requestId: string
  basis: number
  instruction: string
  state: string
  body: string | null
}
export interface GroupReplyEdition {
  revision: number
  body: string
  reason: string | null
  state: 'draft' | 'returned' | 'sent'
}
export interface GroupReplyDraft extends GroupReplyEdition {
  id: string
  groupId: string
  groupName: string
  sourceMessageId: string
  sourceText: string
  bodyDigest: string
  sentMessageId: string | null
  sentPosition: string | null
}
export interface GroupReplyWorkspace {
  draft: GroupReplyDraft
  answer: GroupReplyAnswer | null
}
