import { z } from 'zod'
const id = z.uuid()
export const publicationSource = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('report'),
    teamId: id,
    taskId: id,
    version: z.int().positive(),
  }),
  z.strictObject({ kind: z.literal('record'), teamId: id, recordId: id, factId: id }),
  z.strictObject({ kind: z.literal('file'), executionId: id, fileId: id }),
])
export const publicationTarget = z.strictObject({ kind: z.enum(['team', 'project']), id })
const distinct = (values: string[]) => new Set(values).size === values.length
export const previewPublication = z.strictObject({
  source: publicationSource,
  target: publicationTarget,
  fields: z.array(z.string().min(1).max(128)).max(128).refine(distinct).default([]),
  attachments: z.array(id).max(64).refine(distinct).default([]),
})
const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const publicationReceiptLookup = z.strictObject({
  kind: z.enum(['publish', 'withdraw']),
  requestId: id,
  proof: digest,
})
export type PublicationReceipt =
  { state: 'received'; id: string; digest: string } | { state: 'missing' }
export const confirmPublication = previewPublication.extend({ requestId: id, digest })
export const withdrawPublication = z.strictObject({
  requestId: id,
  digest,
  reason: z.string().trim().max(2000).default(''),
})
export const publicationFilters = z.strictObject({
  query: z.string().trim().max(200).optional(),
  state: z.enum(['available', 'withdrawn']).optional(),
  kind: z.enum(['team', 'project']).optional(),
  target: id.optional(),
  source: z.enum(['report', 'record', 'file', 'artifact']).optional(),
  origin: id.optional(),
  before: id.optional(),
  asEmployee: id.optional(),
})
export type PublicationSource = z.infer<typeof publicationSource>
export type PublicationTarget = z.infer<typeof publicationTarget>
export type PublicationSelection = z.infer<typeof previewPublication>
export type PublicationCommand = z.infer<typeof confirmPublication>
export type PublicationFilters = z.infer<typeof publicationFilters>
export interface PublicationFile {
  id: string
  title: string
  bytes: number
  digest: string
}
export interface PublicationContent {
  body: string | null
  fields: Record<string, unknown>
  files: PublicationFile[]
}
export interface PublicationPreview {
  title: string
  version: number
  targetName: string
  digest: string
  content: PublicationContent
}
export interface PublicationRow {
  id: string
  title: string
  version: number
  sourceKind: PublicationSource['kind']
  target: PublicationTarget
  targetName: string
  digest: string
  publishedAt: string
  withdrawnAt: string | null
}
export interface PublicationDetail extends PublicationRow {
  content: PublicationContent | null
  source: PublicationSource | null
  withdrawalReason: string | null
}
export interface PublicationPage {
  items: PublicationRow[]
  next: string | null
}
