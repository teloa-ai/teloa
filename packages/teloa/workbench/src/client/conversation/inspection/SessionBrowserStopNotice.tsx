import { useEffect, useSyncExternalStore } from 'react'
import { useI18n } from '../../i18n/provider.tsx'
import type { SessionBrowserStopReader } from './session-browser-stop.ts'
import css from './SessionBrowserStopNotice.module.css'
import dock from './ComposerDock.module.css'

export function SessionBrowserStopNotice({ reader }: { reader: SessionBrowserStopReader }) {
  const { t } = useI18n()
  const state = useSyncExternalStore(reader.subscribe, reader.getSnapshot, reader.getSnapshot)
  useEffect(() => reader.attach(), [reader])
  if (state.status === 'ready' || state.status === 'loading') return null
  const key =
    state.status === 'failed'
      ? 'sessionBrowserStop.failed'
      : state.status === 'isolated'
        ? 'sessionBrowserStop.isolated'
        : 'sessionBrowserStop.unconfirmed'
  return (
    <section
      className={`${css.notice} ${dock.strip} ${dock.warn}`}
      role="alert"
      aria-busy={state.checking}
    >
      <p>{t(key)}</p>
      <button type="button" disabled={state.checking} onClick={() => void reader.check()}>
        {t('sessionBrowserStop.check')}
      </button>
    </section>
  )
}
