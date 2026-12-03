import { z } from 'zod'

export const contextInspectionVersion = 23
export const conversationActivityVersion = 24
export const contextView = z.enum(['summary', 'panel', 'metrics', 'activity', 'export'])
export type ContextView = z.infer<typeof contextView>
export const contextPartBytes = 24 * 1024
export const contextPayloadLimit = 32 * 1024 * 1024
export const contextSource = z.strictObject({
  conversationId: z.uuid(),
  executionId: z.uuid(),
  sessionId: z.string().min(1).max(256),
  directory: z.string().min(1).max(4096).nullable(),
  view: contextView,
})
export type ContextSource = z.infer<typeof contextSource>
export const contextReadQuery = z.strictObject({
  type: z.literal('contextReadQuery'),
  id: z.uuid(),
  source: contextSource,
  ticket: z.uuid(),
  offset: z.int().min(0).max(contextPayloadLimit),
})
export const contextPart = z.strictObject({
  ticket: z.uuid(),
  offset: z.int().nonnegative(),
  bytes: z.string().max((contextPartBytes * 4) / 3),
  next: z.int().positive().nullable(),
})
export const contextReadReply = z.strictObject({
  type: z.literal('contextReadReply'),
  id: z.uuid(),
  result: z.union([
    contextPart,
    z.strictObject({ error: z.enum(['context_unavailable', 'context_busy', 'context_too_large']) }),
  ]),
})
