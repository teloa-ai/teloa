import { useEffect, useRef, useState } from 'react'
import { Download, HardDrive, Info, RefreshCw, ArrowUpRight } from 'lucide-react'
import type { LocalModelSource } from '@teloa/protocol'
import {
  OLLAMA_MIN_VERSION,
  formatBytes,
  catalogText,
  type LocalModelsOverview,
  type LocalModelRow,
  type LocalModelStatus,
  type PullJobView,
} from './local-model-view.ts'
import { useI18n } from '../i18n/provider.tsx'
import css from './LocalModelsSettings.module.css'
const active = (job: PullJobView | null | undefined) =>
  job?.phase === 'pulling' || job?.phase === 'verifying'
/** 宿主没有报告可用磁盘空间时解释原因，不把空值直接格式化成「—」。 */
export const diskFreeText = (value: number | null | undefined, unknown: string) =>
  value === null || value === undefined ? unknown : formatBytes(value)
export const fitLabelKey = (fit: LocalModelRow['fit']) => `localModels.fit.${fit}` as const
const statusKeys = {
  'runtime-missing': 'localModels.runtime.missing',
  'not-pulled': 'localModels.status.notPulled',
  pulling: 'localModels.status.pulling',
  verifying: 'localModels.status.verifying',
  ready: 'localModels.status.ready',
  unverified: 'localModels.status.unverified',
  'route-pending': 'localModels.status.routePending',
  missing: 'localModels.status.missing',
  attached: 'localModels.status.attached',
} as const
export const statusLabelKey = (status: LocalModelStatus) => statusKeys[status]
type Confirmation =
  | { kind: 'pull'; row: LocalModelRow; overview: LocalModelsOverview }
  | { kind: 'attach' | 'remove'; name: string; overview: LocalModelsOverview }
