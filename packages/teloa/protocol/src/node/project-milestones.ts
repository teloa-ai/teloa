import { z } from 'zod'
import {
  milestoneDeliveryReceipt,
  submitMilestoneDelivery,
} from '../projects/milestone-deliveries.ts'
import { projectAdjustmentReceipt, submitProjectAdjustment } from '../projects/adjustments.ts'
import {
  projectRetrospectiveReceipt,
  submitProjectRetrospective,
} from '../projects/retrospectives.ts'
import { scopedPublicKey } from './scoped-input.ts'

export const projectMilestoneCapability = 'employee-project-milestones-v1'
export const projectAdjustmentCapability = 'employee-project-adjustments-v1'
export const projectRetrospectiveCapability = 'employee-project-retrospective-v1'
export const projectMilestoneByteLimit = 256 * 1024
export const dialogueMilestonePath = (id: string) =>
  '/node/employee-dialogues/' + id + '/milestones'

export const projectMilestoneCall = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('list') }),
  z.strictObject({
    kind: z.literal('submit'),
    milestoneId: z.uuid(),
    delivery: submitMilestoneDelivery,
  }),
  z.strictObject({ kind: z.literal('propose-adjustment'), adjustment: submitProjectAdjustment }),
  z.strictObject({ kind: z.literal('read-retrospective') }),
  z.strictObject({
    kind: z.literal('submit-retrospective'),
    retrospective: submitProjectRetrospective,
  }),
])
export const signedProjectMilestoneCall = z.strictObject({
  key: scopedPublicKey,
  call: projectMilestoneCall,
})
export const projectMilestoneResult = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('milestones'),
    revision: z.int().nonnegative(),
    items: z
      .array(
        z.strictObject({
          id: z.uuid(),
          title: z.string(),
          acceptance: z.string(),
          final: z.boolean(),
          deliveryId: z.uuid().nullable(),
          version: z.int32().nonnegative(),
          status: z.enum(['missing', 'submitted', 'accepted', 'returned']),
        }),
      )
      .max(50),
  }),
  z.strictObject({ kind: z.literal('submitted'), receipt: milestoneDeliveryReceipt }),
  z.strictObject({ kind: z.literal('adjustment-proposed'), receipt: projectAdjustmentReceipt }),
  z.strictObject({
    kind: z.literal('retrospective'),
    revision: z.int().nonnegative(),
    version: z.int().nonnegative(),
  }),
  z.strictObject({
    kind: z.literal('retrospective-submitted'),
    receipt: projectRetrospectiveReceipt,
  }),
])
export type ProjectMilestoneCall = z.infer<typeof projectMilestoneCall>
export type ProjectMilestoneResult = z.infer<typeof projectMilestoneResult>
