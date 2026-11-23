import type { ConversationSnapshot, VisibleMessage } from '@teloa/protocol'
import { teamRequest } from '../teams-client.ts'
import type { AssistantMiniChatMessage } from './assistant-mini-chat.ts'

interface HistoryPage {
  messages: VisibleMessage[]
  cursor: string
  hasMore: boolean
  latestExecution: ConversationSnapshot['latestExecution']
}
/** Both history directions use platform message IDs. A committed message replaces its transient text. */
export class QuickHistory {
  readonly confirmed = new Map<string, VisibleMessage>()
  readonly streaming = new Map<string, string>()
  private cursor: string | null = null
  private first: string | null = null
  hasEarlier = false
  constructor(private readonly path: string) {}
  async update(signal: AbortSignal) {
    let page: HistoryPage
    let more: boolean
    do {
      const initial = this.cursor === null
      page = await teamRequest<HistoryPage>(
        this.path + (initial ? '?before=latest' : '?after=' + this.cursor),
        'GET',
        undefined,
        signal,
      )
      signal.throwIfAborted()
      if (initial) {
        this.first = page.messages[0]?.cursor ?? null
        this.hasEarlier = page.hasMore
      }
      this.merge(page.messages)
      this.cursor = page.cursor
      more = !initial && page.hasMore
    } while (more)
    return page.latestExecution
  }
  async earlier(signal: AbortSignal) {
    if (!this.first || !this.hasEarlier) return
    const page = await teamRequest<HistoryPage>(
      this.path + '?before=' + this.first,
      'GET',
      undefined,
      signal,
    )
    signal.throwIfAborted()
    this.merge(page.messages)
    this.first = page.messages[0]?.cursor ?? this.first
    this.hasEarlier = page.hasMore
  }
  private merge(messages: VisibleMessage[]) {
    for (const row of messages) {
      this.confirmed.set(row.id, row)
      this.streaming.delete(row.id)
    }
  }
  preview(id: string, text: string, reset: boolean) {
    if (this.confirmed.has(id)) return
    this.streaming.set(id, (reset ? '' : (this.streaming.get(id) ?? '')) + text)
  }
  messages(): AssistantMiniChatMessage[] {
    return [
      ...[...this.confirmed.values()]
        .sort((a, b) => (BigInt(a.cursor) < BigInt(b.cursor) ? -1 : 1))
        .map((row) => ({
          key: row.id,
          role: row.role,
          text: row.body,
          state: 'sent' as const,
          images: 0,
        })),
      ...[...this.streaming].map(([key, text]) => ({
        key,
        role: 'assistant' as const,
        text,
        state: 'streaming' as const,
        images: 0,
      })),
    ]
  }
}
