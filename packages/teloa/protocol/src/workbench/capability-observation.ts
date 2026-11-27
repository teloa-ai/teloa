import { z } from 'zod'
import { eventSizeLimit } from '../file-limits.ts'

export const capabilityToolName = 'teloa_capabilities'
const label = z.strictObject({
  name: z.string().min(1).max(240).refine(databaseText),
  description: z.string().max(8192).refine(databaseText),
})
function databaseText(value: string) {
  return !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value)
}
const utf8 = new TextEncoder()
/** Public labels observed in one private assistant turn. No provider paths or account configuration. */
export const capabilityObservation = z
  .strictObject({
    observedAt: z.iso.datetime(),
    skills: z.array(label).max(1024),
    connections: z.array(label).max(1024).optional(),
  })
  .refine(
    (value) => utf8.encode(JSON.stringify(value)).length < eventSizeLimit - 1024,
    'capability_observation_too_large',
  )
export type CapabilityObservation = z.infer<typeof capabilityObservation>

export const conversationCapabilityObservation = z.strictObject({
  conversationId: z.uuid(),
  messageId: z.uuid(),
  executionId: z.uuid(),
  callId: z.int().positive(),
  observation: capabilityObservation,
})
