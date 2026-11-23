import { z } from 'zod'
import { runtimeModel } from './team-work.ts'

export const personalModelCapability = 'personal-model-v1'
export const personalModelInput = z.strictObject({
  executionId: z.uuid(),
  conversationId: z.uuid(),
  nodeId: z.uuid(),
  accountId: z.uuid(),
  expiresAt: z.iso.datetime(),
  model: runtimeModel,
})
