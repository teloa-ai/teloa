import { useSyncExternalStore } from 'react'
import { Play, LoaderCircle } from 'lucide-react'
import { useI18n } from '../../i18n/provider.tsx'
import type { createSessionContinuation } from './session-continuation.ts'
import css from './SessionContinuationButton.module.css'

export function SessionContinuationButton({
  port,
}: {
  port: ReturnType<typeof createSessionContinuation>
}) {
  const { t } = useI18n()
  const state = useSyncExternalStore(port.subscribe, port.getSnapshot, port.getSnapshot)
  if (!state.available) return null
  const Icon = state.busy ? LoaderCircle : Play
  return (
    <span className={css.wrap}>
      <button
        type="button"
        className={css.button}
        disabled={state.busy}
        aria-label={t('conversationContinuation.continue')}
        title={t('conversationContinuation.help')}
        onClick={() => {
          void port.continue().catch(() => {})
        }}
      >
        <Icon size={16} aria-hidden="true" />
      </button>
      {state.error && (
        <span className={css.error} role="alert">
          {t('conversationContinuation.failed')}
        </span>
      )}
    </span>
  )
}
