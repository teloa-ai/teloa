import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { LlmFailure } from '@deepseek-ai/dsh-llm'
import type { ModelProviderFailureReason } from '@teloa/protocol'
import type { ModelAttempt, TurnUsage } from '@teloa/protocol/node'

export function providerFailureReason(error: LlmFailure): ModelProviderFailureReason | null {
  if (error.code === 'AUTH') return 'model_auth_rejected'
  // The pinned pi-ai adapter preserves some HTTP statuses only at the start of the SDK message.
  if (
    error.code === 'NOT_FOUND' ||
    error.status === 404 ||
    (error.code === 'PI_AI_ERROR' && /^404\b/u.test(error.message))
  )
    return 'model_endpoint_not_found'
  if (error.code === 'INVALID_REQUEST') return 'model_request_rejected'
  return null
}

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
function failureStatus(error: LlmFailure): Finished['status'] {
  if (providerFailureReason(error)) return 'configuration-error'
  switch (error.code) {
    case 'RATE_LIMIT':
      return 'rate-limited'
    case 'SERVER':
      return 'service-unavailable'
    case 'TRANSPORT':
    case 'TIMEOUT':
    case 'EMPTY_RESPONSE':
      return 'uncertain'
    default:
      return 'failed'
  }
}
/** Observe the provider stream once per actual request, including DSH's own retries and tool follow-ups. */
export function observeModelAttempts(
  ctx: Context,
  emit: (fact: ModelAttempt) => void,
  outputBudget?: { remaining: number; exhausted: () => void },
) {
  let ordinal = 0
  const failures = new Map<string, string>()
  function exhausted(): never {
    outputBudget?.exhausted()
    throw Error('model_output_limit')
  }
  if (outputBudget)
    ctx.on('agent/request', async (_request, next) => {
      const route = await next()
      if (outputBudget.remaining < 1) exhausted()
      return {
        ...route,
        maxTokens: Math.min(outputBudget.remaining, route.maxTokens ?? outputBudget.remaining),
      }
    })
  ctx.on('llm/stream', async function* (options, next) {
    const reservation = options.maxTokens ?? 0
    if (outputBudget) {
      if (reservation < 1 || reservation > outputBudget.remaining) exhausted()
      outputBudget.remaining -= reservation
    }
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
              ? failureStatus(reason.failure)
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
      if (outputBudget) {
        if (usage) outputBudget.remaining += reservation - usage.output
        else if (status === 'rate-limited' || status === 'configuration-error')
          outputBudget.remaining += reservation
      }
      if (status === 'rate-limited' || status === 'service-unavailable')
        failures.set(JSON.stringify([options.sessionId, provider]), attemptId)
      emit({ phase: 'finished', attemptId, at: now(), status, actualModel, usage })
    }
  })
  ctx.on('session/event', (session, event) => {
    if (String(event.type) !== 'llm/retry') return
    const data = event.data as unknown as { provider: string; delayMs: number }
    const key = JSON.stringify([session.id, data.provider])
    const attemptId = failures.get(key)
    if (attemptId) {
      failures.delete(key)
      emit({
        phase: 'retry-scheduled',
        attemptId,
        at: new Date().toISOString(),
        delayMs: data.delayMs,
      })
    }
  })
}
