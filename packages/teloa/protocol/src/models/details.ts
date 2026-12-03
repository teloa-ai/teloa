import { z } from 'zod'

export const retryCodes = [
  'EMPTY_RESPONSE',
  'INVALID_TOOL_ARGUMENTS',
  'RATE_LIMIT',
  'SERVER',
  'TIMEOUT',
  'TRANSPORT',
  'STREAM_CLOSED',
  'MALFORMED_RESPONSE',
  'QUOTA',
] as const
const delay = z.number().positive().max(2147483647)
const backoff = z
  .strictObject({
    initialDelayMs: delay.optional(),
    maxDelayMs: delay.optional(),
    jitterRatio: z.number().min(0).max(1).optional(),
  })
  .refine(
    (v) =>
      v.initialDelayMs === undefined ||
      v.maxDelayMs === undefined ||
      v.initialDelayMs <= v.maxDelayMs,
  )
export const providerRetry = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('normal'),
    maxRetries: z.int().nonnegative().optional(),
    retryableCodes: z
      .array(z.string().trim().min(1).max(120))
      .min(1)
      .max(64)
      .refine((a) => new Set(a).size === a.length)
      .optional(),
    backoff: backoff.optional(),
  }),
  z.strictObject({ mode: z.literal('always'), backoff: backoff.optional() }),
])
export type ProviderRetry = z.infer<typeof providerRetry>
export const reasoningLevels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type ReasoningLevel = (typeof reasoningLevels)[number]
export function effectiveProviderRetry(
  policy: ProviderRetry | undefined,
  workspace: { maxRetries: number; initialDelayMs: number; maxDelayMs: number },
) {
  const initial = policy?.backoff?.initialDelayMs ?? workspace.initialDelayMs
  const max = policy?.backoff?.maxDelayMs ?? Math.max(initial, workspace.maxDelayMs)
  const backoff = {
    initialDelayMs: Math.min(initial, max),
    maxDelayMs: max,
    jitterRatio: policy?.backoff?.jitterRatio ?? 0,
  }
  return policy?.mode === 'always'
    ? { mode: 'always' as const, backoff }
    : {
        mode: 'normal' as const,
        maxRetries: policy?.maxRetries ?? workspace.maxRetries,
        retryableCodes: policy?.retryableCodes ?? ['RATE_LIMIT', 'SERVER'],
        backoff,
      }
}
export const modelDetails = z.strictObject({
  name: z.string().trim().min(1).max(240).optional(),
  contextWindow: z.int().positive().optional(),
  maxTokens: z.int().positive().optional(),
  input: z
    .array(z.enum(['text', 'image']))
    .min(1)
    .max(2)
    .refine((a) => new Set(a).size === a.length)
    .optional(),
  reasoningEfforts: z
    .union([
      z.literal(false),
      z
        .partialRecord(z.enum(reasoningLevels), z.string().min(1).max(120).nullable())
        .refine(
          (v) =>
            Object.keys(v).some((k) => k !== 'off') &&
            Object.entries(v).every(([level, wire]) => wire !== null || level === 'off'),
        ),
    ])
    .optional(),
})
export type ModelDetails = z.infer<typeof modelDetails>
export const customRouteId = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
  .max(96)
