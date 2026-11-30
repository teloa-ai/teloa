import { useMemo, useRef, useState } from 'react'
import { conversationCapabilityObservation, type ConversationToolCall } from '@teloa/protocol'
import { useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { CapabilitiesToolCard } from '../inspection/CapabilitiesToolCard.tsx'
import css from './ToolOutput.module.css'

type CallSource = {
  conversation: string
  message: string
  execution: string
  call: ConversationToolCall['call']
}

/** Both views use the observed result from this call, including when its Node is offline. */
function useCapabilityReceipt(
  { conversation, message, execution, call }: CallSource,
  current: boolean,
) {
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
  return { ...read, requested: path !== null, retry: () => setAttempt((n) => n + 1) }
}

export function RecordedCapabilityOutput({
  source,
  id,
  current,
}: {
  source: CallSource
  id: string
  current: boolean
}) {
  const { t } = useI18n()
  const read = useCapabilityReceipt(source, current)
  const label = t('conversation.tool.output')
  const detail = useRef<HTMLElement>(null)
  return (
    <section
      ref={detail}
      id={id}
      className={css.ioCard}
      aria-label={`${label} · ${source.call.name}`}
      tabIndex={-1}
    >
      {read.data ? (
        <div className={css.ioSection}>
          <span className={css.ioLabel}>{label}</span>
          <span className={css.ioText} data-tool-output-text>
            {JSON.stringify(read.data.observation)}
          </span>
        </div>
      ) : read.error ? (
        <div className={css.feedback}>
          <span role="alert">{t('business.records.readError')}</span>
          <button
            type="button"
            onClick={() => {
              detail.current?.focus({ preventScroll: true })
              read.retry()
            }}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <p className={css.feedback} role="status">
          {t('capabilities.tool.loading')}
        </p>
      )}
    </section>
  )
}

export function CapabilityReceiptCard({
  active,
  current,
  inspect,
  ...source
}: CallSource & { active: boolean; current: boolean; inspect: () => void }) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const [openFailed, setOpenFailed] = useState(false)
  const { conversation, message, call } = source
  const read = useCapabilityReceipt(source, current)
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
      : !current || (active && call.state === 'started') || read.requested
        ? { state: 'pending' as const }
        : { state: call.state === 'failed' ? ('failed' as const) : ('unreadable' as const) }
  return (
    <div ref={root} tabIndex={-1}>
      <CapabilitiesToolCard
        observation={observation}
        openFailed={openFailed}
        {...(read.data && { onOpenConversation: openOriginal })}
        {...(current && { onInspect: inspect })}
      />
      {read.error && (
        <button
          type="button"
          onClick={() => {
            root.current?.focus({ preventScroll: true })
            read.retry()
          }}
        >
          {t('common.retry')}
        </button>
      )}
    </div>
  )
}
