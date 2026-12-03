import { z } from 'zod'

export const contextInspectionVersion = 23
export const conversationActivityVersion = 24
export const contextPluginCapability = 'private-context-details-v1'
const seq = z.int().nonnegative()
export const contextPluginRead = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('delta'), seq: seq.nullable(), baseSeq: seq.nullable() }),
  z.strictObject({
    kind: z.literal('commands'),
    beforeSeq: seq.optional(),
    limit: z.int().min(1).max(1000).optional(),
  }),
])
export type ContextPluginRead = z.infer<typeof contextPluginRead>
export const contextView = z.enum(['summary', 'panel', 'metrics', 'activity', 'export', 'plugin'])
export type ContextView = z.infer<typeof contextView>
export const contextPartBytes = 24 * 1024
export const contextPayloadLimit = 32 * 1024 * 1024
export const contextSource = z
  .strictObject({
    conversationId: z.uuid(),
    executionId: z.uuid(),
    sessionId: z.string().min(1).max(256),
    directory: z.string().min(1).max(4096).nullable(),
    view: contextView,
    query: contextPluginRead.optional(),
  })
  .refine((source) => (source.view === 'plugin') === (source.query !== undefined))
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
