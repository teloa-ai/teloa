import { z } from 'zod'
import { runtimeModel } from './team-work.ts'

export const employeeDialogueCapability = 'employee-dialogue-v1'
export const employeeDialogueInput = z.strictObject({
  executionId: z.uuid(),
  conversationId: z.uuid(),
  inputMessageId: z.uuid(),
  nodeId: z.uuid(),
  teamId: z.uuid(),
  employeeId: z.uuid(),
  accountId: z.uuid(),
  expiresAt: z.iso.datetime(),
  model: runtimeModel,
  canEdit: z.boolean(),
  projectMilestones: z.literal(true).optional(),
  projectAdjustments: z.literal(true).optional(),
  projectRetrospective: z.literal(true).optional(),
  prompt: z
    .string()
    .min(1)
    .max(2 * 1024 * 1024),
})
