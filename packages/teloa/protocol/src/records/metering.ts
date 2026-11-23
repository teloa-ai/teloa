import { z } from 'zod'

const amount = z.int().min(0).max(1_000_000_000_000)
const currency = z.string().regex(/^[A-Z]{3}$/)
export const moneyAmount = z.strictObject({ currency, micros: amount })
/** Rates are millionths of the currency per million tokens, fixed when a model input is issued. */
export const modelPrice = z.strictObject({
  currency,
  inputMicrosPerMillion: amount,
  outputMicrosPerMillion: amount,
})
export type MoneyAmount = z.infer<typeof moneyAmount>
export type ModelPrice = z.infer<typeof modelPrice>
export const resourceLimits = z.strictObject({
  maxTokens: amount.nullable(),
  maxElapsedMs: amount.nullable(),
  maxConcurrent: z.int().min(0).max(32).nullable(),
  money: moneyAmount.nullable(),
})
export type ResourceLimits = z.infer<typeof resourceLimits>
export const unlimitedResources: ResourceLimits = {
  maxTokens: null,
  maxElapsedMs: null,
  maxConcurrent: null,
  money: null,
}
export const resourcePolicy = resourceLimits
  .extend({ automatic: resourceLimits.optional() })
  .refine((value) => {
    const upper = value.automatic
    if (!upper) return true
    for (const key of ['maxTokens', 'maxElapsedMs', 'maxConcurrent'] as const) {
      const limit = value[key],
        ceiling = upper[key]
      if (ceiling !== null && (limit === null || ceiling < limit)) return false
    }
    return (
      !upper.money ||
      (!!value.money &&
        value.money.currency === upper.money.currency &&
        value.money.micros <= upper.money.micros)
    )
  }, 'invalid_automatic_resource_limit')
export type ResourcePolicy = z.infer<typeof resourcePolicy>
export type MeterReason =
  'rounds' | 'tokens' | 'duration' | 'concurrency' | 'cost' | 'price_unknown' | 'usage_unknown'
export interface WorkMeter {
  inputTokens: number
  outputTokens: number
  unknownTokens: number
  elapsedMs24h: number
  active: number
  billed: MoneyAmount[]
  estimated: MoneyAmount[]
  unknownCost: number
}

export const turnUsage = z
  .strictObject({
    cacheRead: z.int().nonnegative().optional(),
    cacheWrite: z.int().nonnegative().optional(),
    input: z.int().nonnegative(),
    output: z.int().nonnegative(),
  })
  .refine((u) => (u.cacheRead ?? 0) + (u.cacheWrite ?? 0) <= u.input, 'invalid_cached_input')
export type TurnUsage = z.infer<typeof turnUsage>
