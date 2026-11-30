import type { EnvironmentChoice } from '@teloa/protocol'

export interface AssistantMiniChatMessage {
  key: string
  role: 'user' | 'assistant'
  text: string
  state: 'sent' | 'sending' | 'queued' | 'streaming' | 'interrupted'
  images: number
}
export interface AssistantMiniChatSnapshot {
  phase: 'closed' | 'checking' | 'missing' | 'offline' | 'loading' | 'ready' | 'unavailable'
  sessionId?: string | undefined
  messages: AssistantMiniChatMessage[]
  running: boolean
  waiting: boolean
  hasMore: boolean
  loadingOlder: boolean
  olderFailed: boolean
  block?: string | undefined
  agentFailed: boolean
  draft: string
  sending: boolean
  sendFailed: boolean
  pendingText?: string | undefined
  contextChanged?: boolean
  environment?: EnvironmentChoice | undefined
}
export interface AssistantMiniChatPort {
  subscribe(listener: () => void): () => void
  getSnapshot(): AssistantMiniChatSnapshot
  open(): void
  close(): void
  setDraft(text: string): void
  send(): Promise<boolean>
  loadOlder(): Promise<void>
  handoffDraft(): 'applied' | 'empty' | 'preserved' | 'blocked'
}
