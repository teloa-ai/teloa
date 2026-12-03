import { useEffect, useRef, useState } from 'react'
import { Check, Search, X } from 'lucide-react'
import {
  captureRetrievalPreparation,
  sameRetrievalPreparation,
  embeddingProviderForCatalog,
  type EmbeddingDownloadSource,
  type EmbeddingProviderId,
  type RetrievalPreparationDetails,
  type RetrievalPreparationExpected,
  type RetrievalModelApi,
  type RetrievalModelStatus,
} from './model-preparation.ts'
import { useRetrievalSnapshot } from './use-retrieval-snapshot.ts'
import { useI18n } from '../../i18n/provider.tsx'
import css from '../../library/retrieval/LocalRetrieval.module.css'
export type RetrievalTranslate = (key: string, params?: Record<string, string | number>) => string
const modelNames: Record<EmbeddingProviderId, string> = {
  'qwen3-embedding-0.6b': 'Qwen3 Embedding 0.6B',
  'embeddinggemma-2': 'EmbeddingGemma 2',
}
export const retrievalBytes = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GiB`
    : `${(bytes / 1024 ** 2).toFixed(1)} MiB`
export const preparationBusy = (phase: string) =>
  ['checking', 'downloading', 'loading', 'cancelling'].includes(phase)
/** 确认仅适用于当前固定工件；等待重读期间取消/离开不能再提交准备。 */
export async function prepareConfirmedModel(
  api: RetrievalModelApi,
  confirmation: RetrievalPreparationExpected | undefined,
  target: { catalogId: string; catalogVersion: string },
  signal: AbortSignal,
  source?: EmbeddingDownloadSource,
) {
  signal.throwIfAborted()
  if (
    !confirmation ||
    (source &&
      source !== 'official' &&
      !confirmation.preparationDetails.downloadSources?.some((row) => row.id === source))
  )
    throw Error('retrieval_model_changed')
  const latest = await api.modelStatus(signal, embeddingProviderForCatalog(target.catalogId)),
    p = latest.provider
  signal.throwIfAborted()
  if (
    !latest.enabled ||
    !p ||
    !p.preparationDetails ||
    !sameRetrievalPreparation(p, confirmation) ||
    p.catalogId !== target.catalogId ||
    p.catalogVersion !== target.catalogVersion ||
    (p.variant !== 'fp32' && p.variant !== 'ollama') ||
    preparationBusy(p.preparation.phase) ||
    p.preparation.phase === 'ready' ||
    p.preparation.phase === 'standby'
  )
    throw Error('retrieval_model_changed')
  return api.prepare(confirmation, signal, source)
}
/** 下载来源单选：来源表来自固定清单；选择只用于本次准备，不保存。准备进行中或状态读取失败时禁用。 */
function RetrievalSourceChoice({
  details,
  source,
  disabled,
  onSource,
  t,
}: {
  details: RetrievalPreparationDetails
  source: EmbeddingDownloadSource
  disabled: boolean
  onSource: (source: EmbeddingDownloadSource) => void
  t: RetrievalTranslate
}) {
  const sources = details.downloadSources ?? []
  if (sources.length < 2) return null
  const mirror = source === 'official' ? undefined : sources.find((row) => row.id === source)
  return (
    <fieldset className={css.sources}>
      <legend>{t('retrieval.confirm.source')}</legend>
      {sources.map((row) => (
        <p key={row.id}>
          <label>
            <input
              type="radio"
              name="retrieval-download-source"
              value={row.id}
              checked={source === row.id}
              disabled={disabled}
              onChange={() => onSource(row.id)}
            />
            <span>
              {row.id === 'official'
                ? t('retrieval.confirm.sourceOfficial')
                : t('retrieval.confirm.sourceMirror', { host: row.host })}
            </span>
          </label>
        </p>
      ))}
      {mirror && <p>{t('retrieval.confirm.sourceMirrorNote', { host: mirror.host })}</p>}
    </fieldset>
  )
}
export function RetrievalDownloadDetails({
  details: d,
  variant,
  t,
}: {
  details: RetrievalPreparationDetails
  variant: string
  t: RetrievalTranslate
}) {
  if (d.kind === 'ollama')
    return (
      <div className={css.details}>
        <dl>
          <dt>{t('retrieval.confirm.assets')}</dt>
          <dd>
            {d.modelName} · {retrievalBytes(d.model.bytes)} · {d.model.source}
          </dd>
          <dt>{t('retrieval.confirm.license')}</dt>
          <dd>
            {d.license} · {d.upstreamRepo}
          </dd>
        </dl>
        <details>
          <summary>{t('retrieval.confirm.files')}</summary>
          <code>
            {d.model.name} · {d.model.digest}
          </code>
        </details>
      </div>
    )
  const assets = d.files.reduce((n, f) => n + f.bytes, 0),
    weights = d.files.filter((f) => !f.shared).reduce((n, f) => n + f.bytes, 0)
  const exactBytes = (bytes: number) =>
    `${retrievalBytes(bytes)} (${bytes.toLocaleString('en-US')} B)`
  return (
    <div className={css.details}>
      <p>{t('retrieval.confirm.network')}</p>
      <p>{t('retrieval.confirm.cancel')}</p>
      <dl>
        <dt>{t('retrieval.confirm.runtime')}</dt>
        <dd>
          {d.runtime.package}@{d.runtime.version} · {d.runtime.source}
          <br />
          {t('retrieval.confirm.unpacked', {
            size: retrievalBytes(d.runtime.unpackedBytesEstimate),
          })}
        </dd>
        <dt>{t('retrieval.confirm.assets')}</dt>
        <dd>
          {d.modelName} · {variant.toUpperCase()} ·{' '}
          {[...new Set(d.files.map((f) => f.source))].join(', ')}
          <br />
          {t('retrieval.confirm.sizes', {
            weights: exactBytes(weights),
            tokenizer: exactBytes(assets - weights),
            total: exactBytes(assets),
          })}
        </dd>
        <dt>{t('retrieval.confirm.license')}</dt>
        <dd>
          {d.license} · {d.upstreamRepo}
          <br />
          {t('retrieval.confirm.community', { repo: d.conversionRepo })}
        </dd>
        <dt>{t('retrieval.confirm.capacity')}</dt>
        <dd>
          {t('retrieval.confirm.disk', {
            size: retrievalBytes(assets + d.runtime.unpackedBytesEstimate + d.reserveBytes),
            reserve: retrievalBytes(d.reserveBytes),
          })}
          <br />
          {t('retrieval.confirm.memory', {
            min: retrievalBytes(d.memoryBytesEstimate[0]),
            max: retrievalBytes(d.memoryBytesEstimate[1]),
          })}
        </dd>
        <dt>{t('retrieval.confirm.paths')}</dt>
        <dd>
          <code>{d.modelDirectory}</code>
          <br />
          <code>{d.runtimeDirectory}</code>
        </dd>
      </dl>
      <details>
        <summary>{t('retrieval.confirm.files')}</summary>
        <ul>
          {d.files.map((f) => (
            <li key={f.path}>
              <code>{f.path}</code> · {f.source} · {f.bytes.toLocaleString('en-US')} B<br />
              <code title={f.sha256}>SHA-256 {f.sha256.slice(0, 12)}…</code>
            </li>
          ))}
        </ul>
        <p>
          <code>{d.runtime.integrity}</code>
        </p>
      </details>
    </div>
  )
}
export type RetrievalModelPresentationProps = {
  status?: RetrievalModelStatus | undefined
  catalogId: string
  catalogVersion: string
  confirming: boolean
  busy: boolean
  error: string
  readFailed?: boolean
  source?: EmbeddingDownloadSource
  onSource?: (source: EmbeddingDownloadSource) => void
  t: RetrievalTranslate
  onAsk: () => void
  onConfirm: () => void
  onDismiss: () => void
  onCancel: () => void
  onBack: () => void
  onExtensions: () => void
  compact?: boolean
  embedded?: boolean
  joining?: boolean
  onKeywords?: (() => void) | undefined
  onSelect?: (() => void) | undefined
  onRetry?: (() => void) | undefined
  onRefresh?: (() => void) | undefined
  onProviderChange?: ((id: EmbeddingProviderId) => void) | undefined
  providerChangeBusy?: boolean | undefined
}
export function LocalRetrievalModelPresentation(p: RetrievalModelPresentationProps) {
  const confirmationHeading = useRef<HTMLHeadingElement>(null),
    wasConfirming = useRef(false)
  useEffect(() => {
    if (p.confirming && !wasConfirming.current) confirmationHeading.current?.focus()
    wasConfirming.current = p.confirming
  }, [p.confirming])
  const { status, t } = p,
    provider = status?.provider,
    state = provider?.preparation
  const matches =
    provider?.catalogId === p.catalogId && provider.catalogVersion === p.catalogVersion
  const canPrepare =
    !!matches &&
    (provider?.variant === 'fp32' || provider?.variant === 'ollama') &&
    !!provider.preparationDetails
  const ready = state?.phase === 'ready' || state?.phase === 'standby'
  const selected = !!provider && status?.selectedProviderId === provider.id
  const active = !!state && preparationBusy(state.phase)
  const providerId = embeddingProviderForCatalog(p.catalogId)
  const modelName =
    provider?.preparationDetails?.modelName ?? (providerId ? modelNames[providerId] : '')
  const ollama =
    provider?.preparationDetails?.kind === 'ollama' ? provider.preparationDetails : undefined
  // 镜像来源的文件校验不符：提示改用官方来源，而不是只说重新准备。
  const mirrorIntegrity =
    state?.phase === 'failed' &&
    state.download?.reason === 'integrity' &&
    !!provider?.preparationDetails?.downloadSources?.some(
      (row) => row.id !== 'official' && row.host === state.download?.source,
    )
  return (
    <section
      className={`${css.panel} ${p.compact ? css.setup : css.model}`}
      aria-label={t('retrieval.model.title')}
      data-retrieval-model
    >
      {!p.compact && (
        <button
          type="button"
          className={css.button}
          data-teloa-action="secondary"
          onClick={p.onBack}
        >
          {t('knowledge.manager.back')}
        </button>
      )}
      {!p.embedded && (
        <header className={css.modelHeader}>
          <h2>
            {p.compact
              ? t(p.joining ? 'retrieval.setup.title' : 'retrieval.resources.model')
              : t('retrieval.model.title')}
          </h2>
          {p.compact && !p.embedded && (
            <button
              type="button"
              className={css.close}
              aria-label={t('retrieval.model.close')}
              title={t('retrieval.model.close')}
              disabled={p.busy || p.providerChangeBusy || active}
              onClick={p.onBack}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </header>
      )}
      {!p.compact && <p>{t('retrieval.model.summary')}</p>}
      {status?.building && <p role="status">{t('retrieval.index.building')}</p>}
      {status?.guidance === 'embedding_index_failed' && (
        <p role="status" className={css.warning}>
          {t('retrieval.platform.indexRetry')}
        </p>
      )}
      {p.error && (
        <p role="alert" className={css.error}>
          {p.error}
        </p>
      )}
      {!status ? (
        <p role="status">{t('retrieval.phase.checking')}</p>
      ) : !status.enabled || !provider ? (
        <>
          <p>{t('retrieval.model.disabled')}</p>
          <button
            type="button"
            className={css.button}
            data-teloa-action="secondary"
            onClick={p.onExtensions}
          >
            {t('retrieval.model.extensions')}
          </button>
        </>
      ) : (
        <>
          {ollama && !ready && (
            <div className={css.details} data-retrieval-ollama-guide>
              <p>
                {t('retrieval.setup.ollamaRequirement', { version: ollama.runtime.minimumVersion })}
              </p>
              <div className={css.actions}>
                <a href="https://ollama.com/download" target="_blank" rel="noreferrer">
                  {t('retrieval.setup.installOllama')}
                </a>
                {p.onRefresh && (
                  <button
                    type="button"
                    className={css.button}
                    data-teloa-action="secondary"
                    disabled={p.busy || p.providerChangeBusy || active}
                    onClick={p.onRefresh}
                  >
                    {t('retrieval.model.refresh')}
                  </button>
                )}
              </div>
            </div>
          )}
          <div className={css.modelRow}>
            <div className={css.modelIdentity}>
              <Search size={18} aria-hidden="true" />
              {p.onProviderChange && providerId ? (
                <span className={css.modelPicker}>
                  <select
                    title={modelName}
                    aria-label={t('retrieval.resources.model')}
                    value={providerId}
                    disabled={p.busy || p.providerChangeBusy || active}
                    onChange={(event) =>
                      p.onProviderChange?.(event.target.value as EmbeddingProviderId)
                    }
                  >
                    {Object.entries(modelNames).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </span>
              ) : (
                <strong>{modelName}</strong>
              )}
            </div>
            <span
              role="status"
              className={ready && selected ? css.selected : css.modelState}
              data-retrieval-selected={ready && selected ? true : undefined}
            >
              {ready && selected && <Check size={14} aria-hidden="true" />}
              {t(
                ready && selected ? 'retrieval.model.selected' : 'retrieval.phase.' + state!.phase,
              )}
            </span>
            <div className={css.modelActions}>
              {active ? (
                <button
                  type="button"
                  className={css.button}
                  data-teloa-action="secondary"
                  disabled={p.busy || state?.phase === 'cancelling'}
                  onClick={p.onCancel}
                >
                  {t(p.busy ? 'retrieval.phase.cancelling' : 'retrieval.model.cancel')}
                </button>
              ) : (
                !p.confirming &&
                !ready && (
                  <button
                    type="button"
                    className={css.primary}
                    data-teloa-action="primary"
                    disabled={!canPrepare || p.busy || p.readFailed}
                    onClick={p.onAsk}
                  >
                    {t(
                      ollama && state?.phase === 'failed'
                        ? 'retrieval.model.retry'
                        : 'retrieval.model.prepare',
                    )}
                  </button>
                )
              )}
              {selected && p.onKeywords && (
                <button
                  type="button"
                  className={css.button}
                  data-teloa-action="secondary"
                  disabled={p.busy || p.readFailed}
                  onClick={p.onKeywords}
                >
                  {t('retrieval.platform.keywords')}
                </button>
              )}
              {ready && !selected && p.onSelect && (
                <button
                  type="button"
                  className={css.primary}
                  data-teloa-action="primary"
                  disabled={p.busy || p.readFailed}
                  onClick={p.onSelect}
                >
                  {t('retrieval.model.select')}
                </button>
              )}
              {ready && p.onRetry && (
                <button
                  type="button"
                  className={css.primary}
                  data-teloa-action="primary"
                  disabled={p.busy || p.readFailed}
                  onClick={p.onRetry}
                >
                  {t('retrieval.setup.retry')}
                </button>
              )}
            </div>
          </div>
          {provider.memoryRisk && <p className={css.warning}>{t('retrieval.model.memoryRisk')}</p>}
          {state?.phase === 'downloading' && (
            <div className={css.progress}>
              {!p.compact && (
                <>
                  <strong>{t('retrieval.stage.' + state.stage)}</strong>
                  <span>{state.resource}</span>
                </>
              )}
              <progress
                aria-label={t('retrieval.phase.downloading')}
                {...(state.totalBytes && state.totalBytes > 0
                  ? { value: state.completedBytes, max: state.totalBytes }
                  : {})}
              />
              <span>
                {p.compact
                  ? retrievalBytes(state.completedBytes)
                  : state.completedBytes.toLocaleString() + ' B'}
                {state.totalBytes
                  ? ` / ${p.compact ? retrievalBytes(state.totalBytes) : state.totalBytes.toLocaleString() + ' B'}`
                  : ''}
              </span>
            </div>
          )}
          {state?.phase === 'failed' && (
            <p role="alert" className={css.error}>
              {state.download ? (
                <>
                  {!p.compact && `${state.download.resource} · ${state.download.source} · `}
                  {mirrorIntegrity
                    ? t('retrieval.failure.mirrorIntegrity')
                    : t('retrieval.failure.' + state.download.reason)}
                </>
              ) : (
                t(ollama ? 'retrieval.failure.ollamaCheck' : 'retrieval.failure.unknown')
              )}
            </p>
          )}
          {!canPrepare && <p role="alert">{t('retrieval.model.mismatch')}</p>}
          {ready && !p.compact && <p>{t('retrieval.model.readyHint')}</p>}
          {p.confirming && canPrepare && !active && !ready && (
            <section className={css.confirm} aria-label={t('retrieval.confirm.title')}>
              <h3 ref={confirmationHeading} tabIndex={-1}>
                {t('retrieval.confirm.title')}
              </h3>
              {p.compact ? (
                <>
                  <p>
                    {t(p.joining ? 'retrieval.setup.download' : 'retrieval.setup.modelDownload', {
                      model: provider.preparationDetails!.modelName,
                      size: retrievalBytes(
                        provider.preparationDetails!.kind === 'ollama'
                          ? provider.preparationDetails!.model.bytes
                          : provider.preparationDetails!.files.reduce(
                              (total, file) => total + file.bytes,
                              0,
                            ),
                      ),
                    })}
                  </p>
                  <details>
                    <summary>{t('retrieval.setup.details')}</summary>
                    <RetrievalDownloadDetails
                      details={provider.preparationDetails!}
                      variant={provider.variant}
                      t={t}
                    />
                  </details>
                </>
              ) : (
                <RetrievalDownloadDetails
                  details={provider.preparationDetails!}
                  variant={provider.variant}
                  t={t}
                />
              )}
              <RetrievalSourceChoice
                details={provider.preparationDetails!}
                source={p.source ?? 'official'}
                disabled={p.busy || !!p.readFailed}
                onSource={(source) => p.onSource?.(source)}
                t={t}
              />
              <div className={css.actions}>
                <button
                  type="button"
                  className={css.primary}
                  data-teloa-action="primary"
                  disabled={p.busy || p.readFailed}
                  onClick={p.onConfirm}
                >
                  {t(
                    p.compact && p.joining ? 'retrieval.setup.enable' : 'retrieval.confirm.accept',
                  )}
                </button>
                <button
                  type="button"
                  className={css.button}
                  data-teloa-action="secondary"
                  disabled={p.busy}
                  onClick={p.onDismiss}
                >
                  {t('market.industry.prepare.cancel')}
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </section>
  )
}
export function LocalRetrievalModelPanel({
  api,
  catalogId,
  catalogVersion,
  onBack,
  onExtensions,
  compact = false,
  embedded = false,
  autoConfirm = compact,
  onReady,
  onProviderChange,
  providerChangeBusy,
}: {
  api: RetrievalModelApi
  catalogId: string
  catalogVersion: string
  onBack: () => void
  onExtensions: () => void
  compact?: boolean
  embedded?: boolean
  autoConfirm?: boolean
  onReady?: ((signal: AbortSignal) => Promise<void>) | undefined
  onProviderChange?: ((id: EmbeddingProviderId) => void) | undefined
  providerChangeBusy?: boolean | undefined
}) {
  const providerId = embeddingProviderForCatalog(catalogId)
  const { t } = useI18n(),
    snapshot = useRetrievalSnapshot((signal) => api.modelStatus(signal, providerId), catalogId)
  const [confirmation, setConfirmation] = useState<RetrievalPreparationExpected>()
  const [source, setSource] = useState<EmbeddingDownloadSource>('official')
  const [resumeFailed, setResumeFailed] = useState(false)
  const finishing = useRef(false),
    autoConfirmed = useRef(false),
    abandoned = useRef(false)
  const dismiss = () => {
    abandoned.current = true
    onBack()
  }
  const cancel = () => {
    // 先撤销原资料续办意图；取消恰逢 ready 也不能再自动加入。
    abandoned.current = true
    void snapshot.run(async (signal) => {
      const next = await api.cancelPreparation(signal, providerId)
      if (compact) onBack()
      return next
    })
  }
  const complete = () => {
    if (!onReady || finishing.current || abandoned.current) return
    finishing.current = true
    setResumeFailed(false)
    void snapshot.run(async (signal) => {
      try {
        await onReady(signal)
        return await api.modelStatus(signal, providerId)
      } catch (error) {
        if (!signal.aborted) setResumeFailed(true)
        throw error
      }
    })
  }
  // 加入资料是明确意图；模型就绪后接着完成同一资料，不自动加入其他资料。
  useEffect(() => {
    const p = snapshot.value?.provider
    if (
      !compact ||
      abandoned.current ||
      !p ||
      p.catalogId !== catalogId ||
      p.catalogVersion !== catalogVersion
    )
      return
    if (
      autoConfirm &&
      !autoConfirmed.current &&
      p.preparationDetails &&
      !preparationBusy(p.preparation.phase) &&
      !['ready', 'standby'].includes(p.preparation.phase)
    ) {
      autoConfirmed.current = true
      setConfirmation(captureRetrievalPreparation(p))
    }
    if (onReady && !finishing.current && ['ready', 'standby'].includes(p.preparation.phase)) {
      complete()
    }
  }, [snapshot.value, compact, autoConfirm, catalogId, catalogVersion, onReady])
  const confirm = () =>
    void snapshot.run(async (signal) => {
      abandoned.current = false
      const accepted = confirmation
      setConfirmation(undefined)
      return prepareConfirmedModel(
        api,
        accepted,
        { catalogId, catalogVersion },
        signal,
        source === 'official' ? undefined : source,
      )
    })
  return (
    <LocalRetrievalModelPresentation
      status={snapshot.value}
      catalogId={catalogId}
      catalogVersion={catalogVersion}
      onProviderChange={onProviderChange}
      providerChangeBusy={providerChangeBusy}
      compact={compact}
      embedded={embedded}
      joining={!!onReady}
      confirming={!!confirmation}
      busy={snapshot.busy}
      readFailed={snapshot.readFailed}
      source={source}
      onSource={setSource}
      error={
        snapshot.error
          ? t(
              snapshot.error instanceof Error &&
                snapshot.error.message === 'retrieval_model_changed'
                ? 'retrieval.model.mismatch'
                : 'retrieval.failure.unknown',
            )
          : ''
      }
      t={t as RetrievalTranslate}
      onAsk={() => {
        if (snapshot.value?.enabled && snapshot.value.provider?.preparationDetails) {
          abandoned.current = false
          setSource('official')
          setConfirmation(captureRetrievalPreparation(snapshot.value.provider))
        }
      }}
      onConfirm={confirm}
      onDismiss={() => {
        setConfirmation(undefined)
        if (compact) dismiss()
      }}
      onKeywords={
        api.useKeywords && providerId && !onReady
          ? () =>
              void snapshot.run((signal) =>
                api.useKeywords!(providerId, snapshot.value!.provider!.profileHash, signal),
              )
          : undefined
      }
      onSelect={
        !onReady && providerId
          ? () =>
              void snapshot.run((signal) =>
                api.select(providerId, snapshot.value!.provider!.profileHash, signal),
              )
          : undefined
      }
      onRetry={
        resumeFailed
          ? () => {
              finishing.current = false
              complete()
            }
          : undefined
      }
      onRefresh={() => void snapshot.run((signal) => api.modelStatus(signal, providerId))}
      onCancel={cancel}
      onBack={dismiss}
      onExtensions={onExtensions}
    />
  )
}
