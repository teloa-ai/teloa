import { z } from 'zod'
import { memorySource } from '../memories/index.ts'

export const privateMemoryCapability = 'private-memory-v1'
export const privateMemoryInput = z.strictObject({
  executionId: z.uuid(),
  conversationId: z.uuid(),
  fingerprint: z.string().regex(/^(?:[a-f0-9]{64})?$/),
  entries: z
    .array(
      z.strictObject({
        id: z.uuid(),
        version: z.int().positive(),
        title: z.string().max(240),
        body: z.string().max(8192),
        evidence: z.array(memorySource).max(6),
      }),
    )
    .max(8),
})
