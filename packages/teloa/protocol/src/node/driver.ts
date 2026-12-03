import type { CheckedContinuation, NativeInputCheckpoint } from './continuation.ts'

/** The runtime adapter receives only the previously bound conversation and the current turn. */
export interface ChatTurn {
  composerCommand?: true
  workspace?: string
  /** Product mode established for a private assistant conversation when it opens. */
  assistantMode?: 'creator'
  inspectPrivateCapabilities?: true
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
  projectMilestones?: (
    request: import('./project-milestones.ts').ProjectMilestoneCall,
    signal?: AbortSignal,
  ) => Promise<import('./project-milestones.ts').ProjectMilestoneResult>
  projectAdjustments?: true
  projectRetrospective?: true
  recordChanges?: (
    call: import('../records/record-changes.ts').RecordChangeCommand,
    signal?: AbortSignal,
  ) => Promise<import('../records/record-changes.ts').RecordChangeReceipt>
  recordEntry?: (
    call: import('./record-entry.ts').RecordEntryCall,
    signal?: AbortSignal,
  ) => Promise<import('./record-entry.ts').RecordEntryResult>
  employeeScripts?: (
    call: import('./employee-scripts.ts').EmployeeScriptToolCall,
    signal?: AbortSignal,
  ) => Promise<import('./employee-scripts.ts').EmployeeScriptResult>
  employeeLocalMcp?: (
    call: import('./local-mcp-employee.ts').LocalMcpEmployeeCall,
    signal?: AbortSignal,
  ) => Promise<import('./local-mcp-employee.ts').LocalMcpEmployeeResult>
  employeeCli?: (
    call: import('./cli-authority.ts').EmployeeCliCall,
    signal?: AbortSignal,
  ) => Promise<import('./cli-authority.ts').EmployeeCliResult>
  readSkill?: (
    request: import('./skills.ts').SkillRead,
    signal?: AbortSignal,
  ) => Promise<import('./skills.ts').SkillPassage>
  /** Selected, verified files. Each temporary path belongs to this execution. */
  sharedFiles?: readonly ({ id: string; title: string; path: string } & (
    { editionId: string } | { messageId: string }
  ))[]
  conversationId: string
  executionId: string
  text: string
  signal: AbortSignal
  nativeSessionId?: string
  continuation?: CheckedContinuation
  onSession: (nativeSessionId: string) => void
  onInputCheckpoint?: (receipt: NativeInputCheckpoint) => void
  onText: (delta: string, reset?: boolean) => void
  /** Canonical location from a successful file mutation in the replying session. */
  onProducedFile?: (path: string) => void
  onFileReview?: (
    files: import('../workbench/turn-file-review.ts').TurnReviewCapture[],
    total: number,
  ) => void
  onExecutionTeam?: (view: import('../workbench/execution-team.ts').ExecutionTeamSnapshot) => void
  onToolActivity?: (
    call: import('../workbench/tool-activity.ts').ToolActivity,
    shell?: import('./shell-detail.ts').NativeShellSource,
  ) => void
}
export type QuestionTurn = Omit<
  ChatTurn,
  | 'onFileReview'
  | 'composerCommand'
  | 'workspace'
  | 'assistantMode'
  | 'inspectPrivateCapabilities'
  | 'environmentTools'
  | 'nativeSessionId'
  | 'continuation'
  | 'materials'
  | 'projectMilestones'
  | 'projectAdjustments'
  | 'projectRetrospective'
  | 'recordChanges'
  | 'recordEntry'
  | 'employeeScripts'
  | 'employeeLocalMcp'
  | 'employeeCli'
  | 'readSkill'
  | 'sharedFiles'
  | 'onProducedFile'
  | 'onInputCheckpoint'
  | 'onExecutionTeam'
  | 'onToolActivity'
>
export type ChatDriver = ((turn: ChatTurn) => Promise<string>) & {
  reviewsTurnFiles?: true
  components?: import('../workbench/components.ts').RuntimeComponents
  readPluginInventory?: (
    creator: boolean,
  ) => Promise<import('../workbench/plugin-inventory.ts').PluginInventory>
  searchWorkspaceReferences?: (
    root: string,
    query: string,
    signal: AbortSignal,
  ) => Promise<{ path: string; kind: 'file' | 'directory' }[]>
  supportsComposerCommands?: true
  supportsContextPluginReads?: true
  creatorMode?: true
  reportsWorkingFiles?: true
  reportsExecutionTeam?: true
  supportsModelProviders?: true
  supportsModelDetails?: true
  /** The adapter rechecks a supplied continuation under an exclusive native write lease. */
  supportsCheckedContinuation?: true
  inspectContext?: (request: {
    sessionId: string
    workspace: string | null
    view: import('./context-inspection.ts').ContextView
    query?: import('./context-inspection.ts').ContextPluginRead
    signal: AbortSignal
  }) => Promise<
    | import('../workbench/composer-inspection.ts').ContextMetrics
    | import('../workbench/composer-inspection.ts').ConversationActivity
    | { log: string }
    | { value: Record<string, unknown> | null }
    | import('../workbench/composer-inspection.ts').ContextPanel
    | null
  >
  readShellDetail?: (request: {
    source: import('./shell-detail.ts').NativeShellSource
    workspace: string
    offset: number
    signal: AbortSignal
  }) => Promise<import('../workbench/shell-detail.ts').ShellDetailPage | null>
  inspectContinuation?: (request: {
    anchor: NativeInputCheckpoint
    workspace: string
    signal: AbortSignal
  }) => Promise<string | null>
  /** Read only the packaged declaration for the named mode. Runtime settings can contain secrets. */
  readPresetDocument?: (
    mode: import('../workbench/conversation-directory.ts').AssistantMode,
  ) => Promise<string>
  answerQuestion?: (turn: QuestionTurn) => Promise<string>
}
