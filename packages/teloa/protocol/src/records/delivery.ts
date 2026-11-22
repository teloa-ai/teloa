import { z } from 'zod'
import type { AssignmentState, AssignmentSummary } from './assignments.ts'

const evidenceReference = z.strictObject({
  id: z.uuid(),
  recordVersionId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export const workReport = z
  .strictObject({
    title: z.string().trim().min(1).max(240),
    body: z.string().trim().min(1).max(64000),
    basis: z.strictObject({ factId: z.uuid(), recordVersionId: z.uuid() }),
    evidence: z.array(evidenceReference).max(64),
    gaps: z
      .array(
        z.strictObject({
          key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
          title: z.string().trim().min(1).max(240),
        }),
      )
      .max(64),
  })
  .refine(
    (value) =>
      new Set(value.evidence.map((e) => e.id)).size === value.evidence.length &&
      new Set(value.gaps.map((g) => g.key)).size === value.gaps.length,
    'duplicate_reference',
  )
export type WorkReport = z.infer<typeof workReport>
const request = { requestId: z.uuid() }
const selected = {
  reportId: z.uuid(),
  version: z.int().positive(),
  reason: z.string().trim().min(1).max(4000),
}
export const deliveryCommand = z.discriminatedUnion('action', [
  z.strictObject({ ...request, action: z.literal('take-over') }),
  z.strictObject({ ...request, action: z.literal('review-myself') }),
  z.strictObject({ ...request, action: z.literal('request-revision'), ...selected }),
  z.strictObject({
    ...request,
    action: z.literal('submit'),
    expectedVersion: z.int().nonnegative(),
    report: workReport,
  }),
  z.strictObject({
    ...request,
    action: z.literal('review'),
    ...selected,
    decision: z.enum(['accept', 'return', 'refer']),
  }),
  z.strictObject({ ...request, action: z.literal('withdraw-review'), ...selected }),
])
export type DeliveryCommand = z.infer<typeof deliveryCommand>
export type DeliveryActor = { kind: 'owner' | 'employee' | 'automatic'; id: string | null }
export type DeliveryReceipt = {
  taskId: string
  reportId: string | null
  version: number
  state: AssignmentState
}
export interface ReportHeader {
  id: string
  version: number
  title: string
  status: 'submitted' | 'returned' | 'accepted'
  author: DeliveryActor
  createdAt: string
}
export interface ReportDecision {
  decision: 'accept' | 'return' | 'refer' | 'withdraw-review'
  actor: DeliveryActor
  reason: string
  createdAt: string
}
export interface ReportDetail extends ReportHeader {
  report: WorkReport
  decisions: ReportDecision[]
}
export interface WorkDelivery {
  task: AssignmentSummary
  versions: ReportHeader[]
  latestVersion: number
  nextBefore: number | null
}
