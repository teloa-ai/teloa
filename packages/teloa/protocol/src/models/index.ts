import { z } from 'zod'
import type { AccountDescriptor } from '../teams/bindings.ts'
import type { ModelPrice, MoneyAmount, TurnUsage } from '../records/metering.ts'

export const modelBackoff = z
  .strictObject({
    maxRetries: z.int().min(0).max(10),
    initialDelayMs: z.int().min(100).max(300000),
    maxDelayMs: z.int().min(100).max(600000),
  })
  .refine((p) => p.maxDelayMs >= p.initialDelayMs, 'maximum delay must cover the first delay')
export const modelPreferences = z.strictObject({
  primaryId: z.uuid().nullable(),
  auxiliaryId: z.uuid().nullable(),
  backoff: modelBackoff,
  suggestions: z.boolean(),
})
export const editModels = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  preferences: modelPreferences,
})
export type ModelPreferences = z.infer<typeof modelPreferences>
export type ModelConfiguration = Extract<AccountDescriptor, { kind: 'model' }>['settings']
export type WorkspaceModels = {
  revision: number
  preferences: ModelPreferences
  choices: {
    id: string
    name: string
    model: string
    authentication: ModelConfiguration['secret']['mode']
    active: boolean
  }[]
}
export type AuxiliaryPurpose = 'title' | 'suggestions' | 'memory' | 'briefing'
export type AuxiliaryStatus =
  'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'needs-review'
export type AuxiliaryReceipt = {
  id: string
  purpose: AuxiliaryPurpose
  status: AuxiliaryStatus
  reason: string | null
}
export type ModelAttemptView = {
  id: string
  purpose: AuxiliaryPurpose
  ordinal: number
  providerModel: string
  actualModel: string | null
  status: string
  issuedAt: string
  usage: TurnUsage | null
  price: ModelPrice | null
  billed: MoneyAmount | null
  estimated: MoneyAmount | null
}
