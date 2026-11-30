import { z } from 'zod'
import type { TeamExportPreview } from './export.ts'
import { resourceRef, type ResourceRef } from './definitions.ts'
import type { TeamPreview } from './workbench.ts'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const draftText = z.string().max(900000)
const excerpt = { start: z.int().nonnegative(), end: z.int().positive(), digest }
const assistantMessageSource = z.strictObject({
  kind: z.literal('assistant-message'),
  conversationId: z.uuid(),
  messageId: z.uuid(),
  ...excerpt,
})
const inputSource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('manual'), document: draftText }),
  assistantMessageSource,
  z.strictObject({ kind: z.literal('draft-answer'), questionId: z.uuid(), ...excerpt }),
])
export const createResourceDraft = z.strictObject({
  requestId: z.uuid(),
  teamId: z.uuid().nullable(),
  title: z.string().trim().min(1).max(240),
  origin: z.enum([
    'home',
    'business',
    'market',
    'employees',
    'work',
    'plans',
    'library',
    'conversation',
  ]),
  source: inputSource,
})
export const editResourceDraft = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().positive(),
  title: z.string().trim().min(1).max(240),
  source: inputSource,
})
export const discardResourceDraft = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().positive(),
})
export const askResourceDraft = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().positive(),
  instruction: z.string().trim().min(1).max(16000),
})
export type AskResourceDraft = z.infer<typeof askResourceDraft>
export type ResourceDraftAnswer = {
  id: string
  requestId: string
  revision: number
  instruction: string
  state: string
  executionId: string | null
  body: string | null
  savedExcerpt: { revision: number; start: number; end: number; digest: string } | null
}
export const previewResourceDraft = z.strictObject({
  expectedRevision: z.int().positive(),
  selected: z.array(resourceRef).min(1).max(512).optional(),
})
export const adoptResourceDraft = previewResourceDraft.extend({
  requestId: z.uuid(),
  previewDigest: digest,
  createAnother: z.boolean(),
})
export type ResourceDraftSource = z.infer<typeof inputSource>
export type CreateResourceDraft = z.infer<typeof createResourceDraft>
export type EditResourceDraft = z.infer<typeof editResourceDraft>
export type PreviewResourceDraft = z.infer<typeof previewResourceDraft>
export type AdoptResourceDraft = z.infer<typeof adoptResourceDraft>
export const resourceDraftReceipt = z.strictObject({
  id: z.uuid(),
  revision: z.int().positive(),
  status: z.enum(['draft', 'adopted', 'discarded']),
  teamId: z.uuid().nullable(),
  preparationId: z.uuid().nullable(),
})
export const resourceDraftRequestReceipt = z.strictObject({
  requestId: z.uuid(),
  digest,
  receipt: resourceDraftReceipt,
})
export type ResourceDraftReceipt = z.infer<typeof resourceDraftReceipt>
export type ResourceDraftSummary = ResourceDraftReceipt & {
  title: string
  origin: CreateResourceDraft['origin']
  targetTeamId: string | null
  updatedAt: string
  position: string
}
export type ResourceDraft = ResourceDraftSummary & {
  document: string
  originConversationId: string | null
  originMessageId: string | null
  source: Exclude<ResourceDraftSource, { kind: 'manual' }> | { kind: 'manual' }
}
/** The edition the owner saved from a specific reply. Later edits have their own source. */
export const replyDraftCard = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  revision: z.int().positive(),
  targetTeamId: z.uuid().nullable(),
  source: assistantMessageSource,
})
export type ReplyDraftCard = z.infer<typeof replyDraftCard>
export interface ReplyDraftCardPage {
  conversationId: string
  items: ReplyDraftCard[]
  next: string | null
}
export const savedReplyDraftEdition = z.object({
  draftId: z.uuid(),
  revision: z.int().positive(),
  title: z.string(),
  source: assistantMessageSource,
  document: draftText,
})
export type ResourceDraftPreview = TeamPreview & {
  previewDigest: string
  revision: number
  targetTeamId: string | null
  targetName: string
  canAdopt: boolean
}

export const draftFileSelection = z.strictObject({
  selected: z.array(resourceRef).min(1).max(512),
})
export const draftFileDownload = draftFileSelection.extend({ digest })
export type DraftFilePreview = TeamExportPreview & {
  description: string
  revision: number
  missing: TeamPreview['missing']
  omittedHandoffs: string[]
  omittedPresentations: ResourceRef[]
}
