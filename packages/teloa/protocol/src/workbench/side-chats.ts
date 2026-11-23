import { z } from 'zod'
import { environmentPath } from './environments.ts'
import { revisionDigest } from './working-files.ts'
const text = z
  .string()
  .min(1)
  .max(8192)
  .refine((v) => v.trim().length > 0 && !v.includes('\0'))
export const sideSource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('message'), messageId: z.uuid() }),
  z.strictObject({ kind: z.literal('terminal'), terminalId: z.uuid(), environmentId: z.uuid() }),
  z.strictObject({
    kind: z.literal('file'),
    environmentId: z.uuid(),
    path: environmentPath,
    version: revisionDigest,
    offset: z.int().nonnegative(),
  }),
])
export const openSideChat = z.strictObject({ requestId: z.uuid(), source: sideSource, quote: text })
export const sideQuestion = z.strictObject({ requestId: z.uuid(), text })
export const returnSideText = sideQuestion.extend({ messageId: z.uuid() })
export type SideSource = z.infer<typeof sideSource>
export type OpenSideChat = z.infer<typeof openSideChat>
export type SideQuestion = z.infer<typeof sideQuestion>
export type ReturnSideText = z.infer<typeof returnSideText>
export interface SideChatSummary {
  id: string
  environmentId: string
  quote: string
  createdAt: string
  source: SideSource
}
export interface SideMessage {
  id: string
  role: 'user' | 'assistant'
  body: string
  cursor: string
}
export interface SideChatHistory {
  chat: SideChatSummary
  messages: SideMessage[]
  next: string | null
  latest: { id: string; state: string; reason: string | null } | null
}
