import { z } from 'zod'
export const assistantMessageInput = z.strictObject({
  requestId: z.uuid(),
  text: z.string().min(1),
  environmentId: z.uuid().optional(),
  contextRevision: z.int().nonnegative().optional(),
})
