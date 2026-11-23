import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { ModelAttempt, TurnUsage } from '@teloa/protocol/node'

export function measuredUsage(raw: unknown): TurnUsage | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as Record<string, unknown>
  const counts = [v.inputTokens, v.outputTokens, v.cacheReadTokens ?? 0, v.cacheWriteTokens ?? 0]
  if (!counts.every((x) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0)) return null
  const [uncached, output, read, write] = counts as [number, number, number, number]
  const input = uncached + read + write
  // The pinned adapters can synthesize zero counts when the server omitted the usage object.
  if (!Number.isSafeInteger(input) || input + output === 0) return null
  return {
    input,
    output,
    ...(read ? { cacheRead: read } : {}),
    ...(write ? { cacheWrite: write } : {}),
  }
}
type Finished = Extract<ModelAttempt, { phase: 'finished' }>
function failureStatus(code: string): Finished['status'] {
  switch (code) {
    case 'RATE_LIMIT':
      return 'rate-limited'
    case 'SERVER':
      return 'service-unavailable'
    case 'AUTH':
    case 'NOT_FOUND':
    case 'INVALID_REQUEST':
      return 'configuration-error'
    case 'TRANSPORT':
    case 'TIMEOUT':
    case 'EMPTY_RESPONSE':
      return 'uncertain'
    default:
      return 'failed'
  }
}
/** Observe the provider stream once per actual request, including DSH's own retries and tool follow-ups. */
export function observeModelAttempts(ctx: Context, emit: (fact: ModelAttempt) => void) {
  let ordinal = 0
  const failedByProvider = new Map<string, string>()
  ctx.on('llm/stream', async function* (options, next) {
    const attemptId = randomUUID(),
      provider = options.provider,
      now = () => new Date().toISOString()
    emit({
      phase: 'started',
      attemptId,
      at: now(),
      ordinal: ++ordinal,
      provider,
      model: options.model,
    })
    let status: Finished['status'] = 'uncertain',
      usage: TurnUsage | null = null,
      actualModel: string | null = null
    try {
      for await (const chunk of next()) {
        if (chunk.type === 'usage') usage = measuredUsage(chunk.usage)
        if (chunk.type === 'finish') {
          const reason = chunk.reason
          status =
            reason.kind === 'error'
              ? failureStatus(reason.failure.code)
              : reason.kind === 'aborted'
                ? 'cancelled'
                : 'completed'
          const response = chunk.replayState?.response
          if (
            response &&
            typeof response === 'object' &&
            'responseModel' in response &&
            typeof response.responseModel === 'string' &&
            response.responseModel.length <= 240 &&
            response.responseModel.trim()
          )
            actualModel = response.responseModel
        }
        yield chunk
      }
    } finally {
      if (status === 'rate-limited' || status === 'service-unavailable')
        failedByProvider.set(provider, attemptId)
      emit({ phase: 'finished', attemptId, at: now(), status, actualModel, usage })
    }
  })
  ctx.on('session/event', (_session, event) => {
    if (String(event.type) !== 'llm/retry') return
    const data = event.data as unknown as { provider: string; delayMs: number }
    const attemptId = failedByProvider.get(data.provider)
    if (attemptId) {
      failedByProvider.delete(data.provider)
      emit({
        phase: 'retry-scheduled',
        attemptId,
        at: new Date().toISOString(),
        delayMs: data.delayMs,
      })
    }
  })
}
