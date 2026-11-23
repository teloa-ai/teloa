import { z } from 'zod'

export const callerPermission = z.enum(['read', 'execute', 'cancel'])
export type CallerPermission = z.infer<typeof callerPermission>
export type CallerDelivery = 'direct' | 'owner'

// Only caller registration by the signed-in owner can set the receiver for notifications.
export const callbackAddress = z
  .url()
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    return (
      !url.username &&
      !url.password &&
      !url.hash &&
      !url.search &&
      (url.protocol === 'https:' || (local && url.protocol === 'http:'))
    )
  })
export const createCaller = z.strictObject({
  requestId: z.uuid(),
  name: z.string().trim().min(1).max(120),
  employees: z
    .array(z.strictObject({ id: z.uuid(), versionId: z.uuid() }))
    .min(1)
    .max(64)
    .refine((list) => new Set(list.map((e) => e.id)).size === list.length),
  permissions: z
    .array(callerPermission)
    .min(1)
    .max(3)
    .refine((list) => list.includes('read') && new Set(list).size === list.length),
  maxConcurrent: z.int().min(1).max(4),
  expiresInDays: z.int().min(1).max(365),
  delivery: z.enum(['direct', 'owner']),
  webhookUrl: callbackAddress.optional(),
})
export const changeCaller = z.strictObject({ expectedRevision: z.int().positive() })
export type CreateCaller = z.infer<typeof createCaller>
export interface CallerEmployee {
  id: string
  versionId: string
  version: string
  teamId: string
  teamName: string
  name: string
  active: boolean
}
export interface EmployeeCaller {
  id: string
  revision: number
  name: string
  employees: CallerEmployee[]
  permissions: CallerPermission[]
  delivery: CallerDelivery
  maxConcurrent: number
  webhookUrl: string | null
  expiresAt: string
  revokedAt: string | null
  createdAt: string
}
export interface CallerIssue {
  caller: EmployeeCaller
  apiKey?: string
  signingSecret?: string
}
export interface ExternalTaskDetail {
  callerName: string
  workId: string
  version: number
  round: number
  currentRound: number
  currentTaskId: string
  conversationId: string
  state:
    | 'queued'
    | 'running'
    | 'waiting'
    | 'awaiting-review'
    | 'succeeded'
    | 'cancel_requested'
    | 'cancelled'
  delivery: CallerDelivery
  resultVersion: number | null
  versions: { version: number; reportVersion: number; round: number; taskId: string }[]
  canContinue: boolean
}
