import { z } from 'zod'
import { moneyAmount, turnUsage } from '../records/metering.ts'

const identity = { attemptId: z.uuid(), at: z.iso.datetime() }
const name = z.string().trim().min(1).max(240)
export const modelAttempt = z.discriminatedUnion('phase', [
  z.strictObject({
    ...identity,
    phase: z.literal('started'),
    ordinal: z.int().positive(),
    provider: name,
    model: name,
  }),
  z.strictObject({
    ...identity,
    phase: z.literal('finished'),
    status: z.enum([
      'completed',
      'rate-limited',
      'service-unavailable',
      'configuration-error',
      'failed',
      'uncertain',
      'cancelled',
    ]),
    actualModel: name.nullable(),
    usage: turnUsage.nullable(),
    billed: moneyAmount.optional(),
  }),
  z.strictObject({
    ...identity,
    phase: z.literal('retry-scheduled'),
    delayMs: z.int().nonnegative().max(600000),
  }),
])
export type ModelAttempt = z.infer<typeof modelAttempt>
