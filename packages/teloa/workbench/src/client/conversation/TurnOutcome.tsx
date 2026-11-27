import { useMemo, useState } from 'react'
import type {
  ConversationTurnOutcome,
  ConversationTurnOutcomePage,
  VisibleMessage,
} from '@teloa/protocol'
import { StateDot } from './primitives/StateDot.tsx'
import { useConversationPages } from './use-conversation-pages.ts'
import css from './MessageItem.module.css'

export function useTurnOutcomes(
  conversation: string | undefined,
  messages: VisibleMessage[],
  latestExecution: string | undefined,
  session: string,
  revision: number,
) {
  const prior = messages.filter(
    (m) => m.role === 'user' && m.executionId && m.executionId !== latestExecution,
  )
  const path =
    latestExecution && prior.length
      ? 'turn-outcomes?' +
        new URLSearchParams({ from: prior[0]!.cursor, through: prior.at(-1)!.cursor })
      : null
  const [attempt, setAttempt] = useState(0)
  const read = useConversationPages<ConversationTurnOutcomePage>(
    conversation,
    path,
    session,
    revision + attempt,
  )
  const byMessage = useMemo(() => {
    const byMessage = new Map<string, ConversationTurnOutcome>()
    for (const page of read.pages ?? []) {
      for (const outcome of page.items) {
        // A pending reconciliation can change on refresh. A confirmed failure or cancellation is final.
        if (read.current || outcome.state !== 'needs-review')
          byMessage.set(outcome.messageId, outcome)
      }
    }
    return byMessage
  }, [read.current, read.pages])
  return { byMessage, failed: read.failed, retry: () => setAttempt((n) => n + 1) }
}

export function TurnOutcome({
  outcome,
  labels,
}: {
  outcome: ConversationTurnOutcome
  labels: Readonly<Record<string, string>>
}) {
  const warning = outcome.state !== 'failed' || outcome.reason === 'model_output_limit'
  return (
    <div className={css.turnErrorRow} role="status" data-turn-outcome={outcome.executionId}>
      <StateDot state={warning ? 'warning' : 'error'} className={css.turnErrorDot} />
      <div className={css.turnErrorCopy}>
        <span className={warning ? css.maxTokensTitle : css.turnErrorTitle}>
          {labels[outcome.state]}
        </span>
        {outcome.reason && <span className={css.turnErrorMessage}>{labels[outcome.reason]}</span>}
      </div>
    </div>
  )
}
