import { z } from 'zod'
import { assignmentState, type AssignmentSummary } from './assignments.ts'
import { businessEvidence } from './workbench.ts'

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
const deliveryActor = z.object({
  kind: z.enum(['owner', 'employee', 'assistant', 'automatic', 'direct']),
  id: z.string().nullable(),
})
export type DeliveryActor = z.infer<typeof deliveryActor>
export const deliveryReceipt = z.strictObject({
  taskId: z.uuid(),
  reportId: z.uuid().nullable(),
  version: z.int().nonnegative(),
  state: assignmentState,
})
export type DeliveryReceipt = z.infer<typeof deliveryReceipt>
export const reportStatus = z.enum(['submitted', 'returned', 'accepted', 'superseded'])
const reportHeader = z.object({
  id: z.uuid(),
  version: z.int().positive(),
  title: z.string(),
  status: reportStatus,
  author: deliveryActor,
  createdAt: z.string(),
})
export type ReportHeader = z.infer<typeof reportHeader>
export interface ProjectTaskReport extends Pick<
  ReportHeader,
  'id' | 'title' | 'status' | 'version'
> {
  projectId: string
  taskId: string
  teamId: string
  teamName: string
}
const reportDecision = z.object({
  decision: z.enum(['accept', 'return', 'refer', 'withdraw-review', 'end-follow-up']),
  actor: deliveryActor,
  reason: z.string(),
  createdAt: z.string(),
})
export type ReportDecision = z.infer<typeof reportDecision>
const reportDetail = reportHeader.extend({
  taskId: z.uuid(),
  report: workReport,
  files: z.array(businessEvidence),
  decisions: z.array(reportDecision),
})
export type ReportDetail = z.infer<typeof reportDetail>

export function readReportEdition(
  value: unknown,
  taskId: string,
  version: number,
  reportId?: string | null,
): ReportDetail | undefined {
  const detail = reportDetail.safeParse(value).data
  if (
    detail?.taskId === taskId &&
    detail.version === version &&
    (!reportId || detail.id === reportId)
  )
    return detail
}

export interface WorkDelivery {
  task: AssignmentSummary
  versions: ReportHeader[]
  latestVersion: number
  nextBefore: number | null
}
