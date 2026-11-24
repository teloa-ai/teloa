import { z } from 'zod'
import { localRecordWrite, type LocalRecordReceipt } from './local-writes.ts'
import type { BusinessFields } from './facts.ts'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const revision = z.int().positive()
const fixed = { changeId: z.uuid(), revision, digest }
export const recordChangeState = z.enum(['draft', 'submitted', 'adopted', 'rejected', 'expired'])
export const recordChangeCommand = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('prepare'),
    key: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,95}$/),
    expectedRevision: z.int().nonnegative(),
    title: z.string().trim().min(1).max(240),
    edits: z
      .array(
        z.strictObject({
          factId: z.uuid(),
          fields: localRecordWrite.shape.fields.refine((v) => Object.keys(v).length > 0),
        }),
      )
      .min(1)
      .max(32),
  }),
  z.strictObject({ kind: z.literal('submit'), ...fixed }),
])
export const recordChangeReceipt = z.strictObject({ ...fixed, state: recordChangeState })
export const decideRecordChange = z.strictObject({
  requestId: z.uuid(),
  action: z.enum(['adopt', 'reject']),
  revision,
  digest,
})
export type RecordChangeCommand = z.infer<typeof recordChangeCommand>
export type RecordChangeReceipt = z.infer<typeof recordChangeReceipt>
export type DecideRecordChange = z.infer<typeof decideRecordChange>
export type RecordChangeLine = {
  factId: string
  recordId: string
  recordVersionId: string
  version: number
  recordTypeId: string
  definitionVersionId: string
  typeTitle: string
  labels: Record<string, string>
  before: BusinessFields
  after: BusinessFields
}
export interface RecordChangeSummary extends RecordChangeReceipt {
  teamId: string
  employeeId: string
  taskId: string
  turnId: string
  title: string
  createdAt: string
}
export type RecordChangeItem = Omit<RecordChangeSummary, 'changeId'> & { id: string; count: number }
export interface RecordChangeDetail extends RecordChangeSummary {
  currentRevision: number
  edits: RecordChangeLine[]
  decidedBy: string | null
  results: LocalRecordReceipt[] | null
}
