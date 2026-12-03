import { reasoningLevels, type ReasoningLevel } from '../models/details.ts'
import { z } from 'zod'

export const editConversationModel = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  accountId: z.uuid().nullable(),
  reasoningEffort: z.enum(reasoningLevels).nullable().optional(),
  teamEnabled: z.boolean().optional(),
})
export type ConversationModels = {
  accountId: string | null
  defaultId: string | null
  revision: number
  archived: boolean
  reasoningEffort: ReasoningLevel | null
  teamEnabled: boolean
  choices: {
    id: string
    name: string
    model: string
    active: boolean
    provider: string
    efforts: ReasoningLevel[]
    defaultEffort: ReasoningLevel | null
  }[]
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

// The legacy summary remains readable when a v23 Node serves the metrics request.
export const contextMetrics = contextSummary.extend({
  timing: z
    .strictObject({
      modelMs: count,
      toolMs: count,
      firstTokenMs: z.number().nonnegative().nullable(),
    })
    .optional(),
  usage: z
    .strictObject({
      uncachedInputTokens: count,
      outputTokens: count,
      cacheReadTokens: count,
      cacheWriteTokens: count,
    })
    .optional(),
  breakdown: z
    .strictObject({ systemTokens: count, toolsTokens: count, messageTokens: count })
    .optional(),
})
export type ContextMetrics = z.infer<typeof contextMetrics>
export const activityEventTypes = [
  'turn/start',
  'turn/end',
  'step/start',
  'step/end',
  'request/header',
  'system/message',
  'user/message',
  'developer/message',
  'assistant/message',
  'assistant/attempt',
  'tool/call',
  'tool/result',
  'tool/ptc-dispatch',
  'tool/ptc-dispatch-start',
  'compaction/start',
  'compaction/end',
  'compaction/summary',
  'compaction/prune',
  'llm/retry',
  'session/end-seed',
  'approval/asked',
  'approval/decided',
  'request/context',
] as const
export const conversationActivity = z.strictObject({
  records: z.array(
    z.object({
      seq: count,
      time: count,
      type: z.enum(activityEventTypes),
      data: z.unknown(),
      surfaceOp: z.unknown().optional(),
    }),
  ),
  projections: z.strictObject({
    sessionStats: z.unknown().optional(),
    tokenUsage: z.unknown().optional(),
  }),
})
export type ConversationActivity = z.infer<typeof conversationActivity>
export const inspectionSchemas = {
  summary: contextSummary,
  panel: contextPanel,
  metrics: contextMetrics,
  activity: conversationActivity,
  export: z.strictObject({ log: z.string().min(1) }),
  plugin: z.strictObject({ value: z.record(z.string(), z.unknown()).nullable() }),
} as const
