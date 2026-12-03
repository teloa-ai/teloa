import { useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, Globe, RefreshCw } from 'lucide-react'
import { useI18n } from '../../../i18n/provider.tsx'
import { BrowserNavigation } from './BrowserNavigation.ts'
import { parseBrowserAddress } from './url.ts'
import css from './Browser.module.css'

/** DSH web navigation, scoped to this tab and rendered with the workbench's browser permissions. */
export default function BrowserBody({ setTitle }: { setTitle: (title: string) => void }) {
  const { t } = useI18n()
  const [navigation] = useState(() => new BrowserNavigation())
  const [state, update] = useState(navigation.snapshot)
  const [address, edit] = useState('')
  const [invalid, setInvalid] = useState(false)
  const request = state.request
  const target = request?.target
  const unknown = state.navigation.status === 'unknown'
  function follow(next: typeof request) {
    if (!next) return
    setInvalid(false)
    edit(next.target.url)
    setTitle(next.target.title)
    update(navigation.snapshot)
  }
  const back = t('sidebarTools.back'),
    forward = t('sidebarTools.forward'),
    reload = t('workingFile.reload')
  const go = t('sidebarTools.go'),
    external = t('sidebarTools.external')
  return (
    <div className={css.root} data-sidebar-browser>
      <form
        className={css.toolbar}
        onSubmit={(event) => {
          event.preventDefault()
          const parsed = parseBrowserAddress(address, window.location.origin)
          if (parsed.ok) follow(navigation.navigate(parsed.target))
          else setInvalid(true)
        }}
      >
        <button
          type="button"
          className={css.tool}
          aria-label={back}
          title={back}
          disabled={!navigation.canGoBack}
          onClick={() => follow(navigation.back())}
        >
          <ArrowLeft size={15} />
        </button>
        <button
          type="button"
          className={css.tool}
          aria-label={forward}
          title={forward}
          disabled={!navigation.canGoForward}
          onClick={() => follow(navigation.forward())}
        >
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          className={css.tool}
          data-sidebar-page-refresh
          aria-label={reload}
          title={reload}
          disabled={!target}
          onClick={() => follow(navigation.reload())}
        >
          <RefreshCw size={15} />
        </button>
        <div className={css.addressBox}>
          <input
            className={css.address}
            aria-label={t('sidebarTools.address')}
            placeholder={t('sidebarTools.address')}
            value={address}
            spellCheck={false}
            autoComplete="off"
            inputMode="url"
            aria-invalid={invalid || undefined}
            onChange={(event) => {
              edit(event.target.value)
              setInvalid(false)
            }}
          />
          <button
            type="submit"
            className={css.tool + ' ' + css.addressGo}
            aria-label={go}
            title={go}
          >
            <ArrowRight size={14} />
          </button>
        </div>
        <button
          type="button"
          className={css.tool}
          aria-label={external}
          title={external}
          disabled={!target || unknown}
          onClick={() =>
            target && !unknown && window.open(target.url, '_blank', 'noopener,noreferrer')
          }
        >
          <ArrowUpRight size={16} />
        </button>
      </form>
      {invalid && (
        <p className={css.failure} role="alert">
          {t('sidebarTools.invalidAddress')}
        </p>
      )}
      {unknown && (
        <p className={css.limit} role="status">
          {t('sidebarTools.unknownAddress')}
        </p>
      )}
      <div className={css.content}>
        {request ? (
          <iframe
            key={request.revision}
            className={css.frame}
            title={request.target.title}
            src={request.target.url}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            onLoad={() => {
              navigation.frameLoaded(request.revision)
              update(navigation.snapshot)
            }}
          />
        ) : (
          <div className={css.start}>
            <span>
              <Globe size={28} aria-hidden />
              {t('sidebarTools.address')}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
