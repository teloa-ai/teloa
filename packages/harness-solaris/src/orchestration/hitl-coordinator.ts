import type { InteractionRecord, InteractionResolution } from 'solaris-agent'
import type { SolarisRuntime } from '../runtime/solaris-runtime.ts'

export type AttentionItem = Readonly<{
  interactionId: string
  sessionId: string
  conversationId: string
  kind: InteractionRecord['kind']
  status: InteractionRecord['status']
  summary: string
  payload: Readonly<Record<string, unknown>>
  createdAt: string
  settledAt?: string
}>

export type HitlNotificationSink = (item: AttentionItem) => void | Promise<void>

function toAttentionItem(record: InteractionRecord): AttentionItem {
  const payload = record.payload as Readonly<Record<string, unknown>>
  const summary =
    record.kind === 'ask_user'
      ? typeof payload.question === 'string'
        ? payload.question
        : '需要你的回复'
      : typeof payload.summary === 'string'
        ? payload.summary
        : `需要确认执行工具 ${typeof payload.toolName === 'string' ? payload.toolName : ''}`.trim()
  return {
    interactionId: record.interactionId,
    sessionId: record.sessionId,
    conversationId: record.conversationId,
    kind: record.kind,
    status: record.status,
    summary,
    payload,
    createdAt: record.createdAt,
    ...(record.settledAt !== undefined ? { settledAt: record.settledAt } : {}),
  }
}

/**
 * Bridges Solaris's persistent `InteractionChannel` (`tool_approval` + `ask_user`)
 * directly into Teloa's "需要你" attention center and external notification sinks (IM / Web).
 */
export class SolarisHitlCoordinator {
  private readonly runtime: SolarisRuntime
  private readonly items = new Map<string, AttentionItem>()
  private readonly sinks = new Set<HitlNotificationSink>()
  private unsubRuntime: (() => void) | undefined

  constructor(runtime: SolarisRuntime) {
    this.runtime = runtime
  }

  start(): void {
    if (this.unsubRuntime) return
    this.unsubRuntime = this.runtime.onInteraction(async record => {
      const item = toAttentionItem(record)
      if (record.status === 'pending') {
        this.items.set(record.interactionId, item)
      } else {
        this.items.delete(record.interactionId)
      }
      for (const sink of this.sinks) {
        try {
          await sink(item)
        } catch {
          // isolate external sink failures
        }
      }
    })
  }

  stop(): void {
    this.unsubRuntime?.()
    this.unsubRuntime = undefined
  }

  subscribe(sink: HitlNotificationSink): () => void {
    this.sinks.add(sink)
    return () => {
      this.sinks.delete(sink)
    }
  }

  listPending(filter?: { sessionId?: string; kind?: InteractionRecord['kind'] }): AttentionItem[] {
    const out: AttentionItem[] = []
    for (const item of this.items.values()) {
      if (filter?.sessionId !== undefined && item.sessionId !== filter.sessionId) continue
      if (filter?.kind !== undefined && item.kind !== filter.kind) continue
      out.push(item)
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  async resolve(
    sessionId: string,
    interactionId: string,
    resolution: InteractionResolution,
  ): Promise<AttentionItem> {
    const settled = await this.runtime.resolveInteraction(sessionId, interactionId, resolution)
    this.items.delete(interactionId)
    return toAttentionItem(settled)
  }
}
