import { z } from 'zod'

export const publicKeyText = z.string().regex(/^[A-Za-z0-9_-]{43}$/u)
export const bindingSchema = z.strictObject({
  platformId: z.uuid(),
  userId: z.uuid(),
  workspaceId: z.uuid(),
  nodeId: z.uuid(),
  environmentId: z.uuid(),
  teamId: z.uuid().nullable(),
})
export const pairingSchema = z.strictObject({
  binding: bindingSchema,
  platformKey: publicKeyText,
  nodeKey: publicKeyText,
})
export type Binding = z.infer<typeof bindingSchema>
export type Pairing = z.infer<typeof pairingSchema>
export const teamSkillHostPin = z.strictObject({
  binding: bindingSchema.extend({ teamId: z.uuid() }),
  platformKey: publicKeyText,
  executorKey: publicKeyText,
  revision: z.int().positive(),
})
