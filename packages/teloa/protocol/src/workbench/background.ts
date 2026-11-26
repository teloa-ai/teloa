import { z } from 'zod'

export const toolIdentity = z.strictObject({
  tool: z.string().trim().min(1).max(128),
  action: z.string().trim().min(1).max(128),
  target: z.string().trim().min(1).max(256),
  account: z.string().trim().min(1).max(128),
})
export type ToolIdentity = z.infer<typeof toolIdentity>
export const grantInput = toolIdentity.extend({ environmentId: z.uuid() })
export const backgroundRequest = z.strictObject({
  requestId: z.uuid(),
  contextRevision: z.int().nonnegative().optional(),
  grantId: z.uuid(),
  title: z.string().trim().min(1).max(256),
  parameters: z.record(z.string(), z.json()),
})
export const approvalDecision = z.strictObject({
  decision: z.enum(['approved', 'rejected', 'revoked']),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  note: z.string().trim().max(4000).default(''),
})
export type BackgroundRequest = z.infer<typeof backgroundRequest>
export type ApprovalDecision = z.infer<typeof approvalDecision>

export interface BackgroundRecord {
  source?: {
    requestedBy: { kind: 'owner' | 'employee'; id: string; name: string | null }
    teamId: string
    recordId: string
    recordVersionId: string
    factId: string
    actionId: string
    employeeId: string
    application: string
    account: string
    connection: string
  }
  taskId: string
  executionId: string
  workflowId: string
  runId: string | null
  conversationId: string
  operationId: string
  approvalId: string
  title: string
  state: string
  operationState: 'waiting' | 'ready' | 'issued' | 'confirmed' | 'unverified' | 'cancelled'
  reason: string | null
  approval: string
  digest: string
  tool: ToolIdentity
  environmentId: string
  parameters: Record<string, unknown>
  expiresAt: string
  decisionNote: string | null
  decidedBy?: 'owner' | 'assistant'
  receipt: string | null
}
