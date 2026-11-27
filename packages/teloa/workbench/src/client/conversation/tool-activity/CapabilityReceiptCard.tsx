import { useMemo, useRef, useState } from 'react'
import { conversationCapabilityObservation, type ConversationToolCall } from '@teloa/protocol'
import { useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { CapabilitiesToolCard } from '../inspection/CapabilitiesToolCard.tsx'

/** The catalog belongs to one original call. Refreshing history never queries a Node. */
export function CapabilityReceiptCard({
  conversation,
  message,
  execution,
  call,
  active,
  current,
  inspect,
}: {
  conversation: string
  message: string
  execution: string
  call: ConversationToolCall['call']
  active: boolean
  current: boolean
  inspect: () => void
}) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const [openFailed, setOpenFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const path =
    current && call.hasCapabilityObservation
      ? `/conversations/${conversation}/messages/${message}/executions/${execution}/tool-calls/${call.id}/capabilities`
      : null
  const receipt = useMemo(
    () =>
      conversationCapabilityObservation.refine(
        (item) =>
          item.conversationId === conversation &&
          item.messageId === message &&
          item.executionId === execution &&
          item.callId === call.id,
      ),
    [conversation, message, execution, call.id],
  )
  const read = useBusinessRead(path, attempt, 'error', receipt)
  function openOriginal() {
    const pane = root.current?.closest<HTMLElement>('[data-conversation-session]')
    const target =
      pane?.dataset.conversationSession === conversation
        ? pane.querySelector<HTMLElement>(`[data-message-id="${message}"]`)
        : null
    setOpenFailed(!target)
    target?.focus()
    target?.scrollIntoView({ block: 'nearest' })
  }
  const observation = read.data
    ? { state: 'observed' as const, ...read.data.observation }
    : read.error
      ? { state: 'unreadable' as const, visibleDetail: t('business.records.readError') }
      : !current || (active && call.state === 'started') || path
        ? { state: 'pending' as const }
        : { state: call.state === 'failed' ? ('failed' as const) : ('unreadable' as const) }
  return (
    <div ref={root}>
      <CapabilitiesToolCard
        observation={observation}
        openFailed={openFailed}
        {...(read.data && { onOpenConversation: openOriginal })}
        {...(current && { onInspect: inspect })}
      />
      {read.error && (
        <button type="button" onClick={() => setAttempt((n) => n + 1)}>
          {t('common.retry')}
        </button>
      )}
    </div>
  )
}
