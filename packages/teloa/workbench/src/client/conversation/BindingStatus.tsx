import { useI18n } from '../i18n/provider.tsx'
import css from './inspection/CapabilitiesToolCard.module.css'
import dock from './inspection/ComposerDock.module.css'

export function BindingStatus({
  failure,
  retry,
}: {
  failure: 'unavailable' | 'unreadable' | 'temporary' | undefined
  retry: () => void
}) {
  const { t } = useI18n()
  const message =
    failure === 'unavailable'
      ? 'objectConversations.unavailable'
      : failure
        ? 'place.readFailed'
        : 'capabilities.binding.loadingDetailed'
  return (
    <div
      className={[css.binding, dock.strip, failure && dock.danger].filter(Boolean).join(' ')}
      role={failure ? 'alert' : 'status'}
      data-conversation-binding
    >
      <span>{t(message)}</span>
      {failure && (
        <button type="button" className={css.trigger} onClick={retry}>
          {t('capabilities.binding.retry')}
        </button>
      )}
    </div>
  )
}
