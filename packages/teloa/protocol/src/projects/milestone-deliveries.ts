import { z } from 'zod'

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\0'))
const version = z.int32().positive()
export const submitMilestoneDelivery = z
  .strictObject({
    requestId: z.uuid(),
    expectedRevision: z.int().nonnegative(),
    baseVersion: z.int32().min(0).max(2147483646),
    title: text(160),
    body: text(32000),
    reports: z.array(z.strictObject({ taskId: z.uuid(), version })).max(100),
  })
  .refine(({ reports }) => new Set(reports.map((report) => report.taskId)).size === reports.length)
export const reviewMilestoneDelivery = z.strictObject({
  requestId: z.uuid(),
  decision: z.enum(['accept', 'return']),
  checks: z.array(z.boolean()).max(4000),
  reason: text(4000),
})
export type SubmitMilestoneDelivery = z.infer<typeof submitMilestoneDelivery>
export type ReviewMilestoneDelivery = z.infer<typeof reviewMilestoneDelivery>
export interface MilestoneDelivery {
  id: string
  projectId: string
  milestoneId: string
  version: number
  title: string
  body: string
  criteria: string[]
  author: { kind: 'owner' | 'employee'; id: string }
  final: boolean
  status: 'submitted' | 'accepted' | 'returned'
  createdAt: string
  reports: { reportId: string; version: number; taskId: string; teamId: string; title: string }[]
  review: { reviewerId: string; checks: boolean[]; reason: string; reviewedAt: string } | null
}
export const milestoneDeliveryReceipt = z.strictObject({
  id: z.uuid(),
  revision: z.int().nonnegative(),
  deliveryId: z.uuid(),
  version,
})
export type MilestoneDeliveryReceipt = z.infer<typeof milestoneDeliveryReceipt>
export const dialogueMilestoneDeliveryCard = z.strictObject({
  id: z.uuid(),
  conversationId: z.uuid(),
  messageId: z.uuid(),
  executionId: z.uuid(),
  projectId: z.uuid(),
  employeeId: z.uuid(),
  version,
  title: text(160),
  status: z.enum(['submitted', 'accepted', 'returned']),
})
export type DialogueMilestoneDeliveryCard = z.infer<typeof dialogueMilestoneDeliveryCard>
export interface DialogueMilestoneDeliveryPage {
  conversationId: string
  items: DialogueMilestoneDeliveryCard[]
  next: string | null
}
export interface MilestoneDeliveryHistory {
  items: Pick<MilestoneDelivery, 'id' | 'version' | 'title' | 'final' | 'status' | 'createdAt'>[]
  next: number | null
}
