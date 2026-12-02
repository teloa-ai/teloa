import { useState } from 'react'
import type { TeamPurgePreview } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from './read.tsx'
import css from './TeamConfigurationHistory.module.css'

const names = {
  preparations: 'teamConfiguration.purge.kind.loads',
  employees: 'navigation.v2.colleagues',
  plans: 'attention.source.plan',
  tasks: 'navigation.tasks',
  records: 'teamConfiguration.purge.kind.business-records',
  reportVersions: 'teamConfiguration.purge.reportVersions',
  employeeMemories: 'teamConfiguration.purge.kind.employee-memories',
  sharedResourceVersions: 'teamConfiguration.purge.sharedVersions',
  publishedCopies: 'teamConfiguration.purge.publishedRecords',
  openTasks: 'teamConfiguration.purge.pending.openTasks',
  pendingApprovals: 'teamConfiguration.purge.approvals',
} as const

type CountKey = keyof typeof names
const countOrder = Object.keys(names) as CountKey[]

export function TeamPurgeImpactPanel({
  team,
  revision,
  lifecycleRevision,
}: {
  team: string
  revision: number
  lifecycleRevision: number
}) {
  const { t, number, dateTime } = useI18n()
  const [requested, setRequested] = useState(false),
    [attempt, refresh] = useState(0)
  const { data, error } = useBusinessRead<TeamPurgePreview>(
    requested ? '/api/teams/' + team + '/purge-impact' : null,
    revision + attempt,
  )
  const current =
    data?.teamId === team && data.lifecycleRevision === lifecycleRevision ? data : undefined
  const counts = (group: Partial<Record<CountKey, number>>) => (
    <ul className={css.changes}>
      {countOrder.map((key) => {
        const value = group[key]
        if (!value) return null
        return (
          <li key={key} data-impact-count={key}>
            {t(names[key])} · {number(value)}
          </li>
        )
      })}
    </ul>
  )
  return (
    <details
      className={css.panel}
      data-team-purge-preview={team}
      onToggle={(event) => {
        if (!event.currentTarget.open) setRequested(false)
      }}
    >
      <summary>{t('teamConfiguration.purge.title')}</summary>
      <p>{t('teamConfiguration.purge.platformNote')}</p>
      <button
        type="button"
        disabled={requested && !data && !error}
        onClick={() => {
          setRequested(true)
          refresh((n) => n + 1)
        }}
      >
        {t('teamConfiguration.purge.inspect')}
      </button>
      {requested && !current && (
        <RequestStatus error={error || (data ? t('error.conflict') : undefined)} />
      )}
      {current && (
        <>
          <p className={css.notice}>
            <strong>{current.title}</strong> ·{' '}
            <time dateTime={current.checkedAt}>
              {dateTime(current.checkedAt, { dateStyle: 'short', timeStyle: 'medium' })}
            </time>
          </p>
          <section aria-label={t('teamConfiguration.purge.affected')}>
            <h3>{t('teamConfiguration.purge.affected')}</h3>
            {counts(current.team)}
          </section>
          <section aria-label={t('teamConfiguration.purge.retained')}>
            <h3>{t('teamConfiguration.purge.retained')}</h3>
            {counts(current.independent)}
          </section>
          {(current.pending.openTasks > 0 || current.pending.pendingApprovals > 0) && (
            <section aria-label={t('teamConfiguration.purge.pending')}>
              <h3>{t('teamConfiguration.purge.pending')}</h3>
              {counts(current.pending)}
            </section>
          )}
          <p className={css.notice}>{t('teamConfiguration.purge.platformScope')}</p>
        </>
      )}
    </details>
  )
}
