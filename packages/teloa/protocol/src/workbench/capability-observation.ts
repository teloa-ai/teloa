import { z } from 'zod'

const label = z.strictObject({
  name: z.string().min(1).max(240),
  description: z.string().max(8192),
})
/** Public labels observed in one private assistant turn. No provider paths or account configuration. */
export const capabilityObservation = z.strictObject({
  observedAt: z.iso.datetime(),
  skills: z.array(label).max(1024),
  connections: z.array(label).max(1024).optional(),
})
export type CapabilityObservation = z.infer<typeof capabilityObservation>
