import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import css from './BusinessDashboardUpgradePanel.module.css'

export type DashboardReviewMode = 'upgrade' | 'restore'
type Choice = 'keep-local' | 'use-incoming'
type Choices = Record<string, Choice>
type Conflict = {
  key: string
  entity: string
  kind?: string
  id: string
  current: unknown
  incoming: unknown
}
export interface DashboardReview {
  mode: DashboardReviewMode
  localRevision: number
  options: readonly { id: string; title: string; version: string }[]
  selected: string
  candidate: { version: string; digest: string } | null
  conflicts: readonly Conflict[]
  recoveryChoices?: Choices
  locked: boolean
  error: boolean
}
export interface DashboardReviewSelection {
  mode: DashboardReviewMode
  candidateId: string
  digest: string
  choices: Choices
}
type Props = {
  resource: { id: string; version: string }
  review: DashboardReview | null
  available: boolean
  busy: boolean
  open: (mode: DashboardReviewMode) => void
  select: (candidateId: string) => void
  prepare: (selection: DashboardReviewSelection) => void
  recover: () => void
  close: () => void
}

// Each comparison belongs to a fixed candidate and a revision of the local configuration.
export function BusinessDashboardUpgradePanel(props: Props) {
  const { resource, review } = props
  const key = JSON.stringify([
    resource.id,
    resource.version,
    review?.mode,
    review?.localRevision,
    review?.selected,
    review?.candidate?.digest,
  ])
  return <Review key={key} {...props} />
}
function Review({
  resource,
  review,
  available,
  busy,
  open,
  select,
  prepare,
  recover,
  close,
}: Props) {
  const { t, locale } = useI18n()
  const {
    mode = 'upgrade',
    options = [],
    selected = '',
    candidate = null,
    conflicts = [],
    locked = false,
    error = false,
  } = review ?? {}
  const [edited, setChoices] = useState<Choices>(() => ({ ...review?.recoveryChoices }))
  const choices = locked && review?.recoveryChoices ? review.recoveryChoices : edited
  const candidateVersion = candidate?.version
  const restoreLabel =
    locale === 'zh-CN'
      ? '恢复模板配置'
      : locale === 'zh-TW' || locale === 'zh-HK'
        ? '還原範本配置'
        : 'Restore template configuration'
  const candidateLabel =
    mode === 'restore'
      ? locale === 'zh-CN'
        ? '已保存的旧版本'
        : locale === 'zh-TW' || locale === 'zh-HK'
          ? '已儲存的舊版本'
          : 'Saved earlier version'
      : t('market.dashboard.candidate')
  return (
    <section className={css.panel} aria-label={t('market.dashboard.upgrade')}>
      {!review ? (
        <>
          <button type="button" disabled={busy || !available} onClick={() => open('upgrade')}>
            {t('market.dashboard.upgrade')}
          </button>
          <button type="button" disabled={busy || !available} onClick={() => open('restore')}>
            {restoreLabel}
          </button>
        </>
      ) : (
        <>
          <header>
            <h3>{mode === 'restore' ? restoreLabel : t('market.dashboard.upgrade')}</h3>
            <p className={css.versionChange}>
              {resource.id} · v{resource.version}{' '}
              <ArrowRight size={14} role="img" aria-label={t('presentation.changeTo')} />{' '}
              {candidateVersion || '…'}
            </p>
          </header>
          <p>
            {mode === 'restore'
              ? locale === 'zh-CN'
                ? '仅恢复模板配置，保留记录、成果和已发生的业务操作。'
                : locale === 'zh-TW' || locale === 'zh-HK'
                  ? '只還原範本配置，保留記錄、成果及已發生的業務操作。'
                  : 'Restore template configuration only. Records, results and completed business actions are preserved.'
              : t('market.dashboard.upgradeBoundary')}
          </p>
          <label>
            {candidateLabel}
            <select
              aria-label={candidateLabel}
              value={selected}
              disabled={busy || locked}
              onChange={(event) => select(event.target.value)}
            >
              <option value="">{t('market.industry.update.choose')}</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.title} · v{option.version}
                </option>
              ))}
            </select>
          </label>
          {!options.length && <p role="status">{t('market.dashboard.noCandidate')}</p>}
          {candidate && (
            <dl>
              <dt>{t('business.share.version')}</dt>
              <dd>{candidateVersion}</dd>
              <dt>SHA-256</dt>
              <dd>{candidate.digest}</dd>
            </dl>
          )}
          {conflicts.map((row) => (
            <fieldset key={row.key}>
              <legend>
                {row.kind ?? row.entity} · {row.id}
              </legend>
              <div className={css.diff}>
                <section>
                  <h4>{t('market.dashboard.local')}</h4>
                  <pre>{JSON.stringify(row.current, null, 2)}</pre>
                </section>
                <section>
                  <h4>{t('market.dashboard.incoming')}</h4>
                  <pre>{JSON.stringify(row.incoming, null, 2)}</pre>
                </section>
              </div>
              <label>
                <input
                  type="radio"
                  name={row.key}
                  checked={choices[row.key] === 'keep-local'}
                  disabled={busy || locked}
                  onChange={() => setChoices((value) => ({ ...value, [row.key]: 'keep-local' }))}
                />
                {t('market.industry.update.keepLocal')}
              </label>
              <label>
                <input
                  type="radio"
                  name={row.key}
                  checked={choices[row.key] === 'use-incoming'}
                  disabled={busy || locked}
                  onChange={() => setChoices((value) => ({ ...value, [row.key]: 'use-incoming' }))}
                />
                {t('market.industry.update.useCandidate')}
              </label>
            </fieldset>
          ))}
          {locked && <p role="status">{t('market.dashboard.upgradeUnknown')}</p>}
          {error && <p role="alert">{t('business.builder.error')}</p>}
          <footer>
            <button
              type="button"
              disabled={
                busy || !candidate || (!locked && conflicts.some((row) => !choices[row.key]))
              }
              onClick={() => {
                if (locked) recover()
                else if (candidate)
                  prepare({
                    mode,
                    candidateId: selected,
                    digest: candidate.digest,
                    choices: Object.fromEntries(
                      conflicts.map((row) => [row.key, choices[row.key]!]),
                    ),
                  })
              }}
            >
              {locked ? t('market.dashboard.checkDraft') : t('market.dashboard.prepare')}
            </button>
            <button type="button" disabled={busy || locked} onClick={close}>
              {t('market.dashboard.cancel')}
            </button>
          </footer>
        </>
      )}
    </section>
  )
}
