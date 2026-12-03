import { z } from 'zod'

export const editConversationModel = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  accountId: z.uuid().nullable(),
})
export type ConversationModels = {
  accountId: string | null
  defaultId: string | null
  revision: number
  archived: boolean
  choices: { id: string; name: string; model: string; active: boolean }[]
}
const count = z.int().nonnegative()
export const contextSummary = z.strictObject({
  turns: count.nullable(),
  steps: count.nullable(),
  tokens: count.nullable(),
  cacheHit: z.number().min(0).max(1).nullable(),
  speed: z.number().nonnegative().nullable(),
  used: count.nullable(),
  capacity: count.positive().nullable(),
})
export type ContextSummary = z.infer<typeof contextSummary>
export const contextPanel = z.strictObject({
  projections: z.record(z.string(), z.unknown()),
  records: z.array(z.object({ seq: z.int().nonnegative(), type: z.string(), data: z.unknown() })),
})
export type ContextPanel = z.infer<typeof contextPanel>
