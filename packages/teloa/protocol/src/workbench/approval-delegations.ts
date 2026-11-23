import { z } from 'zod'

export const createApprovalDelegation = z.strictObject({
  requestId: z.uuid(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  scope: z.enum(['record', 'source']),
  criteria: z.string().trim().min(1).max(2000),
  expiresAt: z.iso.datetime({ offset: true }),
})
export type CreateApprovalDelegation = z.infer<typeof createApprovalDelegation>
export interface ApprovalDelegation {
  id: string
  teamId: string
  employee: string
  action: string
  actionVersion: string
  application: string
  applicationVersion: string
  basis: string
  account: string
  connection: string
  environmentId: string
  scope: 'record' | 'source'
  objectId: string
  objectName: string
  criteria: string
  expiresAt: string
  revokedAt: string | null
}
export interface ApprovalDelegationDetail {
  eligible: boolean
  basis: string | null
  sourceId: string | null
  sourceName: string | null
  recordName: string | null
  versions: { application: string; action: string } | null
  rule: ApprovalDelegation | null
  review: {
    state: 'queued' | 'reviewing' | 'approved' | 'rejected' | 'referred' | 'superseded'
    reason: string | null
    executionId: string | null
  } | null
  decisions: {
    id: string
    by: 'owner' | 'assistant'
    decision: 'approved' | 'rejected' | 'revoked'
    at: string
    note: string
    digest: string
  }[]
}
