/** The runtime adapter receives only the previously bound conversation and the current turn. */
export interface ChatTurn {
  workspace?: string
  environmentTools?: readonly ('read-files' | 'edit-files' | 'shell')[]
  backoff?: import('../models/index.ts').ModelBackoff
  onModelAttempt?: (attempt: import('./model-attempts.ts').ModelAttempt) => void
  model?: import('./team-work.ts').RuntimeModel
  maxOutputTokens?: number
  onBilled?: (amount: import('../records/metering.ts').MoneyAmount) => void
  onUsage?: (usage: import('./team-work.ts').TurnUsage) => void
  materials?: {
    canEdit: boolean
    call: (
      request: import('./materials.ts').MaterialToolCall,
      signal?: AbortSignal,
    ) => Promise<import('./materials.ts').MaterialToolResult>
  }
  readSkill?: (
    request: import('./skills.ts').SkillRead,
    signal?: AbortSignal,
  ) => Promise<import('./skills.ts').SkillPassage>
  /** Copies verified by the Node for this execution. A handoff alone grants access only to these paths. */
  sharedFiles?: readonly { id: string; editionId: string; path: string; title: string }[]
  conversationId: string
  executionId: string
  text: string
  signal: AbortSignal
  nativeSessionId?: string
  onSession: (nativeSessionId: string) => void
  onText: (delta: string, reset?: boolean) => void
}
export type QuestionTurn = Omit<
  ChatTurn,
  'workspace' | 'environmentTools' | 'nativeSessionId' | 'materials' | 'readSkill' | 'sharedFiles'
>
export type ChatDriver = ((turn: ChatTurn) => Promise<string>) & {
  components?: import('../workbench/components.ts').RuntimeComponents
  answerQuestion?: (turn: QuestionTurn) => Promise<string>
}
