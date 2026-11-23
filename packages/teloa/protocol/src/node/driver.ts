/** The runtime adapter receives only the previously bound conversation and the current turn. */
export interface ChatTurn {
  model?: import('./team-work.ts').RuntimeModel
  maxOutputTokens?: number
  onBilled?: (amount: import('../records/metering.ts').MoneyAmount) => void
  onUsage?: (usage: import('./team-work.ts').TurnUsage) => void
  sharedFiles?: readonly { id: string; path: string; title: string }[]
  conversationId: string
  executionId: string
  text: string
  signal: AbortSignal
  nativeSessionId?: string
  onSession: (nativeSessionId: string) => void
  onText: (delta: string, reset?: boolean) => void
}
export type ChatDriver = (turn: ChatTurn) => Promise<string>
