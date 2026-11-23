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
export type ModelBackoff = z.infer<typeof modelBackoff>
export const defaultModelBackoff: ModelBackoff = {
  maxRetries: 2,
  initialDelayMs: 1000,
  maxDelayMs: 8000,
}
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
  purpose: AuxiliaryPurpose | 'assistant' | 'employee'
  executionId?: string | null
  nodeId?: string | null
  provider?: string | null
  retryAt?: string | null
  retryDelayMs?: number | null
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
export type ExecutionModelDiagnostics = {
  executionId: string
  nodeId: string
  environmentId: string
  online: boolean
  state: string
  engineSessionId: string | null
  confirmedThrough: number
  dispatchedAt: string | null
  phase:
    | 'offline'
    | 'waiting'
    | 'requesting'
    | 'backoff'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'needs-review'
  latest: ModelAttemptView | null
}
