import { useEffect, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { PlanDirectoryRow, PlanScheduleSummary as Schedule } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { directoryLink } from './directory-route.ts'
import { occurrenceStatusLabel } from './PlanScheduleHistory.tsx'
import css from './TaskPage.module.css'
import planStyles from './ContinuousPage.module.css'
import summary from './PlanScheduleSummary.module.css'

const states = {
  'team-archived': 'teamWork.archived.detail',
  'background-paused': 'background.paused',
  paused: 'plan.schedule.pausedNoNext',
  pending: 'work.cadence.pending',
  invalid: 'work.cadence.invalid',
  unverified: 'work.cadence.unverified',
  'no-next': 'plan.schedule.activeNoNext',
} as const

/** The browser re-reads confirmed dates from the platform after a slot passes. */
export function PlanScheduleSummary({
  plan,
  revision,
}: {
  plan: PlanDirectoryRow
  revision: number
}) {
  const { t, dateTime } = useI18n(),
    [attempt, setAttempt] = useState(0)
  const { data, error } = useBusinessRead<Schedule>(
    '/api/teams/' + plan.teamId + '/plans/' + plan.id + '/schedule',
    revision + attempt,
  )
  useEffect(() => {
    if (!data || !['scheduled', 'pending', 'unverified', 'no-next'].includes(data.state)) return
    const interval = data.nextAt
      ? Date.parse(data.nextAt) - Date.parse(data.asOf) + 100
      : data.state === 'pending'
        ? 3000
        : 30000
    const timer = window.setTimeout(
      () => setAttempt((n) => n + 1),
      Math.max(1000, Math.min(300000, interval)),
    )
    return () => window.clearTimeout(timer)
  }, [data])
  const stamp = (at: string, zone: string) =>
    dateTime(at, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: zone,
    }) +
    ' · ' +
    zone
  const latest = data?.latest,
    skip = data?.lastSkipped
  return (
    <section className={css.block} aria-label={t('plan.schedule.aria')}>
      <h3>{t('plan.schedule.title')}</h3>
      {error && (
        <p role="alert" className={summary.error}>
          {error}
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            {t('plan.schedule.retry')}
          </button>
        </p>
      )}
      {!data && !error && <p role="status">{t('plan.schedule.loading')}</p>}
      {data && (
        <>
          {data.checkedAt && data.timezone && (
            <p className={planStyles.notice}>
              {t('work.cadence.checked')} ·{' '}
              <time dateTime={data.checkedAt}>{stamp(data.checkedAt, data.timezone)}</time>
            </p>
          )}
          {data.state === 'scheduled' && data.nextAt && data.timezone ? (
            <p>
              <time dateTime={data.nextAt}>
                {t('plan.schedule.next', { time: stamp(data.nextAt, data.timezone) })}
              </time>
            </p>
          ) : (
            data.state !== 'scheduled' && <p>{t(states[data.state])}</p>
          )}
          {latest ? (
            <div className={summary.facts}>
              <div className={summary.item}>
                <strong>
                  {t('plan.schedule.latest', { time: stamp(latest.scheduledAt, latest.timezone) })}
                </strong>
                <small>{t(occurrenceStatusLabel(latest))}</small>
                {latest.taskId ? (
                  <a href={directoryLink('tasks', { team: plan.teamId, item: latest.taskId })}>
                    {t('plan.execution.openTask')}
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </a>
                ) : (
                  <small>{t('plan.schedule.noLinkedTask')}</small>
                )}
              </div>
            </div>
          ) : (
            <p>{t('plan.schedule.empty')}</p>
          )}
          {skip && skip.id !== latest?.id && (
            <div className={summary.facts}>
              <div className={summary.item}>
                <strong>
                  {t('plan.schedule.latestSkip', { reason: t(occurrenceStatusLabel(skip)) })}
                </strong>
                <time dateTime={skip.scheduledAt}>{stamp(skip.scheduledAt, skip.timezone)}</time>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
