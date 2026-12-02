import { useEffect, useMemo, useRef } from 'react'
import type {
  ConversationContinuationReceipt,
  ConversationContinuationStatus,
} from '@teloa/protocol'
import { TeamRequestError, teamRequest } from '../../teams-client.ts'
import { SessionContinuationButton } from './SessionContinuationButton.tsx'
import { createSessionContinuation } from './session-continuation.ts'

type Facts = { ready: boolean; running: boolean; pending: boolean; blocked: boolean }

export function ContinueFromMessage({
  conversation,
  message,
  execution,
  revision,
  facts: { ready, running, pending, blocked },
}: {
  conversation: string
  message: string
  execution: string
  revision: number
  facts: Facts
}) {
  const latest = useRef({ ready, running, pending, blocked })
  const onFacts = useRef<() => void>()
  useEffect(() => {
    latest.current = { ready, running, pending, blocked }
    onFacts.current?.()
  }, [revision, ready, running, pending, blocked])

  const port = useMemo(() => {
    const identity = {}
    const path = '/conversations/' + encodeURIComponent(conversation) + '/continuation'
    let pending: { requestId: string; prefixSha256: string; executionId: string } | undefined
    function checked(r: ConversationContinuationReceipt) {
      if (
        r.sessionId !== conversation ||
        r.messageId !== message ||
        r.sourceExecutionId !== execution ||
        r.requestId !== pending?.requestId ||
        r.accepted !== true
      )
        throw Error('Invalid continuation receipt')
      pending = undefined
      return r
    }
    async function recover() {
      try {
        return checked(
          await teamRequest<ConversationContinuationReceipt>(path + '/' + pending?.requestId),
        )
      } catch (error) {
        if (!(error instanceof TeamRequestError) || error.status !== 404) throw error
      }
    }
    return createSessionContinuation({
      sessionId: conversation,
      facts: () => ({ identity, current: true, ...latest.current }),
      subscribe(listener) {
        onFacts.current = listener
        return () => {
          if (onFacts.current === listener) onFacts.current = undefined
        }
      },
      async inspect() {
        const status = await teamRequest<ConversationContinuationStatus>(path)
        return status.available &&
          (status.messageId !== message || status.executionId !== execution)
          ? { sessionId: conversation, available: false }
          : status
      },
      async resume(prefixSha256) {
        if (pending) {
          const saved = await recover()
          if (saved) return saved
        } else {
          pending = { requestId: crypto.randomUUID(), prefixSha256, executionId: execution }
        }
        try {
          return checked(await teamRequest<ConversationContinuationReceipt>(path, 'POST', pending))
        } catch (error) {
          const saved = await recover()
          if (saved) return saved
          throw error
        }
      },
    })
  }, [conversation, message, execution])

  return <SessionContinuationButton port={port} />
}
