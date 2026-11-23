import { useState } from 'react'
import type { PlanDirectoryRow, PlanOccurrencePage } from '@teloa/protocol'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { directoryLink } from './directory-route.ts'
import css from './TaskPage.module.css'

const statusLabels = {
  queued: 'plan.catchup.queued',
  assigned: 'work.trigger.assigned',
  skipped: 'work.trigger.skipped',
  workspace_paused: 'work.trigger.paused',
  team_archived: 'teamWork.archived',
  schedule_expired: 'work.trigger.expired',
  schedule_changed: 'work.cadence.changed',
  assigned_employee_paused: 'work.cadence.employeePaused',
  coalesced: 'work.cadence.coalesced',
} as const
export function PlanScheduleHistory({
  plan,
  revision,
}: {
  plan: PlanDirectoryRow
  revision: number
}) {
  const { t } = useI18n(),
    [pages, setPages] = useState<(string | null)[]>([null])
  const before = pages.at(-1)
  const runs = useBusinessRead<PlanOccurrencePage>(
    '/api/teams/' +
      plan.teamId +
      '/plans/' +
      plan.id +
      '/occurrences' +
      (before ? '?before=' + encodeURIComponent(before) : ''),
    revision,
    true,
  )
  return (
    <section className={css.panel} aria-label={t('work.planActivity')}>
      <h3>{t('work.planActivity')}</h3>
      {runs.data ? (
        <>
          {runs.data.problem && <p role="alert">{t('work.cadence.invalid')}</p>}
          {!runs.data.applied && plan.state === 'active' && (
            <p role="status">{t('work.cadence.pending')}</p>
          )}
          <ul className={css.items}>
            {runs.data.items.map((item) => (
              <li key={item.id}>
                <time dateTime={item.scheduledAt}>
                  {item.localTime} · {item.timezone}
                </time>
                {item.missedCount > 0 && (
                  <> · {t('work.cadence.clockGap', { count: item.missedCount })}</>
                )}
                {' · '}
                {t(
                  statusLabels[(item.reason ?? item.state) as keyof typeof statusLabels] ??
                    statusLabels.skipped,
                )}
                {item.taskId && (
                  <>
                    {' '}
                    ·{' '}
                    <a href={directoryLink('tasks', { team: plan.teamId, item: item.taskId })}>
                      {plan.templateTitle ?? t('navigation.tasks')}
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
          {!runs.data.items.length && <p>{t('plan.catchup.noHistory')}</p>}
          {pages.length > 1 && (
            <button type="button" onClick={() => setPages((p) => p.slice(0, -1))}>
              {t('continuous.detail.back')}
            </button>
          )}
          {runs.data.next && (
            <button type="button" onClick={() => setPages((p) => [...p, runs.data!.next])}>
              {t('plan.catchup.older')}
            </button>
          )}
        </>
      ) : (
        <RequestStatus error={runs.error} />
      )}
    </section>
  )
}
