import { z } from 'zod'
import type { DeliveryActor } from './delivery.ts'
export const endGapRequest = z.strictObject({
  requestId: z.uuid(),
  gaps: z
    .array(z.uuid())
    .min(1)
    .max(64)
    .refine((v) => new Set(v).size === v.length),
  reason: z.string().trim().min(1).max(4000),
})
export interface FollowUpGap {
  id: string
  key: string
  title: string
  originReportId: string
  originVersion: number
  status: 'open' | 'verified' | 'ended' | 'inactive'
  acceptedReportId: string | null
  acceptedVersion: number | null
  evidence: { id: string; recordVersionId: string; digest: string }[]
  actor: DeliveryActor | null
  reason: string | null
}
export interface WorkFollowUp {
  parentTaskId: string
  taskId: string | null
  round: number
  gaps: FollowUpGap[]
}
