import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import clsx from 'clsx'
import type { MemoryExtractionDay, MemoryExtractionHistory } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { projectLink } from '../projects/route.ts'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import css from '../AutoDreamSettingsPage.module.css'
import { DailyMemorySettings } from './DailyMemorySettings.tsx'

type Row = MemoryExtractionHistory['rows'][number]
const outcomes = {
  saved: 'autoDream.saved',
  withoutMemory: 'autoDream.noResult',
  pending: 'status.waiting',
  failed: 'status.failed',
  review: 'background.review',
} as const
const causes = {
  daily_memory_consent_changed: 'autoDream.dailyRevoked',
  background_paused: 'background.paused',
  model_credentials_rejected: 'autoDream.rejected',
  model_credential_only_on_node: 'workspaceModel.needPlatformKey',
  model_platform_credential_required: 'workspaceModel.needPlatformKey',
  model_rate_limited: 'workspaceModel.rateLimited',
  model_service_unavailable: 'workspaceModel.retryable',
  model_unreachable: 'workspaceModel.retryable',
  model_response_unknown: 'workspaceModel.unconfirmed',
  model_request_rejected: 'workspaceModel.configurationError',
} as const

function subjectLink({ scope, team }: Row) {
  if (scope.kind === 'private') return '#settings?section=private-memory'
  if (scope.kind === 'project') return projectLink(scope.id)
  return '#employees?' + new URLSearchParams({ team: team!.id, employee: scope.id })
}
export default function AutoDreamSettingsPage({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { t } = useI18n()
  const [pages, setPages] = useState<(string | null)[]>([null])
  const [selected, setSelected] = useState<{ link: string; day: string }>()
  const { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const cursor = pages.at(-1)
  const history = useBusinessRead<MemoryExtractionHistory>(
    '/api/memory-extractions/recent' + (cursor ? '?after=' + encodeURIComponent(cursor) : ''),
    revision,
  )
  const days = history.data?.rows[0]?.days ?? []
  const details = history.data?.rows.find((row) => subjectLink(row) === selected?.link)
  const chosen = details?.days.find((day) => day.day === selected?.day)
  function result(day: MemoryExtractionDay) {
    return (
      (Object.keys(outcomes) as (keyof typeof outcomes)[])
        .filter((key) => day[key] > 0)
        .map((key) => t(outcomes[key]) + ' × ' + day[key])
        .join(' · ') || t('autoDream.noRuns')
    )
  }
  function name(row: Row) {
    if (row.scope.kind === 'private') return t('memory.private')
    return row.name + ' · ' + (row.team?.name ?? t('navigation.projects'))
  }
  return (
    <section className={css.page} aria-label={t('autoDream.name')}>
      <h2>{t('autoDream.name')}</h2>
      <DailyMemorySettings revision={revision} refresh={refresh} />
      <div className={css.card}>
        <div className={css.row}>
          <div className={css.rowText}>
            <strong>{t('autoDream.sources')}</strong>
            <p>{t('autoDream.sourcesHint')}</p>
          </div>
        </div>
      </div>
      <section className={clsx(css.card, css.recent)} aria-label={t('autoDream.recent.title')}>
        <header className={css.recentHeader}>
          <h3>
            {t('autoDream.recent.title')}
            {history.data && <small> · {history.data.timezone}</small>}
          </h3>
          <button type="button" onClick={refresh} aria-label={t('autoDream.recent.refresh')}>
            <RefreshCw size={15} aria-hidden />
          </button>
        </header>
        {history.data ? (
          <>
            {days.length > 0 && (
              <div className={css.calendarHeader} aria-hidden="true">
                <span />
                <span className={css.days}>
                  {days.map((day) => (
                    <span key={day.day}>{day.day.slice(5).replace('-', '/')}</span>
                  ))}
                </span>
                <span />
              </div>
            )}
            {history.data.rows.map((row) => {
              const label = name(row),
                link = subjectLink(row)
              return (
                <div key={link} className={css.recentRow} data-memory-history-subject={link}>
                  <span className={css.avatar} aria-hidden>
                    {label.slice(0, 1)}
                  </span>
                  <a className={css.name} href={link}>
                    {label}
                  </a>
                  <span className={css.days}>
                    {row.days.map((day) => (
                      <button
                        type="button"
                        key={day.day}
                        data-day={day.day}
                        aria-label={label + ' · ' + day.day + ' · ' + result(day)}
                        aria-pressed={selected?.link === link && selected.day === day.day}
                        title={day.day + ' · ' + result(day)}
                        className={clsx(
                          css.day,
                          day.saved > 0 && css.dayKept,
                          (day.failed > 0 || day.review > 0) && css.dayUnknown,
                        )}
                        onClick={() => setSelected({ link, day: day.day })}
                      />
                    ))}
                  </span>
                  <span className={css.status}>{result(row.days.at(-1)!)}</span>
                </div>
              )
            })}
            {days.length > 0 && (
              <div className={css.legend}>
                <span>
                  <i aria-hidden className={clsx(css.day, css.dayKept)} />
                  {t('autoDream.saved')}
                </span>
                <span>
                  <i aria-hidden className={css.day} />
                  {t('autoDream.noSaved')}
                </span>
                <span>
                  <i aria-hidden className={clsx(css.day, css.dayUnknown)} />
                  {t('autoDream.check')}
                </span>
              </div>
            )}
            {chosen && details && (
              <section className={css.dayDetail} aria-label={chosen.day}>
                <strong>
                  {name(details)} · {chosen.day}
                </strong>
                <p>{result(chosen)}</p>
                {chosen.reasons.map((reason) => (
                  <p key={reason}>
                    {reason.startsWith('model_quota_workspace_')
                      ? t('autoDream.waitBudget')
                      : Object.hasOwn(causes, reason)
                        ? t(causes[reason as keyof typeof causes])
                        : reason}
                  </p>
                ))}
              </section>
            )}
          </>
        ) : (
          <RequestStatus error={history.error} />
        )}
        {(pages.length > 1 || history.data?.next) && (
          <div className={css.rowControl}>
            {pages.length > 1 && (
              <button
                onClick={() => {
                  setSelected(undefined)
                  setPages((p) => p.slice(0, -1))
                }}
              >
                {t('library.back')}
              </button>
            )}
            {history.data?.next && (
              <button
                onClick={() => {
                  setSelected(undefined)
                  setPages((p) => [...p, history.data!.next])
                }}
              >
                {t('plan.directory.more')}
              </button>
            )}
          </div>
        )}
      </section>
    </section>
  )
}
