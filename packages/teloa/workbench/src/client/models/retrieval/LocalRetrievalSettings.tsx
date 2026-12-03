import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type {
  EmbeddingProviderId,
  RetrievalModelApi,
  RetrievalModelStatus,
} from './model-preparation.ts'
import { useI18n } from '../../i18n/provider.tsx'
import css from '../LocalModelsSettings.module.css'
const LocalRetrievalModelPanel = lazy(() =>
  import('./LocalRetrievalModelPanel.tsx').then((module) => ({
    default: module.LocalRetrievalModelPanel,
  })),
)

export type LocalRetrievalSettingsProps = {
  api?: RetrievalModelApi
  visible?: boolean
  focus?: number | undefined
  requestedProvider?: EmbeddingProviderId | undefined
}
/** 两个设置入口共用平台状态，只有明确的用户操作才会准备或选用模型。 */
export function LocalRetrievalSettings({
  api,
  visible = true,
  focus,
  requestedProvider,
}: LocalRetrievalSettingsProps) {
  const { t } = useI18n(),
    root = useRef<HTMLElement>(null),
    [provider, setProvider] = useState<EmbeddingProviderId | undefined>(requestedProvider),
    [retry, setRetry] = useState(0)
  const [read, setRead] = useState<{
    api: RetrievalModelApi
    provider: EmbeddingProviderId | undefined
    status?: RetrievalModelStatus
    readFailed?: true
  }>()
  useEffect(() => {
    if (focus !== undefined) setProvider(requestedProvider)
  }, [focus, requestedProvider])
  useEffect(() => {
    const controller = new AbortController()
    setRead(undefined)
    if (visible && api)
      void api.modelStatus(controller.signal, provider).then(
        (status) => {
          if (!controller.signal.aborted) setRead({ api, provider, status })
        },
        () => {
          if (!controller.signal.aborted) setRead({ api, provider, readFailed: true })
        },
      )
    return () => controller.abort()
  }, [api, provider, retry, visible])
  useEffect(() => {
    if (visible && focus !== undefined) {
      root.current?.focus()
      root.current?.scrollIntoView?.({ block: 'start' })
    }
  }, [visible, focus])
  const current = read && read.api === api && read.provider === provider ? read : undefined,
    status = current?.status,
    p = status?.enabled ? status.provider : undefined
  const refresh = () => setRetry((value) => value + 1)
  return (
    <section
      className={`${css.page} ${css.retrievalSettings}`}
      ref={root}
      tabIndex={-1}
      data-entry-id="teloa.local-retrieval"
      aria-label={t('retrieval.resources.model')}
    >
      <header className={css.header}>
        <h2>{t('retrieval.resources.model')}</h2>
        {api && (
          <button type="button" onClick={refresh}>
            <RefreshCw size={14} aria-hidden="true" />
            {t('collaboration.action.refresh')}
          </button>
        )}
      </header>
      {api && (
        <p className={css.retrievalIntro}>
          <span>{t('retrieval.platform.location')}</span>{' '}
          <a href="#materials">{t('library.title')}</a>
        </p>
      )}
      {(!api || (status && !p)) && (
        <p role="status">
          {t('retrieval.keyword.noEmbedding')}{' '}
          {!api && <a href="#materials">{t('library.title')}</a>}
        </p>
      )}
      {current?.readFailed && (
        <p role="alert">
          {t('retrieval.failure.unknown')}{' '}
          <button type="button" onClick={refresh}>
            {t('common.retry')}
          </button>
        </p>
      )}
      {api && !current && visible && <p role="status">{t('retrieval.phase.checking')}</p>}
      {visible && api && p && (
        <Suspense fallback={<p role="status">{t('retrieval.phase.checking')}</p>}>
          <LocalRetrievalModelPanel
            key={p.catalogId + '@' + p.catalogVersion + '@' + p.profileHash}
            api={api}
            catalogId={p.catalogId}
            catalogVersion={p.catalogVersion}
            compact
            embedded
            autoConfirm={false}
            onBack={refresh}
            onExtensions={refresh}
            onProviderChange={setProvider}
          />
        </Suspense>
      )}
    </section>
  )
}
