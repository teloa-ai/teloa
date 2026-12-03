import { z } from 'zod'

export const modelProviderFailureReason = z.enum([
  'model_auth_rejected',
  'model_endpoint_not_found',
  'model_request_rejected',
])
export type ModelProviderFailureReason = z.infer<typeof modelProviderFailureReason>

/** Stable reasons a conversation can display without exposing a Node diagnostic. */
export const conversationFailureReasons = [
  'continuation_source_changed',
  'directory_unavailable',
  'message_attachments_unavailable',
  'execution_model_unavailable',
  ...modelProviderFailureReason.options,
  'model_configuration_error',
  'model_credential_unavailable',
  'model_output_limit',
  'model_rate_limited',
  'model_result_unconfirmed',
  'model_service_unavailable',
  'node_model_capability_required',
  'node_continuation_capability_required',
] as const

/** Employee runs also report these fixed codes when a submission is incomplete or its time is exhausted. */
export const workFailureReasons = [
  ...conversationFailureReasons,
  'assigned_work_incomplete',
  'model_duration_limit',
] as const

export interface ConversationTurnOutcome {
  messageId: string
  executionId: string
  state: 'failed' | 'cancelled' | 'needs-review'
  reason: (typeof conversationFailureReasons)[number] | null
  continuation?: {
    executionId: string
    replyMessageId: string
    state: string
    reason: ConversationTurnOutcome['reason']
  }
}

/** The session ID here is the Teloa conversation visible to its owner. */
export type ConversationContinuationStatus =
  | { sessionId: string; available: false }
  | {
      sessionId: string
      available: true
      prefixSha256: string
      executionId?: string
      messageId?: string
    }

export const conversationContinuationInput = z.strictObject({
  requestId: z.uuid(),
  executionId: z.uuid(),
  prefixSha256: z.string().regex(/^[a-f0-9]{64}$/),
})

export interface ConversationContinuationReceipt {
  sessionId: string
  requestId: string
  sourceExecutionId: string
  messageId: string
  executionId: string
  replyMessageId: string
  accepted: true
}

export interface ConversationTurnOutcomePage {
  conversationId: string
  items: ConversationTurnOutcome[]
  next: string | null
}
