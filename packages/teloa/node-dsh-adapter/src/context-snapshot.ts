import type { SessionObservation } from '@deepseek-ai/dsh-session-query'
import { contextSummary, type ContextPanel, type ContextSummary } from '@teloa/protocol'
import type {} from '@deepseek-ai/dsh-session-stats/types'
import type {} from '@deepseek-ai/dsh-token-meter/client'

const contentEvents = new Set([
  'request/header',
  'system/message',
  'user/message',
  'assistant/message',
  'tool/call',
  'tool/result',
  'compaction/summary',
])
const contextKeys = [
  'contextTimeline',
  'contextHeaders',
  'contextActivity',
  'contextPressure',
  'contextBreakdown',
  'tokenUsage',
  'sessionStats',
]

export function contextSnapshot(
  observation: SessionObservation,
  sessionId: string,
  directory: string,
  view: 'summary' | 'panel',
): ContextPanel | ContextSummary | null {
  const { header, projections } = observation
  if (
    header.id !== sessionId ||
    header.cwd !== directory ||
    header.parentSession ||
    header.origin ||
    observation.inheritedEventCount ||
    !projections
  )
    return null
  const values = projections.values
  if (view === 'panel') {
    const selected = Object.fromEntries(
      Object.entries(values).filter(([key]) => contextKeys.includes(key)),
    )
    if (!selected.contextTimeline) return null
    return {
      projections: selected,
      records: observation.events
        .filter((e) => contentEvents.has(e.type))
        .map(({ seq, type, data }) => ({ seq, type, data })),
    } satisfies ContextPanel
  }
  const stats = values.sessionStats
  const usage = values.tokenUsage
  const pressure = values.contextPressure
  const input = usage && usage.cacheReadTokens + usage.cacheWriteTokens + usage.uncachedInputTokens
  return contextSummary.parse({
    turns: stats?.turns ?? null,
    steps: stats?.steps ?? null,
    speed: stats && stats.decodeMs > 0 ? (stats.decodeTokens * 1000) / stats.decodeMs : null,
    tokens: usage && input !== undefined ? input + usage.outputTokens : null,
    cacheHit: usage && input ? usage.cacheReadTokens / input : null,
    used: pressure?.projectedTokens ?? pressure?.pressureTokens ?? null,
    capacity: pressure?.contextWindow ?? null,
  })
}
