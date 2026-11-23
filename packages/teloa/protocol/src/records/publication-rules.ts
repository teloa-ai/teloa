import { z } from 'zod'
import { publicationTarget, type PublicationTarget } from './publications.ts'

export const publicationRuleDefinition = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((s) => !s.includes('\0')),
  projectId: z.uuid(),
  target: publicationTarget,
  enabled: z.boolean(),
  evidenceIds: z
    .array(z.uuid())
    .max(32)
    .refine((ids) => new Set(ids).size === ids.length)
    .default([]),
})
export const savePublicationRule = z.strictObject({
  requestId: z.uuid(),
  ruleId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  definition: publicationRuleDefinition,
})
export const retryPublicationJob = z.strictObject({
  requestId: z.uuid(),
  expectedAttempts: z.int().nonnegative(),
})
export type PublicationRuleDefinition = z.infer<typeof publicationRuleDefinition>
export type SavePublicationRule = z.infer<typeof savePublicationRule>
export interface PublicationRule extends PublicationRuleDefinition {
  id: string
  revision: number
}
export interface PublicationJob {
  id: string
  ruleId: string
  ruleName: string
  ruleRevision: number
  current: boolean
  reportId: string
  taskId: string
  teamId: string
  version: number
  state: 'pending' | 'completed' | 'failed' | 'cancelled'
  attempts: number
  publicationId: string | null
  reason: string | null
  updatedAt: string
  target: PublicationTarget
}
