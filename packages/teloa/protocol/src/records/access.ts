import { z } from 'zod'
export const recordAccessGrant = z.strictObject({
  recordTypeId: z.uuid(),
  sourceId: z.uuid().nullable(),
  evidence: z.boolean(),
})
export type RecordAccessGrant = z.infer<typeof recordAccessGrant>
export const evidenceSubmission = z.strictObject({
  requestId: z.uuid(),
  title: z.string().trim().min(1).max(240),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  content: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('excerpt'), text: z.string().min(1).max(65536) }),
    z.strictObject({ kind: z.literal('attachment'), fileId: z.uuid() }),
  ]),
})
export type EvidenceSubmission = z.infer<typeof evidenceSubmission>
