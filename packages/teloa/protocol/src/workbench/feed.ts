import { z } from 'zod'
export const workbenchSubscriptionId = z.uuid()
export const workbenchSubscriptionInput = z.strictObject({
  conversations: z.array(z.uuid()).max(64),
})

export interface VisibleMessage {
  hasTurnReview?: true
  turnUsage?: import('../records/metering.ts').TurnUsage & { models: string[] }
  id: string
  hasExecutionTeam?: true
  role: 'user' | 'assistant'
  attachments?: { id: string; name: string; mediaType: string; bytes: number; digest: string }[]
  workingFiles?: { environmentId: string; directory: string; paths: string[] }
  body: string
  executionId: string | null
  cursor: string
  createdAt: string
}
export interface ConversationSnapshot {
  conversationId: string
  lastMessageId: string | null
  messageCursor: string
  latestExecution: { id: string; state: string; reason: string | null } | null
}
export interface ConversationFile {
  id: string
  title: string
  executionId: string
  bytes: number
  digest: string
}
export interface ConversationFilePage {
  total: number
  items: ConversationFile[]
  next: string | null
}
export interface ReplyFile extends ConversationFile {
  messageId: string
  linkedAt: string
}
export interface ReplyFilePage {
  conversationId: string
  items: ReplyFile[]
  next: string | null
}
export interface WorkbenchSubscription {
  subscriptionId: string
  cursor: string
  conversations: ConversationSnapshot[]
  attention: { pending: number }
}
export type WorkbenchChange =
  | {
      kind: 'messageChanged'
      conversationId: string
      messageId: string
      executionId: string | null
    }
  | { kind: 'executionChanged'; conversationId: string; executionId: string; state: string }
  | { kind: 'executionTeamChanged'; conversationId: string; executionId: string }
  | { kind: 'toolActivityChanged'; conversationId: string; executionId: string }
  | { kind: 'modelSettingsChanged' }
  | { kind: 'assistantPresetSettingsChanged' }
  | { kind: 'projectFoldersChanged'; environmentId: string }
  | { kind: 'nodeAvailabilityChanged' }
  | { kind: 'teamExtensionChanged'; teamId: string; resourceId: string }
  | { kind: 'modelAttemptChanged'; conversationId: string; executionId: string }
  | { kind: 'privateReplyDraftChanged' }
  | { kind: 'conversationDirectoryChanged'; editedConversationId?: string }
  | { kind: 'conversationAssistanceChanged'; conversationId: string }
  | { kind: 'conversationFilesChanged'; conversationId: string }
  | { kind: 'conversationPlaceChanged'; conversationId: string }
  | { kind: 'attentionChanged' }
  | { kind: 'backgroundChanged' }
  | { kind: 'profileChanged' }
  | { kind: 'displayChanged' }
  | { kind: 'marketCategoriesChanged' }
  | { kind: 'mcpCatalogChanged'; teamId: string; applicationId: string }
  | { kind: 'workChanged' }
  | { kind: 'groupChanged'; groupId: string }
  | { kind: 'projectChanged'; projectId: string }
export type WorkbenchNotice =
  | { type: 'change'; change: WorkbenchChange; cursor: string; previousCursor: string }
  | {
      type: 'text'
      conversationId: string
      executionId: string
      messageId: string
      text: string
      reset?: boolean
    }
  | { type: 'reset'; reason: 'access_changed' | 'subscription_expired' | 'cursor_expired' }

export interface AttentionEntry {
  projectId?: string | null
  resolvedAt?: string | null
  handoffId?: string | null
  reportVersion?: number | null
  id: string
  sourceKind: string
  sourceId: string
  category: string
  title: string
  createdAt: string | null
  conversationId: string | null
  taskId: string | null
  teamId: string | null
  teamName: string | null
  recordId: string | null
  recordVersionId: string | null
  factId: string | null
}
