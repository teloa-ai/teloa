import { useEffect, useMemo, useReducer } from 'react'
import { turnReviewResult, turnReviewRetentionMs, type VisibleMessage } from '@teloa/protocol'
import { teamRequest, TeamRequestError } from '../../teams-client.ts'
import type { FileReviewSource } from './change-review.ts'

async function readSource(
  endpoint: string,
  turn: number,
  signal: AbortSignal,
): Promise<FileReviewSource | null> {
  const list = turnReviewResult.parse(await teamRequest(endpoint, 'POST', {}, signal))
  if (list.kind !== 'list' || !list.files.length) return null
  const files = list.files.map(({ binary, oversized, ...file }) => ({
    ...file,
    ...(binary && { binary }),
    ...(oversized && { oversized }),
  }))
  return {
    id: endpoint,
    summary: {
      turn,
      total: list.total,
      added: files.reduce((sum, file) => sum + file.added, 0),
      deleted: files.reduce((sum, file) => sum + file.deleted, 0),
      files,
    },
    async read(index, signal) {
      try {
        const detail = turnReviewResult.parse(
          await teamRequest(endpoint, 'POST', { index }, signal),
        )
        if (detail.kind !== 'file') throw Error('turn_review_unavailable')
        return detail.comparison
      } catch (error) {
        if (error instanceof TeamRequestError && error.status === 404) return null
        throw error
      }
    },
  }
}

export function useTurnReviews(
  conversation: string | undefined,
  ownerScope: string,
  onlineNodes: string,
  messages: VisibleMessage[],
  latest: string | undefined,
  completed: boolean,
  retryRevision: number,
) {
  const sources = useMemo(
    () => new Map<string, FileReviewSource | null>(),
    [conversation, ownerScope, onlineNodes],
  )
  const [, publish] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!conversation || !onlineNodes) return
    const controller = new AbortController()
    const { signal } = controller
    const timers: number[] = []
    async function refresh(messageId: string, endpoint: string, turn: number) {
      const previous = sources.get(messageId)
      try {
        const source = await readSource(endpoint, turn, signal)
        if (signal.aborted) return
        // A turn's comparison is immutable. Keep the reader stable while its drawer is open.
        if (source && previous) return
        sources.set(messageId, source)
        if (source || previous) publish()
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof TeamRequestError && error.status === 404) sources.set(messageId, null)
        else sources.delete(messageId)
        if (previous) publish()
      }
    }
    async function load() {
      // Start with the newest reply and serialize list reads on the bounded Node control channel.
      const replies = messages.filter((message) => message.role === 'assistant')
      for (let index = replies.length - 1; index >= 0; index--) {
        if (signal.aborted) return
        const message = replies[index]!
        if (
          !message.hasTurnReview ||
          !message.executionId ||
          sources.get(message.id) === null ||
          (message.executionId === latest && !completed)
        )
          continue
        const endpoint = `/conversations/${conversation}/messages/${message.id}/executions/${message.executionId}/turn-review`
        const turn = index + 1
        await refresh(message.id, endpoint, turn)
        if (signal.aborted) return
        if (sources.get(message.id)) {
          // The Node decides expiry. A skewed browser clock may only change when we recheck.
          const remaining = Date.parse(message.createdAt) + turnReviewRetentionMs - Date.now()
          const delay =
            remaining > 0
              ? Math.min(remaining + 1000, turnReviewRetentionMs + 1000)
              : turnReviewRetentionMs + 1000
          timers.push(window.setTimeout(() => void refresh(message.id, endpoint, turn), delay))
        }
      }
    }
    void load()
    return () => {
      controller.abort()
      timers.forEach((timer) => window.clearTimeout(timer))
    }
  }, [conversation, onlineNodes, messages, latest, completed, retryRevision, sources])
  return sources
}
