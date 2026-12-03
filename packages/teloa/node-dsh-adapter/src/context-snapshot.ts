import type { SessionObservation } from '@deepseek-ai/dsh-session-query'
import {
  contextSummary,
  conversationActivity,
  activityEventTypes,
  type ContextPanel,
  type ContextMetrics,
  type ConversationActivity,
} from '@teloa/protocol'
import { readContextTimeline, type ContextPluginReader } from './context-plugin-reader.ts'
import type { ContextView, ContextPluginRead } from '@teloa/protocol/node'

import type {} from '@deepseek-ai/dsh-session-stats/types'
import type {} from '@deepseek-ai/dsh-token-meter/client'

const activityTypes = new Set<string>(activityEventTypes)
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

export async function contextSnapshot(
  observation: SessionObservation,
  sessionId: string,
  directory: string,
  view: ContextView,
  reader?: ContextPluginReader,
  query?: ContextPluginRead,
): Promise<
  ContextPanel | ContextMetrics | ConversationActivity | { log: string } | { value: unknown } | null
> {
  const { header, projections } = observation
  if (
    header.id !== sessionId ||
    header.cwd !== directory ||
    header.parentSession ||
    header.origin ||
    observation.inheritedEventCount
  )
    return null
  if (view === 'plugin')
    return reader && query ? { value: await reader.read(sessionId, query) } : null
  if (view === 'export') {
    const first = {
      type: 'session',
      version: header.version,
      id: header.id,
      createdAt: header.createdAt,
      cwd: header.cwd,
      isSeeded: header.isSeeded,
      delegationDepth: header.delegationDepth ?? 0,
      agentPreset: header.agentPreset,
    }
    return {
      log: [
        JSON.stringify(first),
        ...observation.events.map((event) => JSON.stringify(event)),
        '',
      ].join('\n'),
    }
  }
  if (!projections) return null
  const values = projections.values
  if (view === 'panel') {
    const selected = Object.fromEntries(
      Object.entries(values).filter(([key]) => contextKeys.includes(key)),
    )
    if (!reader) return null
    selected.contextTimeline = await readContextTimeline(reader, sessionId)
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
  if (view === 'activity') {
    return conversationActivity.parse({
      projections: { sessionStats: stats, tokenUsage: usage },
      records: observation.events
        .filter((event) => activityTypes.has(event.type))
        .map(({ seq, time, type, data, surfaceOp }) => ({ seq, time, type, data, surfaceOp })),
    })
  }
  const input = usage && usage.cacheReadTokens + usage.cacheWriteTokens + usage.uncachedInputTokens
  const summary = contextSummary.parse({
    turns: stats?.turns ?? null,
    steps: stats?.steps ?? null,
    speed: stats && stats.decodeMs > 0 ? (stats.decodeTokens * 1000) / stats.decodeMs : null,
    tokens: usage && input !== undefined ? input + usage.outputTokens : null,
    cacheHit: usage && input ? usage.cacheReadTokens / input : null,
    used: pressure?.projectedTokens ?? pressure?.pressureTokens ?? null,
    capacity: pressure?.contextWindow ?? null,
  })
  if (view === 'summary') return summary
  return {
    ...summary,
    ...(stats && {
      timing: {
        modelMs: stats.llmMs,
        toolMs: stats.toolMs,
        firstTokenMs: stats.ttftSteps > 0 ? stats.ttftMs / stats.ttftSteps : null,
      },
    }),
    ...(usage && { usage }),
    ...(values.contextBreakdown && { breakdown: values.contextBreakdown }),
  }
}
