import { useRef, useState, type ReactNode } from 'react'
import type { EmployeeActivityItem, EmployeeActivitySection } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { taskStateLabel } from '../work/TaskList.tsx'
import { groupLink } from '../groups/route.ts'
import { directoryLink } from '../work/directory-route.ts'
import css from '../TeamPage.module.css'

export function activityPath(path: string, section: EmployeeActivitySection, q = '') {
  return path + '/activity?' + new URLSearchParams({ section, ...(q ? { q } : {}) })
}

function localDay() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((v) => String(v).padStart(2, '0'))
    .join('-')
}

export function EmployeeActivity({
  path,
  section,
  revision,
  refresh,
  action,
}: {
  path: string
  section: Exclude<EmployeeActivitySection, 'invitations'>
  revision: number
  refresh: () => void
  action?: ReactNode
}) {
  const { t, number, dateTime } = useI18n()
  const container = useRef<HTMLElement>(null)
  const [day, setDay] = useState(localDay)
  let endpoint: string | null = activityPath(path, section)
  if (section === 'log') {
    const from = new Date(day + 'T00:00:00')
    if (Number.isNaN(from.getTime())) endpoint = null
    else {
      const until = new Date(from)
      until.setDate(until.getDate() + 1)
      endpoint +=
        '&' + new URLSearchParams({ from: from.toISOString(), until: until.toISOString() })
    }
  }
  const { page, more, loadingMore, error, fresh } = useDirectoryPages<EmployeeActivityItem>(
    endpoint,
    revision,
    { preserveVisibleRange: true },
  )
  function entry(row: EmployeeActivityItem) {
    switch (row.kind) {
      case 'log':
        return {
          href: directoryLink('tasks', {
            item: row.taskId,
            report: row.version ? String(row.version) : null,
          }),
          detail:
            t(
              (
                {
                  ran: 'employeeProfile.log.ran',
                  submitted: 'delivery.submitted',
                  accepted: 'delivery.accepted',
                  returned: 'delivery.returned',
                } as const
              )[row.event],
            ) +
            ' · ' +
            dateTime(row.at),
        }
      case 'task':
        return {
          href: directoryLink('tasks', { item: row.id }),
          detail: [taskStateLabel(row.state, t), row.ownerHandles ? t('home.owner.me') : null]
            .filter(Boolean)
            .join(' · '),
        }
      case 'report':
        return {
          href: directoryLink('tasks', { item: row.taskId, report: String(row.version) }),
          detail:
            t('delivery.versions') +
            ' ' +
            number(row.version) +
            ' · ' +
            t(
              row.status === 'accepted'
                ? 'delivery.accepted'
                : row.status === 'returned'
                  ? 'delivery.returned'
                  : 'delivery.submitted',
            ) +
            ' · ' +
            dateTime(row.createdAt),
        }
      case 'group':
        return {
          href: groupLink(row.id),
          detail: row.coordinator ? t('templateShare.coordinator') : null,
        }
      case 'employee':
        return {
          href:
            '#employees?' +
            new URLSearchParams({ team: row.teamId, employee: row.id, profile: 'collaboration' }),
          detail:
            row.teamName +
            ' · ' +
            t('employeeProfile.sharedTasks', { count: number(row.sharedTasks) }),
        }
    }
  }
  const headings = {
    tasks: 'employeeProfile.allTasks',
    running: 'employeeProfile.running',
    reports: 'employeeProfile.results',
    groups: 'employeeProfile.groups',
    coworkers: 'employeeProfile.coworkers',
    log: 'employeeProfile.log',
  } as const
  const empty = {
    tasks: 'team.work.empty',
    running: 'employeeProfile.noRunning',
    reports: 'employeeProfile.noResults',
    groups: 'employeeProfile.noGroups',
    coworkers: 'employeeProfile.noCoworkers',
    log: 'employeeProfile.log.empty',
  } as const
  return (
    <section ref={container} aria-label={t(headings[section])} tabIndex={-1}>
      <header>
        <h3>{t(headings[section])}</h3>
        {action}
        {page && page.total > 0 && <small>{number(page.total)}</small>}
      </header>
      {section === 'log' && (
        <label>
          {t('employeeProfile.log.date')}{' '}
          <input
            type="date"
            value={day}
            min="0001-01-01"
            max="9999-12-30"
            onChange={(event) => setDay(event.target.value)}
          />
        </label>
      )}
      {error && (
        <p role="alert">
          {t('business.home.directory.failed')}{' '}
          <button
            type="button"
            onClick={() => {
              container.current?.focus({ preventScroll: true })
              refresh()
            }}
          >
            {t('common.retry')}
          </button>
        </p>
      )}
      {endpoint && !page && !error && <p role="status">{t('business.home.directory.loading')}</p>}
      {page &&
        (page.total ? (
          <div className={css.employeeWork}>
            {page.items.map((row) => {
              const item = entry(row)
              return (
                <a className={css.profileRow} key={row.id} href={item.href}>
                  <strong>{row.title}</strong>
                  {item.detail && <small>{item.detail}</small>}
                </a>
              )
            })}
            {page.next && (
              <button type="button" disabled={!fresh || loadingMore} onClick={() => void more()}>
                {t('common.loadMore')}
              </button>
            )}
          </div>
        ) : (
          <p className={css.muted}>{t(empty[section])}</p>
        ))}
    </section>
  )
}
