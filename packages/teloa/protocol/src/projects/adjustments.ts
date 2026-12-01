import { z } from 'zod'

const projectText = (limit: number) =>
  z
    .string()
    .trim()
    .max(limit)
    .refine((value) => !value.includes('\0'))
const uniqueIds = (limit: number) =>
  z
    .array(z.uuid())
    .max(limit)
    .refine((ids) => new Set(ids).size === ids.length)
const proposedMilestones = z
  .array(
    z.strictObject({
      id: z.uuid().optional(),
      title: projectText(160).refine(Boolean),
      acceptance: projectText(4000).refine(Boolean),
      taskIds: uniqueIds(200).optional(),
    }),
  )
  .min(1)
  .max(50)
  .refine((stages) => {
    const ids = stages.flatMap((stage) => (stage.id ? [stage.id] : []))
    return new Set(ids).size === ids.length
  })
export const projectAdjustmentSettings = z
  .strictObject({
    goal: projectText(8000).refine(Boolean).optional(),
    scope: projectText(4000).optional(),
    outOfScope: projectText(4000).optional(),
    dueDate: z.iso.date().nullable().optional(),
    employeeIds: uniqueIds(200).optional(),
    milestones: proposedMilestones.optional(),
  })
  .refine((settings) => Object.values(settings).some((value) => value !== undefined))
export const submitProjectAdjustment = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  settings: projectAdjustmentSettings,
  reason: projectText(4000).refine(Boolean),
  impact: z.strictObject({
    taskIds: uniqueIds(200),
    budget: projectText(4000),
  }),
})
export const reviewProjectAdjustment = z.strictObject({
  requestId: z.uuid(),
  decision: z.enum(['adopt', 'return']),
  reason: projectText(4000).refine(Boolean),
})
export type SubmitProjectAdjustment = z.infer<typeof submitProjectAdjustment>
export type ReviewProjectAdjustment = z.infer<typeof reviewProjectAdjustment>
export type ProjectAdjustmentSettings = z.infer<typeof projectAdjustmentSettings>

export interface ProjectAdjustment {
  id: string
  projectId: string
  projectRevision: number
  authorId: string
  previous: ProjectAdjustmentSettings
  settings: ProjectAdjustmentSettings
  reason: string
  impact: SubmitProjectAdjustment['impact']
  status: 'proposed' | 'adopted' | 'returned'
  createdAt: string
  review: {
    reviewerId: string
    reason: string
    reviewedAt: string
    appliedRevision: number | null
  } | null
}

export interface ProjectAdjustmentDetail extends ProjectAdjustment {
  currentRevision: number
  milestonePlanChanged?: boolean
  members: { id: string; name: string }[]
  tasks: { id: string; teamId: string; title: string }[]
}

export const projectAdjustmentReceipt = z.strictObject({
  id: z.uuid(),
  adjustmentId: z.uuid(),
  revision: z.int().nonnegative(),
})
export type ProjectAdjustmentReceipt = z.infer<typeof projectAdjustmentReceipt>