export type LocalModelsViewProps = {
  embedded?: boolean
  overview: LocalModelsOverview | undefined
  error: string | undefined
  busy: boolean
  loading: boolean
  source?: LocalModelSource | undefined
  installHelp?: boolean
  installedLabel?: string | undefined
  confirmation?: Confirmation | undefined
  acknowledged?: boolean
  focus?: { entryId: string; serial: number } | undefined
  onRefresh: () => void
  onAsk?: (value: Confirmation) => void
  onClose?: () => void
  onAcknowledge?: (value: boolean) => void
  onConfirm?: () => void
  onCancelPull?: (name: string) => void
  onAddress: (value: string | null) => void
}
export function LocalModelsView({
  embedded,
  overview,
  source,
  installedLabel,
  installHelp,
  error,
  busy,
  loading,
  confirmation,
  acknowledged,
  focus,
  onRefresh,
  onAsk,
  onClose,
  onAcknowledge,
  onConfirm,
  onCancelPull,
  onAddress,
}: LocalModelsViewProps) {
  const { locale, t } = useI18n(),
    root = useRef<HTMLElement>(null),
    confirmRef = useRef<HTMLElement>(null)
  const [address, setAddress] = useState('')
  const saved = source?.address ?? overview?.runtime.address.baseURL
  useEffect(() => {
    if (saved) setAddress(saved)
  }, [saved])
  useEffect(() => {
    if (!overview || !focus) return
    const row = [...root.current!.querySelectorAll<HTMLElement>('[data-entry-id]')].find(
      (item) => item.dataset.entryId === focus.entryId,
    )
    row?.focus()
    row?.scrollIntoView?.({ block: 'nearest' })
  }, [focus, !!overview])
  useEffect(() => {
    if (confirmation) {
      confirmRef.current?.focus()
      confirmRef.current?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [confirmation])
  const pull = overview?.pull,
    inProgress = active(pull),
    operable = overview?.runtime.state === 'running' && !overview.runtime.outdated
  const percent = pull?.total
    ? Math.min(100, Math.floor((pull.completed / pull.total) * 100))
    : null
  const memoryFit = (row: LocalModelRow) =>
    row.memoryEstimate
      ? t(
          row.memoryEstimate.contextSupported
            ? 'localModels.memoryFit.' + row.memoryEstimate.fit
            : 'localModels.contextUnsupported',
        )
      : t(fitLabelKey(row.fit))
  const estimate = (row: LocalModelRow) =>
    overview?.runtime.address.local && row.memoryEstimate ? (
      <p>
        {t('localModels.memoryEstimate', {
          context: new Intl.NumberFormat(locale).format(row.memoryEstimate.contextTokens),
          size: formatBytes(row.memoryEstimate.requiredMemoryBytes),
        })}
      </p>
    ) : null
  const context = (row: { loaded: boolean | null; runtimeContextLength?: number | null }) =>
    row.loaded ? (
      <p>
        {row.runtimeContextLength
          ? t('localModels.context.allocated', {
              tokens: new Intl.NumberFormat(locale).format(row.runtimeContextLength),
            })
          : t('localModels.context.unknown')}
      </p>
    ) : null
  const groups = new Map<string, LocalModelRow[]>()
  for (const row of overview?.rows ?? [])
    groups.set(row.entryId, [...(groups.get(row.entryId) ?? []), row])
  const rowActions = (row: LocalModelRow) => {
    if (!overview || !operable || !onAsk) return null
    if (inProgress && pull?.name === row.name) return null
    if (row.status === 'ready' || row.status === 'attached')
      return (
        <button
          type="button"
          disabled={busy || inProgress}
          onClick={() => onAsk({ kind: 'remove', name: row.name, overview })}
        >
          {t('localModels.action.remove')}
        </button>
      )
    if (row.status === 'unverified')
      return (
        <button
          type="button"
          disabled={busy || inProgress}
          onClick={() => onAsk({ kind: 'attach', name: row.name, overview })}
        >
          {t('localModels.action.attach')}
        </button>
      )
    return (
      <button
        type="button"
        disabled={busy || inProgress}
        onClick={() => onAsk({ kind: 'pull', row, overview })}
      >
        <Download size={14} aria-hidden="true" />
        {t(row.status === 'route-pending' ? 'localModels.action.retry' : 'localModels.action.pull')}
      </button>
    )
  }
  return (
    <section className={css.page} ref={root} aria-label={t('localModels.title')}>
      <header className={css.header}>
        {embedded ? <h3>Ollama</h3> : <h2>{t('localModels.title')}</h2>}
        <button type="button" disabled={busy || loading} onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden="true" />
          {t('collaboration.action.refresh')}
        </button>
      </header>
      {error && (
        <div className={css.connectionNotice}>
          <Info size={18} aria-hidden="true" />
          <div>
            <p className={css.error} role="alert">
              {error}
            </p>
            {installHelp && (
              <a
                className={css.install}
                href="https://ollama.com/download"
                target="_blank"
                rel="noreferrer"
              >
                {t('localModels.install')}
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      )}
      {!overview && loading && <p role="status">{t('localModels.loading')}</p>}
      {overview && (
        <>
          <div className={css.runtime} data-state={overview.runtime.state}>
            <HardDrive size={18} aria-hidden="true" />
            <div>
              <strong>
                {overview.runtime.state === 'running'
                  ? t('localModels.runtime.running', { version: overview.runtime.version ?? '—' })
                  : t('localModels.runtime.missing')}
              </strong>
              {overview.runtime.outdated && (
                <p className={css.error}>
                  {t('localModels.runtime.outdated', { min: OLLAMA_MIN_VERSION })}
                </p>
              )}
              {overview.runtime.state === 'missing' && (
                <a
                  className={css.install}
                  href="https://ollama.com/download"
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('localModels.install')}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
          {(overview.hardware || !overview.runtime.address.local) && (
            <p className={css.hardware}>
              <Info size={14} aria-hidden="true" />
              <span>
                {overview.runtime.address.local && overview.hardware
                  ? t('localModels.hardware', {
                      ram: overview.hardware.totalMemGb,
                      unified: overview.hardware.unified ? t('localModels.hardware.unified') : '',
                      disk: diskFreeText(
                        overview.hardware.diskFreeBytes,
                        t('localModels.hardware.diskUnavailable'),
                      ),
                    })
                  : t('localModels.runtime.external', { host: overview.runtime.address.baseURL })}
              </span>
            </p>
          )}
        </>
      )}
      {saved && (
        <details className={css.address}>
          <summary>{t('localModels.address.label')}</summary>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              onAddress(address)
            }}
          >
            <label>
              {t('localModels.target')}
              <input
                type="url"
                value={address}
                disabled={busy || inProgress}
                onChange={(event) => setAddress(event.target.value)}
                spellCheck={false}
                autoComplete="off"
                required
              />
            </label>
            <div className={css.actions}>
              <button type="submit" disabled={busy || inProgress || address === saved}>
                {t('localModels.save')}
              </button>
              {(source?.custom ?? overview?.runtime.address.custom) && (
                <button type="button" disabled={busy || inProgress} onClick={() => onAddress(null)}>
                  {t('localModels.resetAddress')}
                </button>
              )}
            </div>
          </form>
        </details>
      )}
      {overview && (
        <>
          {pull && (
            <div className={css.progress} aria-label={t('localModels.downloadProgress')}>
              <div className={css.rowHeader}>
                <strong>{pull.name}</strong>
                <span role="status">
                  {t(
                    pull.phase === 'pulling'
                      ? percent === null
                        ? 'localModels.downloading'
                        : 'localModels.status.pulling'
                      : pull.phase === 'verifying'
                        ? 'localModels.status.verifying'
                        : pull.phase === 'done'
                          ? 'localModels.downloaded'
                          : pull.phase === 'cancelled'
                            ? 'localModels.cancelled'
                            : 'localModels.failed',
                    { percent: percent ?? 0 },
                  )}
                </span>
              </div>
              {inProgress && (
                <>
                  <progress
                    aria-label={t('localModels.downloadProgress')}
                    max={100}
                    {...(percent === null ? {} : { value: percent })}
                  />
                  <div className={css.rowHeader}>
                    <small>
                      {formatBytes(pull.completed)}
                      {pull.total !== null ? ' / ' + formatBytes(pull.total) : ''}
                    </small>
                    <button type="button" disabled={busy} onClick={() => onCancelPull?.(pull.name)}>
                      {t('localModels.action.cancel')}
                    </button>
                  </div>
                </>
              )}
              {pull.error && (
                <p className={css.error} role="alert">
                  {pull.error}
                </p>
              )}
            </div>
          )}
          {confirmation && (
            <section
              className={css.confirm}
              tabIndex={-1}
              ref={confirmRef}
              aria-label={t('localModels.confirmation')}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !busy) {
                  event.stopPropagation()
                  onClose?.()
                }
              }}
            >
              {confirmation.kind === 'pull' ? (
                <>
                  <h3>{t('localModels.confirm.title', { name: confirmation.row.name })}</h3>
                  <dl>
                    <dt>{t('localModels.target')}</dt>
                    <dd>{confirmation.overview.runtime.address.baseURL}</dd>
                    <dt>{t('localModels.size')}</dt>
                    <dd>
                      {formatBytes(confirmation.row.sizeBytes)} · {confirmation.row.quant}
                    </dd>
                    <dt>{t('localModels.disk')}</dt>
                    <dd>
                      {diskFreeText(
                        confirmation.overview.hardware?.diskFreeBytes,
                        t('localModels.hardware.diskUnavailable'),
                      )}
                    </dd>
                    <dt>{t('localModels.fit')}</dt>
                    <dd>
                      {confirmation.overview.runtime.address.local
                        ? memoryFit(confirmation.row)
                        : t('localModels.hardware.diskUnknown')}
                    </dd>
                    <dt>{t('localModels.license')}</dt>
                    <dd>
                      <a href={confirmation.row.licenseURL} target="_blank" rel="noreferrer">
                        {confirmation.row.licenseName}
                      </a>{' '}
                      ·{' '}
                      {t(
                        confirmation.row.licenseTier === 'commercial'
                          ? 'market.catalog.official.modelTierCommercial'
                          : 'market.catalog.official.modelTierRestricted',
                      )}
                    </dd>
                  </dl>
                  {estimate(confirmation.row)}
                  {confirmation.row.restrictions.map((text, i) => (
                    <p key={i}>{catalogText(text, locale)}</p>
                  ))}
                  <details>
                    <summary>{t('localModels.digest')}</summary>
                    <code>
                      {confirmation.row.catalogDigest ?? t('localModels.confirm.digestNone')}
                    </code>
                  </details>
                  {confirmation.row.licenseTier === 'restricted' && (
                    <label className={css.checkbox}>
                      <input
                        type="checkbox"
                        checked={acknowledged}
                        disabled={busy}
                        onChange={(event) => onAcknowledge?.(event.target.checked)}
                      />
                      {t('localModels.confirm.acknowledge')}
                    </label>
                  )}
                </>
              ) : (
                <>
                  <h3>
                    {t(
                      confirmation.kind === 'attach'
                        ? 'localModels.confirm.attach'
                        : 'localModels.confirm.remove',
                      { name: confirmation.name },
                    )}
                  </h3>
                  <p>
                    {t('localModels.target')} · {confirmation.overview.runtime.address.baseURL}
                  </p>
                  {confirmation.kind === 'remove' && <p>{t('localModels.confirm.removeRoute')}</p>}
                </>
              )}
              {confirmation.kind !== 'remove' && <p>{t('localModels.confirm.load')}</p>}
              <div className={css.actions}>
                <button
                  className={css.primary}
                  type="button"
                  disabled={
                    busy ||
                    (confirmation.kind === 'pull' &&
                      confirmation.row.licenseTier === 'restricted' &&
                      !acknowledged)
                  }
                  onClick={onConfirm}
                >
                  {busy
                    ? t('localModels.working')
                    : t(
                        confirmation.kind === 'pull'
                          ? 'localModels.confirm.pull'
                          : confirmation.kind === 'attach'
                            ? 'localModels.action.attach'
                            : 'localModels.action.remove',
                      )}
                </button>
                <button type="button" disabled={busy} onClick={onClose}>
                  {t('market.common.cancel')}
                </button>
              </div>
            </section>
          )}
          <div className={css.models}>
            {[...groups].map(([id, rows]) => (
              <section key={id} data-entry-id={id} tabIndex={-1} className={css.model}>
                <h3>{catalogText(rows[0]!.title, locale)}</h3>
                {rows.map((row) => (
                  <div className={css.modelRow} key={row.variant} data-model-name={row.name}>
                    <div>
                      <strong>{row.name}</strong>
                      <p>
                        {row.quant} · {formatBytes(row.sizeBytes)}
                        {overview.runtime.address.local ? ' · ' + memoryFit(row) : ''}
                      </p>
                      {row.status !== 'runtime-missing' && (
                        <span className={css.status}>
                          {t(statusLabelKey(row.status), { percent: percent ?? 0 })}
                          {row.loaded ? ' · ' + t('localModels.loaded') : ''}
                        </span>
                      )}
                      {estimate(row)}
                      {context(row)}
                    </div>
                    <div className={css.actions}>{rowActions(row)}</div>
                  </div>
                ))}
              </section>
            ))}
          </div>
          {overview.offCatalog.length > 0 && (
            <section className={css.model}>
              <h3>{installedLabel ?? t('localModels.offCatalog.title')}</h3>
              {overview.offCatalog.map((row) => (
                <div className={css.modelRow} key={row.name}>
                  <div>
                    <strong>{row.name}</strong>
                    <p>
                      {formatBytes(row.sizeBytes)}
                      {row.parameterSize ? ' · ' + row.parameterSize : ''}
                      {row.loaded ? ' · ' + t('localModels.loaded') : ''}
                    </p>
                    {row.status === 'attached' && (
                      <span className={css.status}>{t('localModels.status.attached')}</span>
                    )}
                    {context(row)}
                  </div>
                  <div className={css.actions}>
                    {onAsk && (
                      <button
                        type="button"
                        disabled={busy || inProgress || !operable}
                        onClick={() =>
                          onAsk({
                            kind: row.status === 'attached' ? 'remove' : 'attach',
                            name: row.name,
                            overview,
                          })
                        }
                      >
                        {t(
                          row.status === 'attached'
                            ? 'localModels.action.remove'
                            : 'localModels.action.attach',
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </section>
  )
}
