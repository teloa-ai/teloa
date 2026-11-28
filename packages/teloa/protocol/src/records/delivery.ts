import { z } from 'zod'
import { assignmentState, type AssignmentSummary } from './assignments.ts'
import type { BusinessEvidence } from './workbench.ts'

export const evidenceReference = z.strictObject({
  id: z.uuid(),
  recordVersionId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export const workReport = z
  .strictObject({
    title: z.string().trim().min(1).max(240),
    body: z.string().trim().min(1).max(64000),
    basis: z.union([
      z.strictObject({ factId: z.uuid(), recordVersionId: z.uuid() }),
      z.strictObject({ planId: z.uuid(), occurrenceId: z.uuid() }),
      z.strictObject({ briefId: z.uuid() }),
    ]),
    evidence: z.array(evidenceReference).max(64),
    resolutions: z
      .array(z.strictObject({ gapId: z.uuid(), evidence: z.array(z.uuid()).min(1).max(64) }))
      .max(64)
      .optional(),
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
      new Set(value.gaps.map((g) => g.key)).size === value.gaps.length &&
      (!value.resolutions ||
        (new Set(value.resolutions.map((r) => r.gapId)).size === value.resolutions.length &&
          value.resolutions.every(
            (r) =>
              new Set(r.evidence).size === r.evidence.length &&
              r.evidence.every((id) => value.evidence.some((e) => e.id === id)),
          ))),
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
export type DeliveryActor = {
  kind: 'owner' | 'employee' | 'assistant' | 'automatic' | 'direct'
  id: string | null
}
export const deliveryReceipt = z.strictObject({
  taskId: z.uuid(),
  reportId: z.uuid().nullable(),
  version: z.int().nonnegative(),
  state: assignmentState,
})
export type DeliveryReceipt = z.infer<typeof deliveryReceipt>
export const reportStatus = z.enum(['submitted', 'returned', 'accepted', 'superseded'])
export interface ReportHeader {
  id: string
  version: number
  title: string
  status: z.infer<typeof reportStatus>
  author: DeliveryActor
  createdAt: string
}
export interface ProjectTaskReport extends Pick<
  ReportHeader,
  'id' | 'title' | 'status' | 'version'
> {
  taskId: string
  teamId: string
  teamName: string
}
export interface ReportDecision {
  decision: 'accept' | 'return' | 'refer' | 'withdraw-review' | 'end-follow-up'
  actor: DeliveryActor
  reason: string
  createdAt: string
}
export interface ReportDetail extends ReportHeader {
  report: WorkReport
  files: BusinessEvidence[]
  decisions: ReportDecision[]
}
export interface WorkDelivery {
  task: AssignmentSummary
  versions: ReportHeader[]
  latestVersion: number
  nextBefore: number | null
}
