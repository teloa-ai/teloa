import { RefreshCw } from 'lucide-react'
import { useRef, useState } from 'react'
import { useI18n } from '../../i18n/provider.tsx'
import { ToolbarIconButton } from '../../skills/ToolbarIconButton.tsx'
import { writeClipboard } from '../primitives/clipboard.ts'
import css from './ResourceRecovery.module.css'
import dock from '../inspection/ComposerDock.module.css'

export interface RecoveryFailure {
  id: string
  turn: number
  at: string
  reason: string
  messages: readonly { id: string; text: string; otherContentCount: number }[]
}

interface RecoveryProps {
  scope: string
  page: { scope: string; failures: readonly RecoveryFailure[]; hasOlder: boolean } | undefined
  loading: boolean
  loadingOlder?: boolean
  readFailed: boolean
  blocked: boolean
  refresh: () => void
  older: () => void
  restore: (text: string) => boolean
}

export function ResourceRecovery(props: RecoveryProps) {
  if (props.page && props.page.scope !== props.scope) return null
  if (!props.readFailed && !props.page?.failures.length) return null
  return <RecoveryDock key={props.scope + ':' + props.readFailed} {...props} />
}

function RecoveryDock({
  page,
  loading,
  loadingOlder = loading,
  readFailed,
  blocked,
  refresh,
  older,
  restore,
}: RecoveryProps) {
  const { t, dateTime } = useI18n()
  const action = useRef(0)
  const [feedback, setFeedback] = useState<{
    messageId: string
    key: 'restored' | 'restoredWithOther' | 'blocked' | 'copied' | 'copyUnavailable'
  }>()
  const failures = readFailed ? [] : (page?.failures ?? [])
  const visibleFeedback = failures.some((item) =>
    item.messages.some((message) => message.id === feedback?.messageId),
  )
    ? feedback
    : undefined

  function restoreText(message: RecoveryFailure['messages'][number]) {
    action.current++
    const accepted = !blocked && !!message.text.trim() && restore(message.text)
    setFeedback({
      messageId: message.id,
      key: !accepted ? 'blocked' : message.otherContentCount ? 'restoredWithOther' : 'restored',
    })
  }

  async function copyText(message: RecoveryFailure['messages'][number]) {
    const request = ++action.current
    setFeedback(undefined)
    const copied = await writeClipboard(message.text)
    if (request === action.current)
      setFeedback({ messageId: message.id, key: copied ? 'copied' : 'copyUnavailable' })
  }

  return (
    <details className={[css.panel, css.dockPanel, css.dockDanger, dock.strip].join(' ')}>
      <summary>{t('resourceRecovery.title', { count: failures.length })}</summary>
      <div className={css.body} aria-busy={loading}>
        <p className={css.muted}>{t('resourceRecovery.description')}</p>
        {readFailed && <p role="alert">{t('business.records.readError')}</p>}
        {visibleFeedback && (
          <p
            role={['blocked', 'copyUnavailable'].includes(visibleFeedback.key) ? 'alert' : 'status'}
          >
            {t(`resourceRecovery.${visibleFeedback.key}`)}
          </p>
        )}
        <ToolbarIconButton
          label={t('resourceRecovery.refresh')}
          icon={RefreshCw}
          disabled={loading}
          onClick={refresh}
        />
        {blocked && <p className={css.muted}>{t('resourceRecovery.blocked')}</p>}
        {failures.map((failure) => (
          <section
            key={failure.id}
            className={css.failure}
            aria-label={t('resourceRecovery.failureAria', { turn: failure.turn })}
          >
            <strong>{failure.reason}</strong>
            <small className={css.muted}>
              {t('resourceRecovery.failureMeta', { at: dateTime(failure.at), turn: failure.turn })}
            </small>
            {failure.messages.map((message) => (
              <div key={message.id} className={css.message}>
                <pre>{message.text || t('resourceRecovery.noText')}</pre>
                {message.otherContentCount > 0 && (
                  <p className={css.muted}>
                    {t('resourceRecovery.otherContent', { count: message.otherContentCount })}
                  </p>
                )}
                <div className={css.actions}>
                  <button
                    type="button"
                    className={css.button}
                    disabled={blocked || !message.text.trim()}
                    onClick={() => restoreText(message)}
                  >
                    {t('resourceRecovery.restore')}
                  </button>
                  <button
                    type="button"
                    className={css.button}
                    disabled={!message.text}
                    onClick={() => void copyText(message)}
                  >
                    {t('resourceRecovery.copy')}
                  </button>
                </div>
              </div>
            ))}
          </section>
        ))}
        {!readFailed && page?.hasOlder && (
          <button type="button" className={css.button} disabled={loadingOlder} onClick={older}>
            {t('resourceRecovery.older')}
          </button>
        )}
      </div>
    </details>
  )
}
